"""Loopback MCP 2025-11-25. Stateless HTTP transport, one volatile workspace.

Only the native host owns the workspace. Browser grants never authorize MCP.
"""
import hashlib
import json
import os
import re
import secrets
import tempfile
import threading
import time
import uuid
from collections import deque

from .judge import CATALOG, MAX_SOURCE, now
from .pairing import Pairing

VERSION = "2025-11-25"
HOST = "127.0.0.1:8765"
WEB = "http://" + HOST
PROBLEM = re.compile(r"(https://open\.kattis\.com/problems/|http://127\.0\.0\.1:8765/practice/)"
                     r"([a-z0-9][a-z0-9-]{0,79})")
MAX_BODY = MAX_SOURCE * 6 + 8192  # JSON can escape a byte as \u00XX.
MAX_SNAPSHOTS = 32

BASE = {"type": "integer", "minimum": 0, "description": "Generation last observed by this client."}
URL = {"type": "string", "description": "Canonical Open Kattis or local practice URL."}
CODE = {"type": "string", "maxLength": MAX_SOURCE, "description": "Explicitly shared C++ source, up to 64000 UTF-8 bytes."}


def tool(name, description, fields, read_only=False):
    return {"name": name, "description": description,
            "annotations": {"readOnlyHint": read_only, "openWorldHint": False},
            "inputSchema": {"type": "object", "properties": fields,
                            "required": [field for field in fields if field not in ("since", "refresh")],
                            "additionalProperties": False}}


TOOLS = [
    tool("get_state", "Read current selection and shared source. If since matches, omit revision.",
         {"since": BASE}, True),
    tool("select_problem", "Select a practice URL. Restore its shared checkpoint if present.",
         {"base": BASE, "url": URL, "refresh": {"type": "boolean",
            "description": "Explicitly reselect this public problem to reload its statement."}}),
    tool("push_revision", "Replace the active URL's in-memory checkpoint after explicit consent.",
         {"base": BASE, "url": URL, "code": CODE}),
    tool("pause", "Deselect the active problem. Keep shared checkpoints in RAM.", {"base": BASE}),
    tool("forget", "Clear the selection and all shared checkpoints, including paused problems.",
         {"base": BASE}),
    tool("analyze_code", "Return local C++ study notes for this source. No saving, execution or model call.",
         {"code": CODE}, True),
]
SCHEMAS = {tool["name"]: tool["inputSchema"] for tool in TOOLS}


class Rejected(Exception):
    """Safe to show to clients. Never include source or tokens."""


def problem_for(url):
    match = PROBLEM.fullmatch(url)
    if not match:
        raise Rejected("Use a canonical practice URL without query parameters or a fragment.")
    prefix, slug = match.groups()
    local = prefix.startswith(WEB + "/")
    if local and slug not in CATALOG:
        raise Rejected("That problem is not in the local catalog.")
    return {"url": url, "source": "original" if local else "kattis", "slug": slug,
            "version": CATALOG[slug]["version"] if local else None}


def validate(name, args):
    schema = SCHEMAS[name]
    fields = schema["properties"]
    if args.keys() - fields.keys() or not set(schema["required"]).issubset(args):
        raise Rejected("Check the required tool arguments in tools/list.")
    for key, value in args.items():
        if fields[key]["type"] == "boolean":
            if type(value) is not bool:
                raise Rejected("Expected a boolean argument.")
        elif fields[key]["type"] == "integer":
            if type(value) is not int or value < 0:
                raise Rejected("Use the generation returned by get_state.")
        elif not isinstance(value, str):
            raise Rejected("Expected a string argument.")
    if "code" in args:
        try:
            if len(args["code"].encode("utf-8")) > MAX_SOURCE:
                raise Rejected("Source exceeds 64000 UTF-8 bytes.")
        except UnicodeError:
            raise Rejected("Use valid UTF-8 source.") from None


