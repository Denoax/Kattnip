"""Bounded local C++ practice questions. No execution, imports of user code or scoring.

See insight.md for grammar, blind spots, cost model and verification.
"""

from collections import defaultdict
from dataclasses import dataclass
import re

# Explicitly consume comments and literals so that a quoted expression cannot
# create a call edge. A malformed token invalidates the analysis for the draft.
_TOKEN = re.compile(r"""
    (?P<space>\s+|//[^\n]*|/\*.*?\*/)
  | (?P<include>\#[ \t]*include[ \t]*(?:<[^<>\n]+>|"[^"\n]+"))
  | (?P<raw>(?:u8|[uUL])?R"(?P<sep>[^()\s\\]{0,16})\(.*?\)(?P=sep)")
  | (?P<bad>/\*|(?:u8|[uUL])?R"|\#|\\)
  | (?P<literal>(?:u8|[uUL])?(?:"(?:[^\\"\n]|\\.)*"|'(?:[^\\'\n]|\\.)*'))
  | (?P<number>\d[\w'.]*)
  | (?P<id>[A-Za-z_]\w*)
  | (?P<op>::|->|<<|>>|\+\+|--|[!<>=+*/%&|-]=|&&|\|\||[^'"])
""", re.VERBOSE | re.DOTALL)
_PAIR = {"(": ")", "[": "]", "{": "}"}
_INT = {"int", "int32_t"}
_SIGNED = _INT | {"long", "long long", "int64_t"}
_UNSIGNED = {"unsigned", "size_t", "uint32_t", "uint64_t"}
_FP = {"double", "float"}
_PRIMITIVE = _SIGNED | _UNSIGNED | _FP | {"signed", "auto", "char", "short", "bool", "void"}
_ZERO = re.compile(r"0(?:u(?:ll?)?|ll?u?)?", re.IGNORECASE)
_CONTAINER = {"vector", "array", "deque", "string", "list", "map", "set", "unordered_map"}


@dataclass
class Function:
    name: str
    params: list
    start: int
    end: int


