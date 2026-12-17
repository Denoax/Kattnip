"""Bounded, standalone C++ checks against independent local oracles."""

import ctypes
import errno
import itertools
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import uuid
from datetime import datetime, timezone
from threading import BoundedSemaphore

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "fixtures/experiments/core"
FIXTURES = CORE / "fixtures"
CATALOG = json.loads((ROOT / "catalog.json").read_text())
CORPUS = json.loads((FIXTURES / "cases.json").read_text())
BOUND_HOLDBACK = json.loads((FIXTURES / "bound_holdback.json").read_text())
JUDGE = "Kattis Engine · independent local checks"
MAX_SOURCE = 64_000
WORKERS = BoundedSemaphore(1)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def boundary_case(case):
    values, target = case
    data = f"{len(values)} {target}\n" + " ".join(map(str, values)) + "\n"
    return data, sum(value < target for value in values)


def relay_case(windows):
    data = f"{len(windows)}\n" + "".join(f"{s} {e} {w}\n" for s, e, w in windows)
    best = 0
    for size in range(1, len(windows) + 1):
        for subset in itertools.combinations(windows, size):
            ordered = sorted(subset)
            if all(a[1] <= b[0] for a, b in itertools.pairwise(ordered)):
                best = max(best, sum(w for _, _, w in subset))
    return data, best


def grant_case(case):
    budget, projects = case
    data = f"{len(projects)} {budget}\n" + "".join(f"{c} {p}\n" for c, p in projects)
    best = 0
    for size in range(1, len(projects) + 1):
        for subset in itertools.combinations(projects, size):
            if sum(c for c, _ in subset) <= budget:
                best = max(best, sum(p for _, p in subset))
    return data, best


def inputs(builder, samples, curated):
    return {
        f"{kind}-{index:02d}": {"id": f"{kind}-{index:02d}", "kind": kind,
                                "input": data, "expected": str(expected)}
        for kind, cases in [("sample", samples), ("curated", curated)]
        for index, (data, expected) in enumerate(map(builder, cases), 1)
    }


CASES = {
    "boundary-beacon": inputs(
        boundary_case, CORPUS["bound_samples"],
        [([0], 0), ([-1, 0, 0, 1], 0)] + CORPUS["bound_discovery"][::35] +
        BOUND_HOLDBACK[::23] + [([1, 1, 2], 1)],
    ),
    "relay-windows": inputs(
        relay_case, CORPUS["window_samples"],
        [[(0, 1, 1), (0, 2, 2)]] + CORPUS["window_discovery"][::16] +
        CORPUS["window_holdback"][::17],
    ),
    "workshop-grants": inputs(
        grant_case, [(5, [(2, 3), (3, 4), (5, 9)])],
        [(0, [(1, 1)]), (4, [(1, 1), (2, 9), (2, 9)]), (5, []),
         (6, [(4, 12), (3, 10), (3, 10)]), (5, [(5, 8), (5, 7)]),
         (3, [(2, 11), (2, 11), (4, 50), (1, 2)]),
         (8, [(4, 8), (2, 9), (3, 10), (4, 20), (1, 6)])],
    ),
}

SUITES = {slug: f"{slug}/{task['version']}/checks-v{2 if slug == 'boundary-beacon' else 1}"
          for slug, task in CATALOG.items()}


class JudgeUnavailable(Exception):
    pass


def runtime_filter(output):
    try:
        library = ctypes.CDLL("libseccomp.so.2")
    except OSError as error:
        raise JudgeUnavailable("Missing libseccomp.so.2.") from error
    library.seccomp_init.argtypes = [ctypes.c_uint32]
    library.seccomp_init.restype = ctypes.c_void_p
    library.seccomp_release.argtypes = [ctypes.c_void_p]
    library.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    library.seccomp_rule_add.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint,
    ]
    library.seccomp_export_bpf.argtypes = [ctypes.c_void_p, ctypes.c_int]
    context = library.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not context:
        raise JudgeUnavailable("Could not initialize the runtime syscall filter.")
    try:
        deny = 0x00050000 | errno.EPERM  # SCMP_ACT_ERRNO
        for name in (b"clone", b"clone3", b"fork", b"vfork", b"socket", b"socketpair",
                     b"unshare", b"setns", b"io_uring_setup", b"ptrace", b"bpf", b"perf_event_open"):
            number = library.seccomp_syscall_resolve_name(name)
            if number < 0 or library.seccomp_rule_add(context, deny, number, 0):
                raise JudgeUnavailable(f"Could not restrict syscall {name.decode()}.")
        if library.seccomp_export_bpf(context, output.fileno()):
            raise JudgeUnavailable("Could not export the runtime syscall filter.")
        output.seek(0)
    finally:
        library.seccomp_release(context)


def sandbox_command():
    return [
        "bwrap", "--unshare-all", "--unshare-user", "--disable-userns", "--die-with-parent",
        "--new-session", "--clearenv",
        "--setenv", "PATH", "/usr/bin", "--setenv", "LC_ALL", "C",
        "--setenv", "HOME", "/tmp", "--ro-bind", "/usr", "/usr",
        "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib",
        "--symlink", "usr/lib64", "/lib64", "--dev", "/dev",
        "--size", "67108864", "--tmpfs", "/tmp", "--chdir", "/tmp",
        "--cap-drop", "ALL",
    ]


