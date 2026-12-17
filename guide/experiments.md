[Kattnip](../README.md) / Experiments

# What does a passing sample tell you?

A sample fixes the answer for one input. A counterexample can tell you which assumption to change. These two experiments use small, inspectable inputs and independent answers.

## One comparison moves a boundary

[The first program](../fixtures/experiments/core/candidates/bound_upper.cpp) moves past the target. [The second](../fixtures/experiments/core/candidates/bound_lower.cpp) stops at the first value that could equal it. Both use a half-open search interval on a sorted array.

$$
L(x)=\sum_i [a_i < x],\qquad U(x)=\sum_i [a_i \le x]
$$

Each bracket contributes one when true and zero otherwise. The difference is one exactly at an occurrence of the target. Summing shows that the error is its multiplicity. Both searches halve the remaining interval, so both cost $O(\log n)$ comparisons. Timing them would miss the point.

![The correct lower bound sits before both ones. The incorrect upper bound sits two places later. Twelve orange crosses identify cases recovered by the change.](../assets/figures/boundary.svg)

On the input above, the strict comparison keeps the search to the left of both ones.

```diff
- if (values[mid] <= target)
+ if (values[mid] < target)
      lo = mid + 1;
```

For a sorted array, both searches return an index. If no value qualifies, the index is the array length. The gap between the two indices counts every copy of the target.

$$
\underbrace{U(x)-L(x)}_{\text{extra values counted}}=\bigl|\lbrace i:a_i=x\rbrace\bigr|
$$

Run from the checkout root. The runner compiles the two fixed examples in a temporary directory. It checks the [case inventory](../engine/judge.py), the saved expected answers and the multiplicity identity. Only run this example on code you trust. It invokes the compiler directly.

```sh
python3 -IB tests/boundary.py
```

| Input group | Using `<=` | Using `<` |
| --- | ---: | ---: |
| Samples | 2 / 2 | 2 / 2 |
| Additional cases | 15 / 27 | 27 / 27 |
| Combined | 17 / 29 | 29 / 29 |

On `curated-27` the input is `3 1` followed by `1 1 2`. The difference is two. Across the suite, the strict comparison recovers twelve cases and breaks none.

## When the earliest finish loses

Each job occupies a half-open interval $[s,e)$ and pays a positive reward $w$. Two jobs can touch at an endpoint. Choose a compatible subset with the highest total reward.

![Two overlapping jobs start at zero. Finishing at one pays one. Waiting until two pays two.](../assets/figures/relay.svg)

Taking the first job to finish leaves the most time. But both jobs start at zero. Taking either rules out the other, so there is no way to earn the missing unit back. One job cannot expose this error with positive weights. Two are enough.

Let $F(t)$ be the maximum reward obtainable by time $t$, with $F(0)=0$. Group the jobs by their integer end time. For each job in $J$ that ends at $t$, add its reward to the best total at its start. Collect those totals in $B_t$.

$$
B_t=\lbrace F(s)+w:(s,t,w)\in J\rbrace
$$

The best schedule either skips all jobs ending at $t$ or takes one of them.

$$
F(t)=\max(\lbrace F(t-1)\rbrace\cup B_t)
$$

If nothing ends at $t$ in the chosen schedule, its reward is at most $F(t-1)$. Otherwise remove its last job. Everything left finishes by the start of that job, so its reward is at most $F(s)$. Conversely, either keeping the previous schedule or appending that job to an optimal prefix is feasible. These alternatives cover every optimum.

With $n$ jobs and last endpoint $T$, the bucket implementation takes $O(n+T)$ time and space. A sparse timeline can make $T$ expensive. The [C++ version with predecessor searches](../fixtures/experiments/core/candidates/window_dp.cpp) sorts by finish time and uses binary search to avoid allocating one slot per time unit. Its running time is $O(n\log n)$.

### Check the argument

```sh
python3 -IB tests/mathematics003.py
```

[The script](../tests/mathematics003.py) checks [29 saved pairs of results](../tests/fixtures/relay.json). It then generates every ordered list of zero through four jobs, allowing repeats, with endpoints in $\lbrace 0,1,2,3\rbrace$ and weights in $\lbrace 1,2,3\rbrace$. Six distinct intervals and three weights give 18 choices per job.

$$
\sum_{k=0}^{4} 18^k = 111{,}151
$$

It enumerates all subsets of each list to obtain the answer independently. Earliest finish, breaking ties by larger weight, misses **14,436** optima. The recurrence misses **zero** on this domain. These counts describe this finite Python experiment. They do not measure a user’s solve rate or predict a Kattis verdict.

[Build and test](build.md) · [Architecture](architecture.md)
