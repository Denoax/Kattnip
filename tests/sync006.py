"""Loopback integration checks. Client headers exercise HTTP policy, not native UI."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta
from hashlib import sha256
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from statistics import median
import sys
from tempfile import TemporaryDirectory
from threading import Barrier, Thread
import time
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.bridge import Bridge, HOST, VERSION, WEB
from engine.personal import Personal
from serve import App

HELLO, SECOND = ("https://open.kattis.com/problems/" + slug for slug in ("hello", "twostones"))
CASES = "/api/practice-cases"
BROWSER = {"Origin": WEB, "X-Kattis-Web": "1", "Sec-Fetch-Site": "same-origin"}


@contextmanager
def running(data):
    with ThreadingHTTPServer(("127.0.0.1", 0), App) as server:
        (data / "brave.id").write_text("a"*32)
        (data / "brave.id").chmod(0o600)
        server.bridge = Bridge(data)
        server.personal = Personal()
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            hub = Hub(server.server_address, (data / "bridge.token").read_text().strip())
            hub.start()
            yield hub
        finally:
            server.shutdown()
            thread.join()


class Hub:
    def __init__(self, address, token):
        self.address = address
        self.editor = {"Authorization": "Bearer " + token}
        origin = "chrome-extension://" + "a" * 32
        ready = self.post({"Origin":origin},"/pair",{"action":"ready","protocol":18,"nonce":str(uuid4())})
        assert ready["state"]=="ready"
        invitation = self.post(self.editor,"/pair",{"action":"issue","issuer":"y"*43})
        session = self.post({"Origin":origin},"/pair",{"action":"redeem","code":invitation["code"],"ready":ready["ready"]})
        self.editor["Kattnip-Window"]=self.post(self.editor,"/pair",dict(action="state",issuer="y"*43))["ownerKey"]
        self.panel = {"Authorization":"Bearer " + session["session"], "Origin":origin}

    def post(self, auth, path, payload, status=200):
        headers = {"Content-Type": "application/json", "MCP-Protocol-Version": VERSION,
                   "Accept": "application/json, text/event-stream", "Host": HOST, **auth}
        conn = HTTPConnection(*self.address, timeout=5)
        try:
            conn.request("POST", path, json.dumps(payload).encode(), headers)
            response = conn.getresponse()
            raw = response.read()
            assert response.status == status, (path, response.status, status)
            assert response.getheader("Cache-Control") == "no-store"
            return json.loads(raw) if raw else None
        finally:
            conn.close()

    def start(self):
        self.versions = []
        for auth in (self.panel,BROWSER):
            self.post(auth,"/mcp",{"jsonrpc":"2.0","method":"initialize","id":1},403)
            self.post(auth,"/mcp",{"jsonrpc":"2.0","method":"notifications/initialized"},403)
        # Only the trusted Code host can start a desktop MCP connection.
        init = self.post(self.editor, "/mcp", {"jsonrpc": "2.0", "method": "initialize", "id": 1, "params": {
            "protocolVersion": VERSION, "clientInfo": {"name": "probe", "version": "1"}, "capabilities": {}}})["result"]
        assert init["protocolVersion"] == VERSION
        self.versions.append(init["serverInfo"]["version"])
        self.post(self.editor, "/mcp", {"jsonrpc": "2.0", "method": "notifications/initialized"}, 202)

    def tool(self, auth, name, reject=None, **args):
        result = self.post(auth, "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                           "params": {"name": name, "arguments": args}})["result"]
        if reject:
            assert result["isError"] and reject in result["content"][0]["text"]
            return
        assert not result["isError"]
        return result["structuredContent"]


def stamp(value):
    assert value and datetime.fromisoformat(value).utcoffset() == timedelta(), "Missing UTC server timestamp"


def controls(h):
    call = h.tool
    base = call(h.editor, "get_state")["generation"]
    state = call(h.editor, "select_problem", base=base, url=HELLO)
    for auth in (h.panel,BROWSER):
        for name,args in (("get_state",{}),("push_revision",dict(base=state["generation"],url=HELLO,code="unexpected")),
                          ("pause",dict(base=state["generation"])),("forget",dict(base=state["generation"]))):
            h.post(auth,"/mcp",{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":name,"arguments":args}},403)
    assert call(h.editor,"get_state")==state
    stamp(state.get("selectedAt"))
    base = state["generation"]
    assert state == call(h.editor, "select_problem", base=base, url=HELLO)
    assert "revision" not in call(h.editor, "get_state", since=base)
    call(h.editor, "push_revision", "no longer active", base=base, url=SECOND, code="wrong")
    assert call(h.editor, "get_state") == state
    gate = Barrier(2, timeout=5)

    def writer(code):
        gate.wait()
        return h.post(h.editor, "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                      "params": {"name": "push_revision", "arguments": {"base": base,
                                 "url": HELLO, "code":code}}})["result"]
    with ThreadPoolExecutor(2) as pool:
        outcomes = list(pool.map(writer, ("int left;", "int right;")))
    assert sum(r["isError"] for r in outcomes) == 1
    assert "Conflict" in next(r for r in outcomes if r["isError"])["content"][0]["text"]
    won = next(r["structuredContent"] for r in outcomes if not r["isError"])
    assert won == call(h.editor, "get_state") and won["generation"] == base + 1
    stamp(won["revision"].get("at"))
    assert won["selectedAt"] == state["selectedAt"]
    for conflicting in ("\n// Kattis ID: different", "// Kattis ID: hello\r\n// Kattis ID: different",
                        "\ufeff// Draft\n// Kattis ID: different"):
        call(h.editor,"push_revision","Conflicting Kattis ID",base=won["generation"],url=HELLO,
             code=conflicting+"\nint main(){}")
        assert call(h.editor, "get_state") == won
    old = won["generation"]
    switched = call(h.editor, "select_problem", base=old, url=SECOND)
    assert switched["revision"] is None
    call(h.editor, "select_problem", "Conflict", base=old, url=HELLO)
    call(h.editor, "pause", "Conflict", base=old)
    call(h.editor, "forget", "Conflict", base=old)
    call(h.editor, "push_revision", "Conflict", base=old, url=HELLO, code="delayed")
    assert call(h.editor, "get_state") == switched
    back = call(h.editor, "select_problem", base=switched["generation"], url=HELLO)
    call(h.editor, "push_revision", "Conflict", base=old, url=HELLO, code="ABA delayed")
    assert back["revision"] == won["revision"]
    paused = call(h.editor, "pause", base=back["generation"])
    assert paused["problem"] is paused["selectedAt"] is paused["revision"] is None
    call(h.editor, "push_revision", "Conflict", base=back["generation"], url=HELLO, code="paused")
    call(h.editor, "push_revision", "no longer active", base=paused["generation"], url=HELLO, code="paused")
    restored = call(h.editor, "select_problem", base=paused["generation"], url=HELLO)
    assert restored["revision"] == won["revision"]
    forgotten = call(h.editor, "forget", base=restored["generation"])
    assert call(h.editor, "select_problem", base=forgotten["generation"], url=HELLO)["revision"] is None
    h.post({"Origin": h.panel["Origin"]}, "/mcp", {}, 403)
    h.post({}, "/mcp", {}, 401)
    print("PASS wrong URL, same URL, unchanged poll, concurrent writers 1/2, delayed switch and return, pause, restore, forget, unpaired 401")
    assert h.versions == ["0.23.0"]
    print("PASS initialize returned 0.23.0 and", VERSION, "for desktop, browser MCP rejected")

    p = {"problem": state["problem"]}
    cases = [{"input": "", "expected": "Hello World!"}]
    first = h.post(h.editor, CASES, {**p, "cases": cases, "base": None})
    assert first == h.post(h.editor, CASES, p)
    assert h.post(h.editor, CASES, {"problem": switched["problem"]})["cases"] == []
    changed = {**p, "cases": [{"input": "", "expected": "Changed"}], "base": first["suite"]}
    for auth in (h.panel,BROWSER):
        h.post(auth, CASES, changed, 403)
        h.post(auth, CASES, p, 403)
    assert h.post(h.editor, CASES, p)==first
    second = h.post(h.editor, CASES, changed)
    h.post(h.editor, CASES, changed, 409)
    stale = {**p, "revision": won["revision"], "suite": first["suite"]}
    assert "changed" in h.post(h.editor, "/api/evaluate", stale, 409)["error"]
    assert h.post(h.editor, CASES, p) == second
    h.post(h.editor, CASES, {**p, "cases": [], "base": second["suite"]})
    assert h.post(h.editor, CASES, p) == {"suite": None, "cases": []}
    h.post(h.editor, CASES, {**p, "cases": cases, "base": None})
    print("PASS personal Hello save and read, isolated slugs, browser read/write 403, stale save/run 409, delete")
    current = call(h.editor, "get_state")
    return call(h.editor, "push_revision", base=current["generation"], url=HELLO, code="int volatileDraft;")


def probes(h, state):
    samples = {"select": [], "push": []}
    saved = {}
    for i in range(20):
        # Pace outside timed intervals to respect the server's per-second budget.
        time.sleep(0.08)
        url = SECOND if i % 2 == 0 else HELLO
        code = f"// π 🍁\r\nint probe = {i};\n"
        start = time.perf_counter_ns()
        selected = h.tool(h.editor, "select_problem", base=state["generation"], url=url)
        assert selected == h.tool(h.editor, "get_state")
        assert h.tool(h.editor,"get_state",since=selected["generation"]) == {k:v for k,v in selected.items() if k!="revision"}
        samples["select"].append((time.perf_counter_ns() - start) / 1e6)
        assert selected["problem"]["url"] == url and selected["generation"] == state["generation"] + 1
        assert selected["revision"] == saved.get(url)
        stamp(selected["selectedAt"])
        start = time.perf_counter_ns()
        state = h.tool(h.editor, "push_revision", base=selected["generation"], url=url, code=code)
        assert state == h.tool(h.editor, "get_state")
        assert h.tool(h.editor,"get_state",since=selected["generation"]) == state
        samples["push"].append((time.perf_counter_ns() - start) / 1e6)
        stamp(state["revision"]["at"])
        assert state["generation"] == selected["generation"] + 1
        assert state["selectedAt"] == selected["selectedAt"]
        assert state["revision"]["sha256"] == sha256(code.encode()).hexdigest() and state["revision"]["code"] == code
        saved[url] = state["revision"]
    for action, values in samples.items():
        print(f"PASS {action} 20/20 write + two sequential reads, median {median(values):.2f} ms, "
              f"max {max(values):.2f} ms, samples", " ".join(f"{v:.2f}" for v in values))


def main():
    print("Loopback HTTP only. Ephemeral ports, canonical Host and synthetic client headers. Excludes UI and polling.")
    with TemporaryDirectory() as folder:
        data = Path(folder)
        with running(data) as first:
            previous = controls(first)
        try:
            first.tool(first.editor, "get_state")
        except ConnectionRefusedError:
            pass
        else:
            raise AssertionError("Expected lost connection after shutdown")
        with running(data) as hub:
            hub.post(first.editor, "/mcp", {}, 401)
            hub.post(first.panel, "/mcp", {}, 403)
            hub.post(first.panel, "/api/panel", {"action":"state"}, 401)
            hub.post(first.editor, CASES, {"problem": previous["problem"]}, 403)
            fresh = hub.tool(hub.editor, "get_state")
            assert fresh["revision"] is fresh["problem"] is fresh["selectedAt"] is None
            hub.tool(hub.editor, "push_revision", "Conflict", base=previous["generation"], url=HELLO, code="old")
            assert hub.post(hub.editor, CASES, {"problem": previous["problem"]})["cases"] == []
            assert sorted(p.name for p in data.iterdir()) == ["brave.id", "bridge.token", "recovery.token"]
            assert (data / "bridge.token").stat().st_mode & 0o777 == 0o600
            print("PASS connection refused after shutdown, token rotation, old credentials refused, re-pair, stale generation blocked, RAM cleared")
            probes(hub, fresh)


if __name__ == "__main__":
    main()
