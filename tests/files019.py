"""F03, F05, F06. Disposable hub, real isolated C++, no public network."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from sync006 import running, HELLO
from reader016 import fixture
from personal005 import revision
from engine import reader016 as reader, judge
from engine.personal import Personal


def emit(output):
    return revision('#include <iostream>\nint main(){std::cout<<"'+output+'";}')


def main():
    scored = ['Output only the number.', 'Output the short variation of the long name.', 'Print a string.', 'Write the result.', 'Print n.', 'Output a single integer k.']
    ambiguous = ['Print three values. The order of the values does not matter.', 'Output a permutation of the input values.', 'Print one of the valid outputs.', 'Print two numbers, in whichever order you like.', 'Print the values in any order.', 'Print one of several acceptable sequences.', 'Output the numbers according to a mystery scoring rule.', 'Print a number. A checker will rank answers by proximity.', 'Print any-correct result.', 'Output any two acceptable numbers.', 'Write the values using order-insensitive comparison.', 'Print a number. Use an unknown rule.', 'Write in arbitrary order.', 'Use mystery scoring.']
    for text in scored+ambiguous:
        statement = fixture("faktor").replace("Write the result.",text.replace(". ",".</p><p>"))
        page = reader.parse(statement,"faktor",1,None)
        assert bool(page["suite"]) == (text in scored), text
        print("PASS F05", "tokens" if page["suite"] else "unscored", text)
    judge.probe()
    with TemporaryDirectory() as tmp, running(Path(tmp)) as hub:
        def select(url):
            state = hub.tool(hub.editor, "get_state")
            return hub.tool(hub.editor, "select_problem", base=state["generation"], url=url, refresh=True)
        def post(route, **fields):
            return hub.post(hub.editor, "/api/"+route, fields)
        problem = select(HELLO)["problem"]
        cases = [{"input": "", "expected": "Hello World!"}]
        suite = Personal().save("hello", cases, None)["suite"]
        for text, outcome in (("Hello World", "wrong_answer"), ("Hello World!", "passed")):
            response = post("evaluate", problem=problem, revision=emit(text), privateCases=cases, suite=suite)
            assert response["checks"][0]["outcome"] == outcome
            assert post("practice-cases", problem=problem)["suite"] is None
            assert hub.tool(hub.editor, "get_state")["revision"] is None
            print("PASS F03 F06 private greeting", outcome, "no shared draft or hub case")
        for description in ["Print the values in any permutation.", "Print the values in any order.",
                            "Use the mysterious validator.", "Output only the number."]:
            source = fixture("faktor").replace("Write the result.", description)
            def synthetic(slug, selection, guard):
                return reader.parse(source, slug, selection, None)
            with patch.object(reader.SOURCE, "load", synthetic):
                state = select(HELLO[:-5]+"faktor")
                req = {"problem":state["problem"], "selection":state["selection"]}
                page = post("practice-reader", **req)
                if description.startswith("Output only"):
                    assert page["suite"] and not page["reason"]
                    print("PASS F05 explicit scalar output is checkable")
                    continue
                assert page["suite"] is None and page["reason"] == reader.UNSUPPORTED
                # Use three real observations, including a permutation,
                # a duplicate and a missing value. None is a judge verdict.
                source = source.replace("<pre>\n7\n", "<pre>\n1 2\n").replace("<pre>\n3\n","<pre>\n1 2\n").replace("<pre>\n5\n","<pre>\n1 2\n")
                state = select(HELLO[:-5]+"faktor")
                req = {"problem":state["problem"], "selection":state["selection"]}
                page = post("practice-reader", **req)
                rev = revision('#include <iostream>\nint main(){int n;std::cin>>n;std::cout<<(n==3?"2 1":n==1?"1 1":"1");}')
                result = post("draft-samples", **req, revision=rev, hash=page["hash"], suite=None)
                assert [c["expected"] for c in result["checks"]] == ["1 2\n"]*3
                assert [c["observed"] for c in result["checks"]] == ["2 1","1 1","1"]
                assert all(c["outcome"]=="observed" for c in result["checks"])
                print("PASS F05 unscored example, alternate, duplicate, missing", description)


if __name__ == "__main__":
    main()
