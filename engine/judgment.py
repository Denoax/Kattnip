"""One bounded source pattern and a controlled local intervention."""

import hashlib
import re
from uuid import uuid4

from engine.judge import CASES, evaluate

RULE = "boundary-beacon-bound-v1"
SLUG = "boundary-beacon"
WITNESS = "curated-27"

# The complete body is recognized, with no arbitrary tokens or directives.
# Consequently the two std calls use the default comparison on vector<int> iterators.
_PROGRAM = re.compile(r"""
    int\s+main\s*\(\s*\)\s*\{
    \s*int\s+(?P<size>[a-zA-Z_]\w*)\s*,\s*(?P<target>[a-zA-Z_]\w*)\s*;
    \s*(?P<guard>if\s*\(\s*!\s*\(\s*)?
    std\s*::\s*cin\s*>>\s*(?P=size)\s*>>\s*(?P=target)
    (?(guard)\s*\)\s*\)\s*return\s+0)\s*;
    \s*std\s*::\s*vector\s*<\s*int\s*>\s*(?P<vector>[a-zA-Z_]\w*)\s*\(\s*(?P=size)\s*\)\s*;
    \s*for\s*\(\s*int\s*&\s*(?P<value>[a-zA-Z_]\w*)\s*:\s*(?P=vector)\s*\)
    \s*(?P<loop>\{\s*)?std\s*::\s*cin\s*>>\s*(?P=value)\s*;(?(loop)\s*\})
    \s*std\s*::\s*cout\s*<<\s*\(\s*std\s*::\s*(?P<call>upper_bound)\s*
    \(\s*(?P=vector)\s*\.\s*begin\s*\(\s*\)\s*,\s*(?P=vector)\s*\.\s*end\s*\(\s*\)
    \s*,\s*(?P=target)\s*\)\s*-\s*(?P=vector)\s*\.\s*begin\s*\(\s*\)
    \s*\)\s*<<\s*'\\n'\s*;
    \s*(?:return\s+0\s*;\s*)?\}\s*
""", re.VERBOSE | re.ASCII)
_INCLUDE = re.compile(r"\s*#\s*include[ \t]*<(algorithm|iostream|vector)>[ \t]*\r?\n", re.ASCII)


def locate_call(source, line):
    headers, pos = [], 0
    while item := _INCLUDE.match(source, pos):
        headers.append(item[1])
        pos = item.end()
    if sorted(headers) != ["algorithm", "iostream", "vector"]:
        return None
    code = re.match(r"\s*", source[pos:], re.ASCII).end() + pos
    body = _PROGRAM.fullmatch(source, code)
    if not body or len({body[name] for name in ("size", "target", "vector", "value")}) != 4:
        return None
    start, end = body.span("call")
    if source.count("\n", 0, start) + 1 != line:
        return None
    return start, end


def assess(revision, line):
    source = revision["code"]
    span = locate_call(source, line)
    if span is None:
        return {"status": "abstained", "reason": "This draft does not resolve to the supported vector call."}
    start, end = span
    replacement = source[:start] + "lower_bound" + source[end:]
    digest = hashlib.sha256(replacement.encode()).hexdigest()
    branch = {"id": str(uuid4()), "parentId": revision["id"], "sha256": digest}
    before = evaluate(SLUG, revision["id"], revision["sha256"], source)
    if before["status"] != "complete":
        return {"status": "abstained", "reason": "The original program did not complete the suite.",
                "before": before}
    after = evaluate(SLUG, branch["id"], digest, replacement)
    if after["status"] != "complete":
        return {"status": "abstained", "reason": "The temporary version did not complete the suite.",
                "before": before, "after": after}
    for run in (before, after):
        if [case["id"] for case in run["checks"]] != list(CASES[SLUG]):
            return {"status": "abstained", "reason": "The two full runs could not be compared."}
        if any(case["outcome"] not in {"passed", "wrong_answer"} for case in run["checks"]):
            return {"status": "abstained", "reason": "A runtime limit or error prevented output comparison."}
    a = {case["id"] for case in before["checks"] if case["outcome"] == "passed"}
    b = {case["id"] for case in after["checks"] if case["outcome"] == "passed"}
    old = next(case for case in before["checks"] if case["id"] == WITNESS)
    new = next(case for case in after["checks"] if case["id"] == WITNESS)
    if WITNESS not in b - a or old["outcome"] != "wrong_answer":
        return {"status": "abstained", "reason": "The equality witness did not isolate a recovered input."}
    return {
        "status": "compared", "marker": {"line": line, "rule": RULE, "sha256": revision["sha256"],
            "byteStart": len(source[:start].encode()), "byteEnd": len(source[:end].encode()),
            "from": "upper_bound", "to": "lower_bound", "category": "observed",
            "scope": "Sorted std::vector<int>; default comparison; full Boundary Beacon check suite."},
        "branch": branch, "before": before, "after": after,
        "witness": {"id": WITNESS, "input": old["input"], "expected": old["expected"],
                    "before": old["observed"].strip(), "after": new["observed"].strip()},
        "counts": {"before": len(a), "after": len(b), "recovered": len(b-a), "regressed": len(a-b)},
    }
