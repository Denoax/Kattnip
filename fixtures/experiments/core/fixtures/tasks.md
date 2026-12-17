# Original task specifications

## Boundary Beacon

Input one case. The first line contains integers n and x. The next line contains n integers in nondecreasing order (it may be blank). Output the number of values strictly less than x, equivalently the first zero-based index with value at least x, using n if none exists. Constraints: 0 ≤ n ≤ 100,000; values and x between −1,000,000 and 1,000,000 inclusive. One query per case. A linear scan is acceptable.

Public samples: ([-3,0,4], 1) → 2; ([], 8) → 0. The small exhaustive campaign deliberately restricts n to 0…6, values to −1,0,1, and x to −2…2.

## Relay Windows

You control a relay which can accept any subset of n proposed transmissions. A proposal occupies the half-open interval [s,e) and pays w points. Overlapping transmissions cannot both be accepted. Proposals may have identical times. Return the maximum total points. Input n, followed by n lines containing s e w. Output a single integer. Constraints: 0 ≤ n ≤ 100,000; 0 ≤ s < e ≤ 100,000; 1 ≤ w ≤ 1,000,000. Input order has no priority. Arithmetic must accommodate totals beyond 32 bits.

Public samples: [(0,1,3),(0,3,4),(1,2,2)] → 5; [] → 0. Repeat-until-EOF is an experimental batching convention; each constituent case is a standalone input.

The tasks, implementations, traces and corpora in this directory are original research fixtures. No judge data, third-party submissions or player telemetry are included.
