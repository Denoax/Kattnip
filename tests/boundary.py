"""Reproduce the README result with the two small C++ programs in fixtures/.

This compiles only the two checked-in examples. Run in a trusted checkout.
No network, editor, account, local service or submission is involved.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from engine.judge import CASES, CORE

def require(condition, detail):
    if not condition:
        raise RuntimeError(detail)

def run(source, cases, temporary):
    binary = temporary / source.stem
    subprocess.run([os.environ.get("CXX", "g++"), "-std=c++20", "-O2", "-Wall", "-Wextra",
                    str(source), "-o", str(binary)], check=True, timeout=60)
    result = subprocess.run([str(binary)], text=True, capture_output=True, timeout=5,
                            input="".join(row["input"] for row in cases), check=True)
    values = [int(x) for x in result.stdout.splitlines()]
    require(len(values) == len(cases), "Wrong result count")
    return values

def main():
    cases = list(CASES["boundary-beacon"].values())
    with tempfile.TemporaryDirectory() as td:
        before, after = [run(CORE / "candidates" / name, cases, Path(td))
                         for name in ["bound_upper.cpp", "bound_lower.cpp"]]
    rejected, recovered, regressions = [], [], []
    for case, u, l in zip(cases, before, after):
        n, target, *values = map(int, case["input"].split())
        expected = int(case["expected"])
        require(n == len(values) and values == sorted(values), "Invalid fixture")
        require(u-l == values.count(target) and l == expected, case["id"])
        if u != expected:
            rejected.append(case["id"])
            if l == expected:
                recovered.append(case["id"])
        elif l != expected:
            regressions.append(case["id"])
    samples = [c["id"] for c in cases if c["kind"] == "sample"]
    require(len(cases) == 29 and len(samples) == 2 and not set(samples).intersection(rejected),
            "Update sample inventory")
    require(len(recovered) == len(rejected) == 12 and not regressions, "Update the measured comparison")
    require(cases[-1]["id"] == "curated-27" and cases[-1]["input"].split()==["3","1","1","1","2"]
            and (before[-1],after[-1])==(2,0), "Update the worked example")
    print(json.dumps({"samples_passed_by_both":len(samples),"cases":len(cases),
                      "before":len(cases)-len(rejected),"after":len(cases)-len(rejected)+len(recovered)-len(regressions),
                      "recovered":recovered, "regressions":regressions},indent=2))

if __name__=="__main__":
    main()