class Draft:
    def __init__(self, code):
        if len(code) > 64_000 or "\\\n" in code or "\\\r\n" in code:
            raise ValueError
        # Sentinels allow a few tokens of safe lookahead in incomplete drafts.
        self.t = t = [""] * 10
        self.locations = {}
        self.pairs = {}
        self.marks = {}
        stack = []
        pos, line, col = 0, 1, 1
        while pos < len(code):
            match = _TOKEN.match(code, pos)
            if not match or match.lastgroup == "bad":
                raise ValueError
            pos = match.end()
            raw = match.group()
            word = "literal" if match.lastgroup in ("raw", "literal") else raw
            if match.lastgroup not in ("space", "include"):
                i = len(t)
                if i >= 20_010 or len(word) > 128 or len(stack) > 128:
                    raise ValueError
                self.locations[i] = (line, col, col + len(raw.encode("utf-16-le")) // 2)
                if word in _PAIR:
                    stack.append(i)
                elif word in _PAIR.values():
                    if not stack or _PAIR[t[stack[-1]]] != word:
                        raise ValueError
                    j = stack.pop()
                    self.pairs[j], self.pairs[i] = i, j
                t.append(word)
            if "\n" in raw:
                line += raw.count("\n")
                col = 1
                raw = raw.rsplit("\n", 1)[1]
            col += len(raw.encode("utf-16-le")) // 2
        if stack:
            raise ValueError
        self.stop = len(t)
        t.extend([""] * 10)

    def mark(self, i, kind, title, why, math, resource, question):
        if i in self.marks or len(self.marks) >= 40:
            return
        line, column, endColumn = self.locations[i]
        self.marks[i] = dict(line=line, column=column, endColumn=endColumn, kind=kind,
                             title=title, why=why, math=math, resource=resource, question=question)

    def arguments(self, opening):
        """Top-level comma groups. Jump over complete nested expressions."""
        t = self.t
        start = i = opening + 1
        end = self.pairs[opening]
        groups = []
        while i < end:
            if t[i] == ",":
                groups.append((start, i))
                start = i + 1
            i = self.pairs[i] + 1 if t[i] in _PAIR else i + 1
        if start < end:
            groups.append((start, end))
        return groups

    def functions(self):
        t = self.t
        found = []
        i = segment = 10
        while i < self.stop:
            if t[i] == ";":
                segment = i + 1
            if t[i] != "{":
                i += 1
                continue
            end = self.pairs[i]
            k = i - 1 - (t[i-1] == "noexcept")
            if t[k] == ")":
                j = self.pairs[k]
                if (t[j-1].isidentifier() and t[j-2] in _PRIMITIVE | _CONTAINER | {">"}
                        and "template" not in t[segment:j]):
                    found.append(Function(t[j-1], self.arguments(j), i, end))
            i = segment = end + 1
        return found


def _components(graph):
    # Kosaraju, using explicit iterators so input nesting cannot consume the
    # interpreter's call stack.
    reverse = {v: set() for v in graph}
    done, seen = [], set()
    for root in graph:
        if root in seen:
            continue
        stack = [(root, iter(graph[root]))]
        seen.add(root)
        while stack:
            v, it = stack[-1]
            child = next(it, None)
            if child is None:
                done.append(v)
                stack.pop()
                continue
            reverse[child].add(v)
            if child not in seen:
                stack.append((child, iter(graph[child])))
                seen.add(child)
    while done:
        v = done.pop()
        if v not in seen:
            continue
        component, stack = {v}, [v]
        seen.remove(v)
        while stack:
            for p in reverse[stack.pop()]:
                if p in seen:
                    component.add(p)
                    seen.remove(p)
                    stack.append(p)
        if len(component) > 1 or v in graph[v]:
            yield component


def _calls(d, functions):
    t = d.t
    groups = defaultdict(list)
    for f in functions:
        groups[f.name].append(f)
    # Never guess which overload a call targets.
    unique = {name: fs[0] for name, fs in groups.items() if len(fs) == 1 and name != "main"}
    graph, sites = {name: set() for name in unique}, defaultdict(list)
    for name, f in unique.items():
        shadow = {t[b-1] for a, b in f.params}
        shadow.update(t[i] for i in range(f.start+1, f.end) if t[i-1] in _PRIMITIVE)
        for i in range(f.start+1, f.end):
            target = t[i]
            if (target in unique and target not in shadow and t[i+1] == "("
                    and t[i-1] not in {".", "->", "::", "new"}
                    and len(d.arguments(i+1)) == len(unique[target].params)):
                graph[name].add(target)
                sites[name].append(i)
    for component in _components(graph):
        for name in sorted(component):
            f = unique[name]
            hits = [i for i in sites[name] if t[i] in component]
            _recursion(d, f, hits, component)
            for a, b in f.params:
                container = next((i for i in range(a, b) if t[i] in _CONTAINER), None)
                if container is not None and not set(t[a:b]) & {"&", "&&", "*"}:
                    d.mark(container, "storage", "A copy on every level?",
                           "Passing an lvalue container by value can duplicate its elements at each recursive call.",
                           "For a vector of m integers and d live copies, payload alone is m × d × sizeof(int).",
                           "Copying 10,000 four-byte integers at 1,000 levels needs about 38 MiB.",
                           "Can a const reference preserve the state you need?")


def _recursion(d, f, hits, component):
    t, i = d.t, hits[0]
    body = t[f.start+1:f.end]
    args = [t[j+2:d.pairs[j+1]] for j in hits[:2]]
    param = t[f.params[0][1]-1] if len(f.params) == 1 else None
    name = f.name
    if len(component) > 1:
        names = ", ".join(sorted(component)[:5]) + ("…" if len(component) > 5 else "")
        d.mark(i, "recursion", "Mutual recursion",
               f"The apparent call {name} → {t[i]} belongs to a cycle involving {names}. Trace a full return to the original function.",
               "A(n) → B(n−1) → A(n) makes zero net progress. Try a rank on both the argument and phase.",
               "Without frame elimination, d trips around a k-call cycle can retain k × d frames.",
               "Which well-founded measure shrinks over the entire cycle?")
    elif len(hits) > 1 and hits[1] < d.pairs[i+1]:
        d.mark(i, "recursion", "Nested recursion",
               "The inner result feeds an outer call. A smaller input to the inner call alone cannot establish termination.",
               "For f(f(n−1)), show that both n−1 and the returned f(n−1) fall below n, or choose a different rank.",
               "Maximum live depth follows the longest pending chain. Two nested sites do not imply a binary tree.",
               "What upper bound can you prove on the inner return value?")
    elif any(t[k].lower() in {"memo", "dp", "cache"} and
             (t[k+1] == "[" or (t[k+1] == "." and t[k+2] in {"find", "count", "contains", "at"}
                                and t[k+3] == "(")) for k in range(f.start+1, f.end)):
        d.mark(i, "recursion", "Is the cache key complete?",
               "A table and a recursive call appear together. In knapsack, the same item index can yield a different answer at two remaining budgets.",
               "With constant-time lookup and work per transition, an acyclic cache costs O(states + transitions) if each state expands once.",
               "Ordered map lookups can add a logarithmic factor. Budget for stored keys and the longest chain of pending calls.",
               "Can two paths reach this key with different remaining choices?")
        if len(f.params) == 2:
            l, r = (t[b-1] for a, b in f.params)
            for k in range(f.start+1, f.end):
                if t[k].lower() in {"memo", "dp", "cache"} and t[k+1:k+7] == ["[", l, "]", "[", r, "]"]:
                    d.mark(k, "algorithm", "If the pair describes an interval",
                           f"Check whether {l} and {r} include both endpoints. Trace a singleton and an empty interval before accessing the table.",
                           "For n entries there are n(n + 1)/2 nonempty contiguous intervals. Trying every internal split takes Θ(n³) total split checks.",
                           "A dense n × n table with eight-byte values costs 8n² bytes even if you fill only one triangle.",
                           "Does each dependency use a strictly shorter interval?")
                    break
    elif "push_back" in body and "pop_back" in body:
        d.mark(i, "recursion", "Restore the branch state",
               "A push and pop surround a search in this function. Trace the first sibling after an early return.",
               "With b ≥ 2 choices at depth d, a full tree visits (bᵈ⁺¹ − 1)/(b − 1) nodes before pruning.",
               "One mutable path can use O(d) slots. Saving every leaf can cost O(d × bᵈ).",
               "Which changes must you undo before trying the next choice?")
    elif name.lower() in {"dfs", "flood", "floodfill"} or set(body) & {"visited", "vis", "seen"}:
        d.mark(i, "recursion", "Try a cycle and a chain",
               "For reachability, try 0 → 1 → 0. Mark each vertex before descent. Enumerating simple paths instead needs path-local membership.",
               "A full adjacency-list DFS costs O(V + E) when each vertex expands once and each edge takes constant work.",
               "A V-vertex path can retain V frames even if every vertex has at most two neighbors.",
               "What prevents revisiting a vertex already on this path?")
    elif len(hits) > 1:
        half = all(a == [param, "/", "2"] or a == [param, ">>", "1"] for a in args) and len(hits) == 2
        # Two syntactic sites can be exclusive branches. Only attribute the
        # Fibonacci sum model to a direct sum of the two visible calls.
        fib = (len(hits) == 2 and [param, "-", "1"] in args and [param, "-", "2"] in args
               and t[d.pairs[i+1]+1:hits[1]] == ["+"])
        if fib:
            d.mark(i, "recursion", "A Fibonacci-shaped call tree",
                   f"If both calls run at every n ≥ 2 and stop at 0 and 1, {name}(4) visits nine nodes. The state 2 appears twice.",
                   "With no caching, C(n) = 1 + C(n−1) + C(n−2). From C(0) = C(1) = 1, C(n) = 2Fₙ₊₁ − 1 where F₀ = 0 and F₁ = 1.",
                   "The longest chain uses O(n) frames. If n fully identifies a pure subproblem, caching can cut work to O(n) for constant-cost steps.",
                   "Which repeated calls disappear if you store the answer for 2?")
            return
        d.mark(i, "recursion", "Two halves, one stack" if half else "Count calls and depth separately",
               f"There are {len(hits)} apparent calls to {name}. Check which ones actually run together and which occupy separate branches.",
               ("With both halves and linear nonrecursive work, T(n) = 2T(⌊n/2⌋) + Θ(n) gives Θ(n log n)."
                if half else "Two uncached n−1 children with constant work give Θ(2ⁿ) calls. Two exclusive branches can visit just one child."),
               ("For positive n halved until 1, the live chain has ⌊log₂ n⌋ + 1 frames."
                if half else "A full binary tree of depth d has 2ᵈ⁺¹ − 1 nodes but only d + 1 frames along a path."),
               "At n = 4, how many calls are active at the deepest point?")
    elif args[0] in ([param, "/", "2"], [param, ">>", "1"]):
        d.mark(i, "recursion", "One halving step",
               f"For nonnegative integers, halving 8 takes the path 8 → 4 → 2 → 1. Halving 0 yields 0, so inspect the stop condition.",
               "With one call per step and constant other work, T(n) = T(⌊n/2⌋) + Θ(1) gives Θ(log n) for positive n.",
               "Stopping at 1 requires ⌊log₂ n⌋ + 1 live frames without elimination. A loop around the call can change the work.",
               "Does every reachable input stop before a repeated argument?")
    elif args[0] == [param]:
        d.mark(i, "recursion", "Does the state change?",
               f"The argument uses the same name as the parameter of {name}. Check for mutation, side effects or a separate progress measure.",
               "If all state stays fixed, the next call repeats the same transition and never approaches a base case.",
               "Without elimination, each repeat may consume another frame.",
               "For the smallest non-base input, what changes before the next call?")
    else:
        tail = t[i-1] == "return" and t[d.pairs[i+1]+1] == ";"
        d.mark(i, "recursion", "Tail position" if tail else "Find a decreasing measure",
               ("The return expression is a direct call. Destructors and return conversions may still require work afterward."
                if tail else "Trace the smallest non-base input. A step of n−2 with a base only at zero can skip it for odd n."),
               "If each call shrinks n by one until zero with constant other work, T(n) = T(n−1) + Θ(1) gives Θ(n).",
               "Allow up to n + 1 frames for that model. C++ code cannot rely on tail-call elimination.",
               "Which nonnegative rank decreases on every reachable step?")


def _declarations(t, i):
    """Plain scalar declarations and simple comma lists only."""
    j = i - 1
    if t[j] in {"&", "&&"}:
        j -= 1
    while t[j] in {"const", "volatile"} and i-j <= 3:
        j -= 1
    typ = t[j]
    if typ not in _PRIMITIVE:
        return None
    if typ == "char" and t[j-1] == "unsigned":
        return "unsigned"
    # Preserve signedness and width through "unsigned long long int",
    # "long long int" and ordinary scalar references.
    prefix = []
    while len(prefix) < 6 and t[j] in {"unsigned", "signed", "long", "int", "short", "const", "volatile"}:
        prefix.append(t[j])
        j -= 1
    if "unsigned" in prefix:
        return "unsigned"
    if "long" in prefix:
        return "long long" if prefix.count("long") > 1 else "long"
    if "short" in prefix:
        return "short"
    return "int" if typ == "signed" else typ


def _unsigned_zero(t, i, left, right):
    """Bound both operands so casts and offsets do not inherit a name's type."""
    if (t[i-2] not in {"(", "return", ";", "&&", "||", "=", "?", ":", ",", "{"}
            or t[i+2] not in {";", ")", "&&", "||", "?", ":", ",", "}"}):
        return None
    if left in _UNSIGNED and _ZERO.fullmatch(t[i+1]):
        return {">=": "always", "<": "never"}.get(t[i])
    if right in _UNSIGNED and _ZERO.fullmatch(t[i-1]):
        return {"<=": "always", ">": "never"}.get(t[i])


def _lambda(d, start):
    """Two common local lambda forms. Never resolve an arbitrary callable."""
    t = d.t
    capture_end = d.pairs[start]
    if t[capture_end+1] != "(" or not t[start-2].isidentifier():
        return
    name = t[start-2]
    generic = t[start-3] == "auto"
    wrapper = t[start-3] == ">" and "function" in t[max(10, start-24):start-3]
    args = d.arguments(capture_end+1)
    body = d.pairs[capture_end+1] + 1
    if t[body] == "->" and t[body+1] in _PRIMITIVE:
        body += 2
    if t[body] != "{":
        return
    if generic and args:
        a, b = args[0]
        if t[a] != "auto" or b - a < 2 or not t[b-1].isidentifier():
            return
        callee = t[b-1]
    elif wrapper and "&" in t[start:capture_end]:
        callee = name
    else:
        return
    for j in range(body+1, d.pairs[body]):
        if t[j-1] in {".", "->", "::"} or t[j:j+2] != [callee, "("]:
            continue
        if generic and (t[j+2] != callee or t[j+3] not in {",", ")"}):
            continue
        d.mark(j, "recursion", "Trace the recursive lambda",
               f"Check that {callee} refers to {name} at the call site. A capture by reference can share mutable state across branches.",
               "A call with one child per step and a rank decreasing by one takes at most r + 1 calls from rank r ≥ 0.",
               "Pass the closure by reference if copies are expensive. Verify that every referenced capture outlives the calls.",
               "Which argument or captured value strictly decreases?")
        return


def _numeric(d, f):
    t = d.t
    types = {}
    for a,b in f.params:
        if b-a >= 2 and (typ := _declarations(t, b-1)):
            types[t[b-1]] = typ

    # Save bindings per brace scope. Unknown expressions stay unknown.
    scopes = [{}]
    for i in range(f.start+1, f.end):
        w = t[i]
        if w == "[" and t[i-1] == "=":
            _lambda(d, i)
        if w == "{":
            scopes.append({})
        elif w == "}":
            for name, old in scopes.pop().items():
                types[name] = old
        if w.isidentifier() and w not in _PRIMITIVE and (typ := _declarations(t, i)):
            j = i
            while True:
                scopes[-1].setdefault(t[j], types.get(t[j]))
                types[t[j]] = typ
                if t[j+1] != "," or not t[j+2].isidentifier() or t[j+2] in _PRIMITIVE:
                    break
                j += 2
        left, right = types.get(t[i-1]), types.get(t[i+1])
        before, after = t[i-1], t[i+1]
        if (w == "*" and left in _INT and right in _INT
                and t[i-2] not in {"*", "/", "%", ")", ".", "->", "::"}
                and t[i+2] not in {"(", ".", "->", "["}):
            d.mark(i, "types", "Widen before multiplying",
                   f"If {before} × {after} uses signed 32-bit arithmetic, the product can overflow before assignment to a wider result.",
                   "46,341² = 2,147,488,281 > 2³¹ − 1. Signed overflow is undefined.",
                   "A 64-bit temporary holds any product of two signed 32-bit inputs. Also bound the total if you add many products.",
                   "Would multiplying the first operand by 1LL keep the entire expression in range?")
        elif w == "size" and before == "." and t[i+1:i+5] == ["(", ")", "-", "1"]:
            d.mark(i, "types", "The empty case",
                   "For a standard vector, size() returns an unsigned count. Check for emptiness before forming a last index.",
                   "If subtraction stays unsigned at width w, 0 − 1 wraps to 2ʷ − 1.",
                   "An index over [0, size) needs constant extra storage.",
                   "Can you start at size and decrement only when the index is positive?")
        elif (w in {"<", "<=", ">", ">=", "==", "!="} and
              ((left in _SIGNED and (right in _UNSIGNED or t[i+2:i+6] == [".", "size", "(", ")"]))
               or (right in _SIGNED and (left in _UNSIGNED or t[i-4:i] == [".", "size", "(", ")"])))):
            d.mark(i, "types", "Which type wins the comparison?",
                   "A signed index and an apparent unsigned count meet here. A negative sentinel can change ordering after conversion.",
                   "If converted to w-bit unsigned, −1 becomes 2ʷ − 1 and compares greater than 0.",
                   "C++20 std::cmp_less compares signed and unsigned integers in constant time.",
                   "How should this test behave if the index is −1?")
        elif w in {"<", ">", "<=", ">="} and (test := _unsigned_zero(t, i, left, right)):
            d.mark(i, "types", "Zero is still inside the range" if test == "always" else "Can an unsigned value be negative?",
                   f"For an unsigned value this comparison is {test} true. In a reverse loop, decrementing it at zero can restart the count.",
                   "Subtracting one modulo 2ʷ sends 0 to 2ʷ − 1.",
                   "A loop from size down to 1 takes size steps and O(1) space.",
                   "Could you guard i > 0 and decrement before indexing?")
        elif w == "<<" and before in {"1", "1u", "1U", "1ULL", "1ull", "1LL", "1ll"} and t[i-2] != "<<":
            width = 64 if "ll" in before.lower() else 32
            if not (after.isdecimal() and int(after) < width and t[i+2] in {";", ")", "]", ","}):
                d.mark(i, "types", "Bound the shift count",
                       "The promoted left operand determines the width. Assigning the result to a larger integer cannot widen the shift.",
                       f"For a {width}-bit operand the count must satisfy 0 ≤ k < {width}. A count of {width} is undefined.",
                       "For subset DP, 2²⁵ eight-byte entries already occupy 256 MiB.",
                       "Can the largest allowed input reach or exceed this width?")
        elif w == "%" and (left in _SIGNED or before == ")" or (before.isdecimal() and t[i-2] == "-")):
            d.mark(i, "types", "Remainder can be negative",
                   "With a negative dividend, C++ integer remainder can stay negative. This matters if the result becomes an index.",
                   "−7 % 5 = −2. For m > 0, adding m only to a negative remainder moves it into [0, m).",
                   "The correction uses one comparison and at most one addition.",
                   "Can subtraction or a negative input reach this operation?")
        elif w in {"==", "!="} and (left in _FP or right in _FP):
            d.mark(i, "types", "Should equality be exact?",
                   "Exact comparisons suit sentinels and some integer-valued data. Rounded arithmetic can make equal mathematical results differ.",
                   "In binary64, rounding 0.1 + 0.2 typically gives a result just above the representation of 0.3.",
                   "For finite values, a combined absolute and relative tolerance takes constant work. Use the problem’s error specification.",
                   "What error is allowed near zero and at the largest input?")
        elif w == "=" and left in _INT and right in {"long long", "int64_t", "uint64_t", "size_t"} and t[i+2] == ";":
            d.mark(i, "types", "Will this conversion preserve the value?",
                   f"The declared destination appears narrower than {after}. Try the largest value the producer can return.",
                   "Under C++20, converting 2³¹ to a signed 32-bit integer yields −2³¹.",
                   "Keeping a 64-bit value costs four additional bytes over a 32-bit value.",
                   "Can you prove a bound before narrowing?")
        elif w == "accumulate" and t[i-2:i] == ["std", "::"] and after == "(":
            args = d.arguments(i+1)
            if len(args) == 3 and t[slice(*args[-1])] == ["0"]:
                d.mark(i, "types", "The seed sets the accumulator type",
                       "An initial 0 selects int for the accumulator. A larger destination receives the result only after the fold.",
                       "100,000 terms worth 1,000,000 each sum to 10¹¹, well above a signed 32-bit maximum.",
                       "A 0LL seed gives a long long accumulator with the same linear traversal.",
                       "What is the largest possible partial sum?")
        elif (w == "bitset" and t[i-2:i] == ["std", "::"] and after == "<" and t[i+3] == ">"
              and t[i+2].isascii() and t[i+2].isdecimal() and not t[i+2].startswith("0")):
            size = int(t[i+2])
            d.mark(i, "storage", "Which bits fit?",
                   "A fixed bitset drops positions that shift beyond its width. For subset sums, target zero also needs a bit.",
                   f"With {size:,} bits, indices run from 0 through {size-1:,}. Covering every sum up to B requires B + 1 bits.",
                   f"Packed into 64-bit words, this layout needs {(size+63)//64:,} words before overhead. The implementation may differ.",
                   "Can the largest reachable target exceed the last index?")
        elif w == "[" and t[i+1] == before and t[i+2:i+7] == [".", "size", "(", ")", "]"]:
            d.mark(i, "storage", "One past the last element",
                   "For a vector, size() counts elements. It is never the index of an existing element.",
                   "At size 1 the only index is 0. At size 0 no element is available.",
                   "If you need the final element, back() is constant time on a nonempty vector.",
                   "Does an empty input have a separate path?")
        elif w == "push_back" and before == "." and after == "(":
            # A lexical reminder only for obvious recent iterator uses on this receiver.
            receiver = t[i-2]
            for k in range(max(f.start+1, i-80), i-5):
                if t[k:k+5] == [receiver, ".", "begin", "(", ")"] and t[k-1] == "=":
                    if t[k-2] in t[i+2:min(f.end, i+82)]:
                        d.mark(i, "storage", "Is the saved iterator still valid?",
                               f"If {receiver} is a vector, growing past capacity invalidates every previous iterator, pointer and reference.",
                               "Try size = capacity = 1. Appending a second element forces a vector to reallocate.",
                               "Growth can move O(n) elements even though repeated appends are amortized constant time.",
                               "Can you store an index and reacquire the iterator after the append?")
                        break
        elif (w == "[" and t[i-2] in {"int", "double", "float", "int64_t"} and t[i-3] != "static"
              and after.isdecimal() and len(after) < 10 and not after.startswith("0") and t[i+2] == "]"):
            size = 8 if t[i-2] in {"double", "int64_t"} else 4
            total = int(after) * size
            if total >= 262144:
                d.mark(i, "storage", "Check the frame budget",
                       "This local array may occupy automatic storage on every live call. The actual stack limit depends on the runner.",
                       f"At {size} bytes per element, {int(after):,} entries occupy {total:,} bytes.",
                       "Multiply by the number of live copies. Dynamic storage still counts toward the process memory limit.",
                       "Can you reuse one buffer across calls?")


def analyze(code):
    """Return at most 40 localized prompts. An empty list is never an all-clear."""
    if not isinstance(code, str):
        return []
    try:
        draft = Draft(code)
    except ValueError:
        return []
    funcs = draft.functions()
    if len(funcs) > 256:
        return []
    _calls(draft, funcs)
    for f in funcs:
        _numeric(draft, f)
    return [draft.marks[i] for i in sorted(draft.marks)]
