[Kattnip](../README.md) / Local code questions

# A question at a specific token

[The analyzer](insight.py) looks for patterns that merit a second look. It does not execute the draft, invoke a model or decide correctness. Even a correct program can trigger a useful question.

```cpp
long long square(int x) {
    return x * x;
}
```

On a platform with 32-bit `int`, squaring 46,341 produces 2,147,488,281 mathematically. That exceeds the signed maximum. The multiplication happens before conversion to the return type. Widening one operand first, as in `1LL * x * x`, changes the type of the operation.

## Where the mark goes

The lexer skips comments and consumes strings, characters and raw literals. The analyzer tracks simple declarations and builds a call graph using names and argument counts. A cyclic component can prompt a question about recursion. A cycle alone says nothing about how often the program takes that path.

Positions use one-based UTF-16 columns with an exclusive end. Each token gets at most one question, with cyclic calls taking priority. The pass returns up to 40 results. Two graph traversals take $O(V+E)$ time and space for the recognized functions and distinct edges. Lexing, declaration tracking and message generation are separate work.

## When to check by hand

Directives, malformed input and size limits can end the pass early. Templates, aliasing, virtual calls, callbacks and overloaded names can defeat simple name tracking. The pass cannot resolve arbitrary C++ types or prove that every execution reaches a statement. An empty result leaves those questions open.

Run `python3 -IB tests/insight005.py` from the repository root. [The tests](../tests/insight005.py) exercise source offsets, token handling and cyclic components, including all 512 directed graphs on three labelled vertices with self-loops allowed.
