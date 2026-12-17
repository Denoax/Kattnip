"""Private, session-only C++ tests for a specific Open Kattis practice slug.

No task scraping, verdict API, official judge claims or filesystem history.
Expected answers are supplied by the player and compared as exact token strings.
"""
import hashlib
import json
import re
import threading

from . import judge

MAX_CASES = 12
MAX_PROBLEMS = 32
MAX_INPUT = 8192
MAX_EXPECTED = 3600
PERSONAL_JUDGE = "Kattis Engine · personal checks"
EMPTY = (None, ())


def valid_slug(slug):
    if not isinstance(slug, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", slug):
        raise ValueError("Invalid practice problem ID.")


def field(value, limit, label):
    if not isinstance(value, str) or len(value) > limit or len(value.encode("utf-8")) > limit:
        raise ValueError(f"{label} must be text of at most {limit} UTF-8 bytes.")
    if any(not c.isprintable() and c not in "\n\r\t" for c in value):
        raise ValueError(f"Use plain text in {label.lower()}.")
    return value


def normalize(cases):
    if not isinstance(cases, list) or len(cases) > MAX_CASES:
        raise ValueError(f"Provide a list of up to {MAX_CASES} personal cases.")
    entries = []
    for case in cases:
        if not isinstance(case, dict) or case.keys() != {"input", "expected"}:
            raise ValueError("Each case needs input and expected output.")
        data = field(case["input"], MAX_INPUT, "Input")
        expected = field(case["expected"], MAX_EXPECTED, "Expected output")
        if not expected.strip():
            raise ValueError("Expected output must contain at least one token.")
        entries.append((data, expected))
    return tuple(entries)


def public(snapshot):
    suite, pairs = snapshot
    return {"suite": suite, "cases": [{"input": data, "expected": expected} for data, expected in pairs]}


def tokens_match(stdout, expected):
    return stdout.split() == expected.split()


class Personal:
    def __init__(self):
        self._sets = {}
        self._lock = threading.Lock()

    def inventory(self):
        with self._lock:
            return {slug: pair[0] for slug,pair in sorted(self._sets.items())}

    def read(self, slug):
        valid_slug(slug)
        with self._lock:
            return public(self._sets.get(slug, EMPTY))

    def save(self, slug, cases, base):
        valid_slug(slug)
        pairs = normalize(cases)
        canonical = json.dumps(pairs, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
        snapshot = (f"kattis/{slug}/personal-v1/{digest}", pairs)
        with self._lock:
            if base != self._sets.get(slug, EMPTY)[0]:
                raise RuntimeError("Personal cases changed. Reload them before saving.")
            if not pairs:
                self._sets.pop(slug, None)
                return public(EMPTY)
            if slug not in self._sets and len(self._sets) >= MAX_PROBLEMS:
                raise RuntimeError("Clear a saved set before adding another problem.")
            self._sets[slug] = snapshot
            return public(snapshot)

    def evaluate(self, slug, revision, suite=None):
        valid_slug(slug)
        with self._lock:
            current, pairs = self._sets.get(slug, EMPTY)
        if not pairs:
            raise RuntimeError("Add a personal case in VS Code before running checks.")
        if suite is not None and current != suite:
            raise RuntimeError("Personal cases changed. Reload before running.")
        if not isinstance(revision, dict) or not isinstance(revision.get("id"), str) or not revision["id"]:
            raise ValueError("Missing revision ID.")
        source = revision.get("code")
        if not isinstance(source, str) or len(source.encode("utf-8")) > judge.MAX_SOURCE:
            raise ValueError("Use a C++ revision of up to 64,000 UTF-8 bytes.")
        digest = hashlib.sha256(source.encode("utf-8")).hexdigest()
        if revision.get("sha256") != digest:
            raise ValueError("Snapshot hash mismatch.")
        selected = [{"id": f"personal-{i:02d}", "kind": "personal", "input": data, "expected": expected}
                    for i, (data, expected) in enumerate(pairs, 1)]
        result = judge.run_suite(selected, revision["id"], digest, source, judge=PERSONAL_JUDGE,
                                 version=None, suite=current, matches=tokens_match)
        # Do not hold the lock across compilation. A concurrent save invalidates old evidence.
        with self._lock:
            if current != self._sets.get(slug, EMPTY)[0]:
                raise RuntimeError("Personal cases changed during this run. Run again.")
        return result
