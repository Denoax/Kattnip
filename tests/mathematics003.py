"""Independent bounded analysis of the algorithms, never compiled player code."""
from itertools import product, combinations
import json
from pathlib import Path


def greedy(jobs):
    weight = free = 0
    for s, e, w in sorted(jobs, key=lambda x: (x[1], -x[2])):
        if s >= free:
            weight += w
            free = e
    return weight


def bucket(jobs):
    horizon = max((e for s, e, w in jobs), default=0)
    endings = [[] for _ in range(horizon+1)]
    for s, e, w in jobs:
        endings[e].append((s, w))
    scores = [0] * (horizon+1)
    for t in range(1, horizon+1):
        scores[t] = max([scores[t-1]]+[scores[s]+w for s,w in endings[t]])
    return scores[-1]


def oracle(jobs):
    best = 0
    for k in range(1,len(jobs)+1):
        for group in combinations(jobs,k):
            if all(a[1]<=b[0] or b[1]<=a[0] for a,b in combinations(group,2)):
                best = max(best,sum(j[2] for j in group))
    return best


def main():
    saved = json.loads((Path(__file__).resolve().parents[1]/"tests/fixtures/relay.json").read_text())
    a, b = saved["evidence"]
    assert len(a["checks"]) == len(b["checks"]) == 29
    for x,y in zip(a["checks"],b["checks"]):
        assert x["input"] == y["input"]
        lines=x["input"].splitlines()
        jobs=[tuple(map(int,line.split())) for line in lines[1:]]
        assert len(jobs) == int(lines[0]) <= 20
        assert oracle(jobs)==int(x["expected"])==int(y["expected"])
        assert greedy(jobs)==int(x["observed"])
        assert bucket(jobs)==int(y["observed"])
    print("Python reconstructions agree with 58 saved observations and 29 oracle answers.")
    alphabet=[(s,e,w) for s,e in combinations(range(4),2) for w in (1,2,3)]
    total=failures=dp_errors=0
    first=None
    for length in range(5):
        for seq in product(alphabet,repeat=length):
            total+=1
            exact=oracle(seq)
            if greedy(seq)!=exact:
                failures+=1
                if first is None: first=seq
            dp_errors+=bucket(seq)!=exact
    assert total==sum(18**n for n in range(5)) and dp_errors==0
    assert first == ((0,1,1),(0,2,2))
    print("All ordered sequences of 0..4 jobs, endpoints in {0,1,2,3}, s<e, weights in {1,2,3}, duplicates allowed.")
    print("Total",total,"greedy mismatches",failures,"bucket DP mismatches",dp_errors)
    print("First minimum-cardinality witness",first,"greedy",greedy(first),"optimum",oracle(first))
    print("PASS. Finite algorithm comparison only. No fresh C++ execution or Kattis verdict.")


if __name__ == "__main__":
    main()
