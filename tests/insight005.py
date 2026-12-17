"""Run directly with python3 -B tests/insight005.py. No compiler, model or user files."""
from pathlib import Path
import random
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.insight import analyze, _components


def text_at(code, m):
    row = code.split("\n")[m["line"] - 1].encode("utf-16-le")
    return row[2 * (m["column"] - 1):2 * (m["endColumn"] - 1)].decode("utf-16-le")


class Insights(unittest.TestCase):
    def check(self, code, title, token, n=1):
        entries = [m for m in analyze(code) if m["title"] == title]
        self.assertEqual(len(entries), n, (code, analyze(code)))
        for m in entries:
            self.assertIn(m["kind"], ("types", "recursion", "storage", "algorithm"))
            self.assertTrue(all(m[k] for k in ("question", "math", "why", "resource")))
            self.assertEqual(text_at(code, m), token)

    def test_recursion_family(self):
        cases = [
            ("return f(n-1);", "Tail position"),
            ("return 1 + f(n-2);", "Find a decreasing measure"),
            ("return f(n);", "Does the state change?"),
            ("return f(f(n-1));", "Nested recursion"),
            ("return f(n-1)+f(n-1);", "Count calls and depth separately"),
            ("return f(n-1)+f(n-2);", "A Fibonacci-shaped call tree"),
            ("return f(n/2);", "One halving step"),
            ("return f(n/2)+f(n/2);", "Two halves, one stack"),
            ("return memo[n] = f(n-1);", "Is the cache key complete?"),
            ("path.push_back(n); f(n-1); path.pop_back(); return 1;", "Restore the branch state"),
            ("seen[n] = 1; for (int v : adj[n]) f(v); return 0;", "Try a cycle and a chain"),
        ]
        for body, title in cases:
            self.check("int f(int n){ if(n <= 0) return 0;\n" + body + "}", title, "f")

    def test_mutual_and_dag(self):
        code = "bool g(int); bool f(int x){return g(x-1);} bool g(int n){return f(n+1);}"
        self.assertEqual([text_at(code, m) for m in analyze(code)], ["g", "f"])
        self.assertTrue(all(m["title"] == "Mutual recursion" for m in analyze(code)))
        self.assertEqual(analyze(code.replace("f(n+1)", "true")), [])

    def test_lambdas_and_table(self):
        generic = "int main(){auto go = [&](auto&& self,int n)->int{return n ? self(self,n-1) : 1;};}"
        wrapper = "int main(){std::function<int(int)> go = [&](int n){return n ? go(n-1) : 1;};}"
        self.check(generic, "Trace the recursive lambda", "self")
        self.check(wrapper, "Trace the recursive lambda", "go")
        self.assertEqual(analyze(generic.replace("self(self,", "self(other,")), [])
        self.assertEqual(analyze(wrapper.replace("go(n-1)", "other(n-1)")), [])
        table = "int f(int l, int r){return dp[l][r] = f(l+1,r);}"
        self.check(table, "If the pair describes an interval", "dp")
        self.check(table.replace("[l][r]", "[l]"), "If the pair describes an interval", "dp", 0)
        self.check("int main(){std::bitset<1024> x;}", "Which bits fit?", "bitset")
        self.assertEqual(analyze("int main(){std::bitset<N> x;}"), [])

    def test_no_edge(self):
        for code in [
            "int f(int x){return h(x);}",
            "int f(int x){return f(x, 0);}",
            "int f(int x){return ns::f(x);}",
            "int f(int x){return obj.f(x);}",
            "int f(int x){return f(x-1);} double f(double x){return x;}",
            "template<class T> int f(T x){return f(x);}",
            "int f(int x){auto f = g; return f(x);}",
            "int f(int n){ /* f(n); */ return 0; }",
            'void f(){auto s = "f()"; // f()\n}',
            'void f(){auto s = R"abc("f()" /*)abc";}',
            '#define f h\nint f(int x){return f(x);}',
            '#if 0\nint f(int x){return f(x);}\n#endif',
            'void f(){// hello\\\nf();\n}',
            'int f(int n){ f(n-1);',
            'int f(int n){ f(n-1); /*}',
            'int f(int n){ const char* q = "f(n); }',
            'int f(int n){ return f(n]; }',
        ]:
            self.assertEqual(analyze(code), [], code)

    def test_numeric(self):
        cases = [
            ("int a,b; long long z=a*b;", "Widen before multiplying", "*"),
            ("int a; long long z=(long long)(a*a);", "Widen before multiplying", "*"),
            ("auto last=v.size()-1;", "The empty case", "size"),
            ("int i=-1; if(i<v.size()) ++i;", "Which type wins the comparison?", "<"),
            ("unsigned i=10; while (i>=0) --i;", "Zero is still inside the range", ">="),
            ("auto x=1<<32;", "Bound the shift count", "<<"),
            ("auto x=1ULL<<64;", "Bound the shift count", "<<"),
            ("int a=-2; auto x=a%2;", "Remainder can be negative", "%"),
            ("double a=0.1; if(a==0.1) break;", "Should equality be exact?", "=="),
            ("long long x; int y=x;", "Will this conversion preserve the value?", "="),
            ("std::accumulate(v.begin(), v.end(), 0);", "The seed sets the accumulator type", "accumulate"),
            ("return v[v.size()];", "One past the last element", "["),
            ("auto it=v.begin(); v.push_back(3); return *it;", "Is the saved iterator still valid?", "push_back"),
            ("int dp[1000000];", "Check the frame budget", "["),
        ]
        for body, title, token in cases:
            self.check("int main(){"+body+"}", title, token)

    def test_copy(self):
        self.check("int f(std::vector<int> a,int n){return f(a,n-1);}", "A copy on every level?", "vector")
        self.check("int f(const std::vector<int>& a,int n){return f(a,n-1);}", "A copy on every level?", "vector", 0)

    def test_near_miss(self):
        for body in [
            "int a,b; long long z=1LL*a*b;", "long long a,b; long long z=a*b;",
            "auto x=1ULL<<32;", "int a; {long long a=1; auto z=a*a;}",
            "int x=0; if (x>=0) return 0;", "int a[20];",
            "auto it=v.begin(); w.push_back(3); return *it;",
            "for (size_t i = v.size(); i > 0; --i) ++v[i - 1];",
            "std::accumulate(v.begin(),v.end(),0LL);",
            "int a=1; int b=1; auto z=static_cast<long long>(a)*b;",
            "auto it=v.begin(); v.push_back(3); return 0;",
        ]:
            self.assertEqual(analyze("int main(){"+body+"}"), [], body)

    def test_utf16(self):
        code = '#include <vector>\r\nint main(){\n\t/* 🪷 */ auto x = "😃"; auto i = v.size() - 1; }'
        self.check(code, "The empty case", "size")
        self.assertEqual(analyze(code)[0]["line"], 3)

    def test_bounds(self):
        self.assertEqual(len(analyze("int main(){"+"v.size()-1;"*80+"}")), 40)
        for code in [None, "\ud800", "x"*65000, ";"*21_000, "("*130+")"*130]:
            self.assertEqual(analyze(code), [])
        rng = random.Random(852)
        for _ in range(500):
            body = " ".join(rng.choices("1 0 int * return f (n) [] {} % = >= ++ / push_back size auto".split(), k=30))
            analyze("int f(int n){"+body+"}")

    def test_graph(self):
        # Exhaustive comparison against transitive closure of all 3-node graphs.
        for mask in range(512):
            edges = {v: {u for u in range(3) if mask & (1 << (v*3+u))} for v in range(3)}
            reach = {v: set(out) for v, out in edges.items()}
            for k in range(3):
                for v in range(3):
                    if k in reach[v]:
                        reach[v].update(reach[k])
            expected = {frozenset(u for u in reach[v] if v in reach[u]) for v in reach if v in reach[v]}
            self.assertEqual(set(map(frozenset, _components(edges))), expected)


if __name__ == "__main__":
    unittest.main(verbosity=2)
