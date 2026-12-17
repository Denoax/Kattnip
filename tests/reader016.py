"""Offline by default. --live additionally reads five public, chosen problems."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import json
import os
import subprocess
import sys
from contextlib import nullcontext

from sync006 import running, HELLO, BROWSER
from engine import reader016 as reader, judge

BASE = Path(__file__).resolve().parents[1]


def fixture(slug):
    title = {"faktor": "Faktor", "hello": "Hello World!", "empty": "Output only"}[slug]
    intro = "There is no input for this problem." if slug == "empty" else "Read two numbers."
    pairs = {"empty": [(None, "hello!\n")], "hello": [],
             "faktor": [("  3\t4   \n\n", "7\n"), ("1 2\n", "3\n"), ("5 0\n", "5\n")]}[slug]
    tables = []
    for i, pair in enumerate(pairs, 1):
        headings, cells = "", ""
        for role, value in zip(["Input", "Output"], pair):
            if value is not None:
                headings += f"<th>Sample {role} {i}</th>"
                cells += f"<td><pre>\n{value}</pre></td>"
        tables.append(f'<table class="sample"><tr>{headings}</tr><tr>{cells}</tr></table>')
    return f'''<html lang="en"><meta name=robots content="noindex">
<h1 class=book-page-heading>{title}</h1><div class=problembody>
<p>Text<br>new line</p><h2>Input</h2><p>{intro} <span class=tex2jax_process>$n \\leq 10^3$</span></p>
<h2>Output</h2><p>Write the result.</p>{"".join(tables)}</div>
<form><textarea>never in output</textarea></form>
<div class=metadata-grid>
<div><span class=info_label>Source &amp; License</span><span>Fixture</span></div>
<div><a href="/problems/{slug}/statistics">Statistics</a></div>
</div></html>'''


def synthetic(slug, selection, guard):
    guard()
    return reader.parse(fixture(slug), slug, selection, None)


def check_parser():
    f = fixture("faktor")
    def parse(s):
        return reader.parse(s, "faktor", 1, None)
    data = parse(f)
    assert "never in output" not in str(data)
    assert "Text\nnew line" == data["blocks"][0]["text"] and "n ≤ 10³" in data["blocks"][2]["text"]
    numeric = parse(f.replace(r"$n \leq 10^3$", r"$-1\, 000 \leq R_2 \leq 1\,000$")
                    .replace("Text<br>", r"1\, 000<br>").replace("  3\t4   ", r"  1\, 000   "))
    assert numeric["blocks"][2]["text"].endswith("-1000 ≤ R_2 ≤ 1000")
    assert numeric["blocks"][0]["text"].startswith(r"1\, 000")
    assert numeric["samples"][0]["input"] == "  1\\, 000   \n\n"
    assert reader.math_text(r"$12\,345\, 006$") == "12345006"
    assert reader.math_text(r"$x\, y + 1\,\pi$") == r"x\, y + 1\,π"
    print("PASS numeric TeX grouping in math only, signs, indices, plain prose and sample bytes", flush=True)
    lists = ('<ul><li>\n<p>First</p><p>Continued</p></li><li>Second</li></ul>'
             '<ol start="5"><li><p>Five</p></li><li>Six</li></ol>')
    items = parse(f.replace("<h2>Input", lists + "<h2>Input"))["blocks"]
    assert [b["text"] for b in items[1:6]] == ["• First", "Continued", "• Second", "5. Five", "6. Six"]
    print("PASS list markers remain attached to paragraph and inline content, including numbered lists", flush=True)
    for text in ("Interactive", "Custom checker", "Absolute error", "any valid solution"):
        blocked = parse(f.replace("Write the result.", text))
        assert blocked["suite"] is None and blocked["reason"] == reader.UNSUPPORTED
    failures = [
        ("lang=\"en\"", "lang=\"sv\""), ("noindex", "none"), ("faktor/statistics", "other/statistics"),
        ("Sample Output 2", "Sample Output 1"), ("Sample Input 2", "Sample Input 9"),
        ("<pre>", "<pre hidden>"), ("<h2>Input</h2>", ""), ("<h2>Output</h2>", ""), ("</div>", ""),
        ("<p>Text", "<p><form></form>Text"), ("<p>Text", "<p><script>x</script>Text"),
        ("<p>Text", "<p><img src='https://other.invalid/x.png'>Text"),
        ("<p>Text", "<p><img src='/problems/other/file/statement/x.png'>Text"),
        ("<p>Text", "<p><img src='/problems/faktor/file/statement/../x.png'>Text"),
        ("<p>Text", "<p>Text\u202e"), ("<p>Text", "<p>" + "x" * 64001),
        ("<p>Text", "<p>Text</p><div class=problembody>"),
        ("<meta", "<link rel=canonical href='https://open.kattis.com/contests/x'><meta"),
    ]
    for before, after in failures:
        try:
            parse(f.replace(before, after, 1))
        except reader.Unavailable:
            continue
        raise AssertionError(before)
    print("PASS metadata, math, breaks, outside form excluded, custom checker/tolerance withheld,",
          len(failures), "malformed pages refused", flush=True)
    with patch.object(reader.Public, "get", return_value=b"policy changed") as get:
        try:
            reader.Public().load("hello", 1, lambda: None)
        except reader.Unavailable:
            assert get.call_count == 1
        else:
            raise AssertionError("Rules pin was bypassed")
    print("PASS changed robots blocks network before any statement retrieval", flush=True)


def main(live):
    check_parser()
    judge.probe()
    with (nullcontext() if live else patch.object(reader.SOURCE, "load", synthetic)), TemporaryDirectory() as tmp:
        with running(Path(tmp)) as hub:
            p = hub.tool(hub.editor, "get_state")
            s = hub.tool(hub.editor, "select_problem", base=p["generation"], url=HELLO)
            args = {"problem": s["problem"], "selection": s["selection"]}
            for auth in ({}, hub.panel, BROWSER):
                for path in ("/api/practice-reader", "/api/practice-samples"):
                    hub.post(auth, path, args, 403)
            print("PASS authenticated desktop selection, refused unpaired, web and panel direct requests", flush=True)
            subprocess.run([os.environ.get("NODE", "node"), str(BASE/"tests"/"reader016.cjs")],
                           input=json.dumps({"port": hub.address[1], "window":hub.editor["Kattnip-Window"], "token": hub.editor["Authorization"][7:],
                                             "live": live}), text=True, timeout=150, check=True)
            if live:
                return
            state = hub.tool(hub.editor, "get_state")
            next_state = hub.tool(hub.editor, "select_problem", base=state["generation"], url=HELLO[:-5]+"faktor")
            body = {"problem": next_state["problem"], "selection": next_state["selection"]}
            current = hub.post(hub.editor, "/api/practice-reader", body)
            with patch.object(judge, "run_box", side_effect=judge.JudgeUnavailable("Isolated judge unavailable.")):
                result = hub.post(hub.editor, "/api/practice-samples",
                                  dict(body, revision=next_state["revision"], suite=current["suite"], hash=current["hash"]), 503)
                assert result == {"error":"No score. The isolated runner is unavailable or busy. Check the local service and retry."}
            print("PASS unavailable runner fault injection surfaced as 503. No sample score.")


if __name__ == "__main__":
    main("--live" in sys.argv)