def rpc_error(code, message, request_id=None):
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}


class Bridge:
    def __init__(self, data):
        self._lock = threading.RLock()
        self.protected = False
        self._recovery = secrets.token_urlsafe(32)
        self._prepared = None
        with tempfile.NamedTemporaryFile("w", dir=data, delete=False) as temp:
            temp.write(self._recovery+"\n")
        os.replace(temp.name, data / "recovery.token")
        self.pairing = Pairing(data)
        self.protected = bool(self.pairing.origin)
        self._calls = deque()
        self._generation = secrets.randbits(48)  # Keep JS-safe, avoid reusing a previous boot's base.
        self._active = None
        self._selected_at = None
        self._selection = None
        self._reading = None
        self._snapshots = {}
        self._token = secrets.token_urlsafe(32)
        # Atomic replacement avoids inheriting weak permissions or following a destination symlink.
        with tempfile.NamedTemporaryFile("w", dir=data, delete=False) as temp:
            temp.write(self._token + "\n")
        try:
            os.replace(temp.name, data / "bridge.token")
        finally:
            if os.path.exists(temp.name):
                os.unlink(temp.name)

    def valid_bearer(self, handler):
        auth = handler.headers.get_all("Authorization", [])
        return ("Origin" not in handler.headers and len(auth) == 1 and auth[0].isascii()
                and secrets.compare_digest(auth[0], "Bearer " + self._token))

    @staticmethod
    def browser_token(handler):
        auth = handler.headers.get_all("Authorization", [])
        return auth[0][7:] if len(auth) == 1 and auth[0].startswith("Bearer ") else ""

    def pair(self, handler, body):
        origin = handler.headers.get("Origin")
        action = body.get("action")
        if self.valid_bearer(handler):
            return self.pairing.host(action, body.get("issuer"), body.get("desktop"))
        if self.pairing.origin and origin == self.pairing.origin:
            return self.pairing.browser(origin, body, self.browser_token(handler))
        return 403, {"error": "Use Kattnip in a local VS Code window."}

    def recovery(self, handler):
        value = handler.headers.get("Kattnip-Recovery", "")
        return self.valid_bearer(handler) and value.isascii() and secrets.compare_digest(value,self._recovery)

    def enrolled(self, handler):
        return not self.protected or self.pairing.permits(handler.headers.get("Kattnip-Window",""))

    def handoff(self, handler, body):
        # Stage the public statement without mutating the selected problem.
        # Compare the exact browser request and owner again at the commit boundary.
        from . import reader016
        ident,slug,base=body.get("id"),body.get("slug"),body.get("base")
        pair=self.pairing
        # Keep the object itself, not only client-supplied IDs. A reconnect
        # or a replaced request must not inherit a prepared statement.
        with pair.lock:
            expected=pair.pending
        def current():
            with pair.lock,self._lock:
                pair._expire(pair.clock())
                if (pair is not self.pairing or not self.enrolled(handler) or not expected
                    or pair.pending is not expected or expected["id"]!=ident or expected["slug"]!=slug
                    or type(base) is not int or self._generation!=base):
                    raise RuntimeError("Reader request changed. Open the problem again.")
        current()
        if body.get("stage")=="read":
            snap=reader016.SOURCE.load(slug,base+1,current)
            with pair.lock,self._lock:
                current()
                self._prepared=(expected,base,snap)
                return snap
        with pair.lock,self._lock:
            current()
            if (body.get("stage")!="commit" or not self._prepared
                    or self._prepared[0] is not expected or self._prepared[1]!=base):
                raise RuntimeError("Read the public problem before opening.")
            snap=self._prepared[2]
            if body.get("hash")!=snap["hash"]:raise RuntimeError("Statement changed.")
            result=self._run("select_problem",dict(base=base,url="https://open.kattis.com/problems/"+slug,refresh=True))
            self._prepared=None
            self._reading=snap
            return result

    def inventory(self):
        """URLs only for the private update preflight, including paused work."""
        with self._lock:
            return sorted(set(self._snapshots) | ({self._active['url']} if self._active else set()))

    def _run(self, name, args):
        validate(name, args)
        if name == "analyze_code":
            from .insight import analyze
            return {"notes": analyze(args["code"])}
        with self._lock:
            if name != "get_state" and args["base"] != self._generation:
                raise Rejected("Conflict. The active problem or code changed. Refresh before sharing.")
            if name == "select_problem":
                selected = problem_for(args["url"])
                if selected != self._active or (selected["source"] == "kattis" and args.get("refresh")):
                    self._active = selected
                    self._selected_at = now()
                    self._generation += 1
                    self._selection = self._generation
                    self._reading = None
            elif name == "push_revision":
                url = args["url"]
                if not self._active or url != self._active["url"]:
                    raise Rejected("That problem is no longer active. Check the selected problem.")
                if url not in self._snapshots and len(self._snapshots) >= MAX_SNAPSHOTS:
                    raise Rejected("32 shared problems in memory. Save your work and forget before adding another.")
                code = args["code"]
                for raw in re.split(r"\r\n?|\n", code):
                    line = raw.removeprefix("\ufeff")
                    if not line.strip():
                        continue
                    if not line.lstrip().startswith("//"):
                        break
                    if re.match(r"\s*//\s*Kattis ID:", line, re.I) and (
                        self._active["source"] != "kattis" or
                        not re.fullmatch(r"// Kattis ID: " + re.escape(self._active["slug"]) + r"\s*", line)
                    ):
                        raise Rejected("Conflicting Kattis ID. The prior shared checkpoint is unchanged.")
                self._snapshots[url] = {"id": str(uuid.uuid4()), "code": code, "at": now(),
                                        "sha256": hashlib.sha256(code.encode("utf-8")).hexdigest()}
                self._generation += 1
            elif name in ("pause", "forget"):
                if name == "forget":
                    self._snapshots.clear()
                self._active = None
                self._selected_at = None
                self._selection = self._reading = None
                self._generation += 1
            # Only generation orders writes. UTC times are for display and cross-client comparison.
            state = {"generation": self._generation, "problem": self._active,
                     "selectedAt": self._selected_at, "selection": self._selection}
            if args.get("since") != self._generation:
                state["revision"] = self._active and self._snapshots.get(self._active["url"])
            return state

    def reading(self, problem, selection, *, publish=None, revision=None):
        """One in-memory reader for the active selection. No lock held across I/O."""
        with self._lock:
            if type(selection) is not int or self._selection != selection or self._active != problem:
                raise RuntimeError("The practice problem changed. Select it again.")
            if revision is not None and revision != self._snapshots.get(problem["url"]):
                raise RuntimeError("The shared revision changed. Sync and run again.")
            if publish is not None and self._reading is None:
                self._reading = publish
            return self._reading

    def _rpc(self, msg):
        if (not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0"
                or not isinstance(msg.get("method"), str)):
            return 400, rpc_error(-32600, "Invalid request.")
        method, key, params = msg["method"], msg.get("id"), msg.get("params", {})
        if "id" not in msg:
            if method.startswith("notifications/") and isinstance(params, dict):
                return 202, None
            # In particular a tool call without an ID must never modify the workspace.
            return 400, rpc_error(-32600, "Missing request ID.")
        if type(key) not in (int, str):
            return 400, rpc_error(-32600, "Invalid request ID.")
        if not isinstance(params, dict):
            return 200, rpc_error(-32602, "Invalid parameters.", key)
        if method == "initialize":
            result = {"protocolVersion": VERSION, "capabilities": {"tools": {"listChanged": False}},
                      "serverInfo": {"name": "kattis-practice", "version": "0.23.0"}}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": TOOLS}
        elif method == "tools/call":
            name, args = params.get("name"), params.get("arguments", {})
            if (not isinstance(name, str) or name not in SCHEMAS or not isinstance(args, dict)):
                return 200, rpc_error(-32602, "Unknown tool or invalid arguments.", key)
            try:
                payload = self._run(name, args)
                result = {"structuredContent": payload, "isError": False,
                          "content": [{"type": "text", "text": json.dumps(payload, separators=(",", ":"))}]}
            except Rejected as error:
                result = {"isError": True, "content": [{"type": "text", "text": str(error)}]}
            except Exception:
                return 200, rpc_error(-32603, "The local tool could not complete.", key)
        else:
            return 200, rpc_error(-32601, "Method not found.", key)
        return 200, {"jsonrpc": "2.0", "id": key, "result": result}

    def handle(self, handler):
        """Handle /mcp before the application's normal JSON body reader."""
        headers = handler.headers
        origin = headers.get("Origin")

        def send(status, data=None):
            payload = b"" if data is None else json.dumps(data, separators=(",", ":")).encode("utf-8")
            handler.send_response(status)
            handler.send_header("Cache-Control", "no-store")
            handler.send_header("X-Content-Type-Options", "nosniff")
            handler.send_header("Content-Length", str(len(payload)))
            if payload:
                handler.send_header("Content-Type", "application/json")
            if status == 401:
                handler.send_header("WWW-Authenticate", 'Bearer realm="Kattis practice"')
            if status == 405:
                handler.send_header("Allow", "POST, OPTIONS")
            handler.end_headers()
            if payload:
                handler.wfile.write(payload)

        if headers.get_all("Host") != [HOST] or "Origin" in headers:
            return send(403, {"error": "Native host required."})
        if handler.command != "POST":
            return send(405)
        if not self.valid_bearer(handler):
            return send(401, {"error": "Use the installed VS Code host."})
        if headers.get("MCP-Protocol-Version", VERSION) != VERSION:
            return send(400, {"error": "Use MCP " + VERSION})
        if headers.get_content_type() != "application/json":
            return send(415, {"error": "Send JSON."})
        accept = {item.split(";")[0].strip().lower() for item in headers.get("Accept", "").split(",")}
        if not {"application/json", "text/event-stream"}.issubset(accept):
            return send(406, {"error": "Accept application/json and text/event-stream."})
        with self._lock:
            now = time.monotonic()
            while self._calls and self._calls[0] <= now - 1:
                self._calls.popleft()
            limited = len(self._calls) >= 100
            if not limited:
                self._calls.append(now)
        if limited:
            return send(429, {"error": "Too many requests. Wait one second."})
        try:
            if len(headers.get_all("Content-Length", [])) != 1 or "Transfer-Encoding" in headers:
                return send(400, {"error": "Supply one Content-Length."})
            length = int(headers["Content-Length"])
            if not 0 < length <= MAX_BODY:
                return send(413, {"error": "Invalid request size."})
            msg = json.loads(handler.rfile.read(length).decode("utf-8"))
        except (ValueError, RecursionError):
            return send(400, rpc_error(-32700, "Invalid JSON."))
        with self.pairing.lock:
            recovery=self.recovery(handler)
            method=msg.get("method") if isinstance(msg,dict) else None
            params=msg.get("params") if isinstance(msg,dict) else None
            params=params if isinstance(params,dict) else {}
            args=params.get("arguments")
            args=args if isinstance(args,dict) else {}
            if self.protected and not recovery:
                if not self.enrolled(handler):return send(403, {"error":"Pair the browser first."})
                if params.get("name")=="select_problem" and args.get("url") in [WEB+"/practice/"+s for s in CATALOG]:
                    return send(403,{"error":"Open a public problem or recover the saved file."})
            if recovery and (method!="tools/call" or params.get("name") not in {"get_state","select_problem","pause","push_revision"}):
                return send(403,{"error":"Recovery operations only."})
            response=self._rpc(msg)
        return send(*response)