def run_box(command, data=b"", *, work=None):
    compilation = work is not None
    seconds = 8 if compilation else 1
    allocation = 768 * 1024**2 if compilation else 256 * 1024**2
    limits = [
        "prlimit", f"--cpu={seconds}:{seconds + 2}", f"--as={allocation}:{allocation}",
        "--fsize=1048576:1048576" if compilation else "--fsize=8192:8192",
        "--nofile=32:32", "--core=0:0",
    ]
    sandbox = sandbox_command()
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err, tempfile.TemporaryFile() as rules:
        if compilation:
            sandbox += ["--bind", str(work), "/work",
                        "--ro-bind", str(CORE / "candidates"), "/headers"]
        else:
            runtime_filter(rules)
            sandbox += ["--seccomp", str(rules.fileno())]
            if isinstance(command[0], Path):
                sandbox += ["--ro-bind", str(command[0]), "/player"]
                command = ["/player"]
        try:
            result = subprocess.run(
                [*limits, *sandbox, "--", *command], input=data, stdout=out, stderr=err,
                timeout=seconds + 1, env={"PATH": "/usr/bin:/bin"},
                pass_fds=() if compilation else (rules.fileno(),),
            )
        except OSError as error:
            raise JudgeUnavailable("The isolated runner could not start.") from error
        except subprocess.TimeoutExpired:
            return "time_limit", "", ""
        out.seek(0)
        err.seek(0)
        stdout = out.read(8192).decode("utf-8", "replace")
        stderr = err.read(3600).decode("utf-8", "replace")
        if stderr.startswith(("bwrap:", "prlimit:")):
            raise JudgeUnavailable(stderr.strip())
        if result.returncode == 128 + signal.SIGXCPU:
            return "time_limit", stdout, stderr
        return result.returncode, stdout, stderr


def probe():
    for command in ("bwrap", "prlimit", "g++"):
        if not shutil.which(command):
            raise JudgeUnavailable(f"Missing executable {command}.")
    status, _, _ = run_box(["/usr/bin/true"])
    if status != 0:
        raise JudgeUnavailable("The isolated runner failed its startup check.")


def clean(value):
    return "".join(c for c in value if c.isprintable() or c in "\n\r\t")


def correct_integer(stdout, expected):
    token = stdout.strip()
    if not re.fullmatch(r"[+-]?[0-9]+", token):
        return False
    digits = token.lstrip("+-").lstrip("0")
    normalized = ("-" if token.startswith("-") else "") + digits if digits else "0"
    return normalized == expected


def evaluate(problem, revision, digest, source, case_ids=None):
    cases = CASES[problem]
    selected = [cases[key] for key in case_ids] if case_ids else list(cases.values())
    return run_suite(selected, revision, digest, source, judge=JUDGE, version=CATALOG[problem]["version"],
                     suite=SUITES[problem], matches=correct_integer)


def run_suite(selected, revision, digest, source, *, judge, version, suite, matches, guard=None):
    """Shared execution boundary. The caller supplies bounded cases and a local comparison rule."""
    evidence = {
        "id": str(uuid.uuid4()), "revisionId": revision, "sha256": digest,
        "judge": judge, "problemRevision": version, "suite": suite,
        "createdAt": now(), "checks": [], "requested": len(selected),
    }
    if not WORKERS.acquire(timeout=2):
        raise JudgeUnavailable("The local runner is busy. Try again when the current run finishes.")
    try:
        if guard:
            guard()
        # Fail before touching the submitted program if the sandbox is unavailable.
        probe()
        with tempfile.TemporaryDirectory(prefix="kattis-run-") as tmp:
            root = Path(tmp)
            (root / "main.cpp").write_text(source, encoding="utf-8")
            status, _, stderr = run_box(
                ["/usr/bin/g++", "-std=c++20", "-O2", "-pipe", "-I", "/headers",
                 "/work/main.cpp", "-o", "/work/player"], work=root,
            )
            if status == "time_limit":
                evidence.update(status="compile_timeout", diagnostic="Compilation exceeded its time limit.")
                return evidence
            if status != 0:
                evidence.update(status="compile_error", diagnostic=clean(stderr.replace("/work/", "")))
                return evidence

            budget = 3
            for case in selected:
                if guard:
                    guard()
                status, stdout, stderr = run_box([root / "player"], case["input"].encode())
                if status == "time_limit":
                    outcome = "time_limit"
                    budget -= 1
                elif status != 0:
                    outcome = "runtime_error"
                elif matches is None:
                    outcome = "observed"
                else:
                    outcome = "passed" if matches(stdout, case["expected"]) else "wrong_answer"
                evidence["checks"].append({**case, "outcome": outcome,
                                           "observed": clean(stdout[:3600]), "diagnostic": clean(stderr)})
                if budget == 0:
                    break
    finally:
        WORKERS.release()
    # A timed-out input is inconclusive even if we reached the last case.
    # Keep the remaining observations, but never announce a completed suite.
    complete = len(evidence["checks"]) == len(selected) and all(
        case["outcome"] != "time_limit" for case in evidence["checks"]
    )
    evidence["status"] = "complete" if complete else "budget_exhausted"
    return evidence
