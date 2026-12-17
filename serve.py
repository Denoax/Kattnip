#!/usr/bin/env python3
"""Loopback app, append-only practice history, and isolated check API."""

import argparse
from engine import coach_local, coach_mcp, insight, reader016
from engine.bridge import Bridge
from engine.practice017 import DraftSamples, PrivatePractice, visible
from engine.personal import Personal
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlsplit

from engine.judge import CASES, CATALOG, JUDGE, MAX_SOURCE, ROOT, JudgeUnavailable, evaluate, probe
from engine.judgment import assess

PORT = 8765
ORIGIN = f"http://127.0.0.1:{PORT}"
IDENTIFIER = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,79}")
KATTIS_URL = re.compile(r"https://open\.kattis\.com/problems/[a-z0-9][a-z0-9-]{0,79}")
MAX_BODY = 16_000_000
ASSETS = {"/" if name=="index.html" else "/"+name: ("Site-023/"+name, kind) for name,kind in [
    ("index.html","text/html"), ("web.js","text/javascript"), ("style.css","text/css"),
    ("walkthrough.mp4","video/mp4"), ("walkthrough.webp","image/webp"), ("credits.txt","text/plain")]}


class RequestError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def check(condition, message, status=400):
    if not condition:
        raise RequestError(message, status)


def is_id(value):
    return isinstance(value, str) and bool(IDENTIFIER.fullmatch(value))


def valid_snapshot(revision):
    check(isinstance(revision, dict) and is_id(revision.get("id")), "Invalid revision ID.")
    code = revision.get("code")
    check(isinstance(code, str), "Missing source.")
    try:
        encoded = code.encode("utf-8")
    except UnicodeError as error:
        raise RequestError("Source must be valid UTF-8.") from error
    check(len(encoded) <= MAX_SOURCE, "Source exceeds 64 KB.")
    check(hashlib.sha256(encoded).hexdigest() == revision.get("sha256"), "Snapshot hash mismatch.")


def validate_problem(problem):
    check(isinstance(problem, dict), "Missing problem metadata.")
    slug = problem.get("slug")
    check(isinstance(slug, str) and SLUG.fullmatch(slug), "Invalid problem ID.")
    if problem.get("source") == "original":
        check(slug in CATALOG, "Unknown original task.")
        check(problem == {"source": "original", "slug": slug, "url": f"{ORIGIN}/practice/{slug}",
                          "version": CATALOG[slug]["version"]}, "Original task version mismatch.")
    else:
        url = f"https://open.kattis.com/problems/{slug}"
        check(problem == {"source": "kattis", "slug": slug, "url": url, "version": None},
              "Invalid Open Kattis problem link.")
        check(KATTIS_URL.fullmatch(url), "Invalid Open Kattis problem link.")


def validate_session(session):
    check(isinstance(session, dict) and session.get("schema") == 1, "Unknown session format.")
    check(is_id(session.get("id")), "Invalid attempt ID.")
    check(session.get("surface") in ("web", "panel"), "Unknown capture surface.")
    validate_problem(session.get("problem"))
    parent = session.get("parent")
    if parent is not None:
        check(isinstance(parent, dict) and is_id(parent.get("sessionId")) and
              is_id(parent.get("revisionId")) and parent["sessionId"] != session["id"], "Invalid branch parent.")
    timeline = session.get("timeline")
    evidence = session.get("evidence")
    check(isinstance(timeline, list) and 1 <= len(timeline) <= 100, "Invalid checkpoint count.")
    check(isinstance(evidence, list) and len(evidence) <= 40, "Invalid evidence count.")
    ids, revisions = set(), {}
    for event in timeline:
        check(isinstance(event, dict) and is_id(event.get("id")) and event["id"] not in ids,
              "Invalid or duplicate timeline ID.")
        ids.add(event["id"])
        if event.get("kind") == "revision":
            valid_snapshot(event)
            revisions[event["id"]] = event
        else:
            check(event.get("kind") == "gap" and isinstance(event.get("reason"), str),
                  "Invalid observation gap.")
    check(bool(revisions), "Save at least one code revision.")
    for result in evidence:
        check(isinstance(result, dict) and is_id(result.get("id")) and result["id"] not in ids,
              "Invalid or duplicate evidence ID.")
        ids.add(result["id"])
        revision_id = result.get("revisionId")
        check(is_id(revision_id) and revision_id in revisions and
              result.get("sha256") == revisions[revision_id]["sha256"], "Evidence hash mismatch.")
        check(session["problem"]["source"] == "original" and result.get("judge") == JUDGE and
              result.get("problemRevision") == session["problem"]["version"], "Invalid evidence provenance.")
        checks = result.get("checks")
        case_set = CASES[session["problem"]["slug"]]
        check(isinstance(checks, list) and len(checks) <= len(case_set), "Invalid evidence checks.")
        for case in checks:
            check(isinstance(case, dict) and isinstance(case.get("id"), str), "Invalid case.")
            expected = case_set.get(case["id"])
            check(expected and all(case.get(key) == val for key, val in expected.items()), "Case mismatch.")


class History:
    def __init__(self, database):
        self.database = database
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")

    def connect(self):
        return sqlite3.connect(self.database, timeout=5)

    def get(self, session_id):
        with self.connect() as db:
            row = db.execute("SELECT payload FROM sessions WHERE id=?", (session_id,)).fetchone()
        if not row:
            raise RequestError("Attempt not found.", 404)
        return json.loads(row[0])

    def list(self):
        with self.connect() as db:
            rows = db.execute("SELECT payload FROM sessions ORDER BY rowid DESC").fetchall()
        summaries = []
        for (payload,) in rows:
            session = json.loads(payload)
            revisions = [entry for entry in session["timeline"] if entry["kind"] == "revision"]
            summaries.append({"id": session["id"], "problem": session["problem"], "surface": session["surface"],
                              "revisions": len(revisions), "lastRevision": revisions[-1]["id"]})
        return summaries

    def save(self, session, selected):
        validate_session(session)
        check(selected is None or any(
            event["kind"] == "revision" and event["id"] == selected for event in session["timeline"]
        ), "Selected checkpoint is missing.")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            parent = session.get("parent")
            if parent:
                row = db.execute("SELECT payload FROM sessions WHERE id=?", (parent["sessionId"],)).fetchone()
                check(bool(row), "Original attempt is missing.")
                original = json.loads(row[0])
                first_revision = next(item for item in session["timeline"] if item["kind"] == "revision")
                check(original["problem"] == session["problem"] and any(
                    item["kind"] == "revision" and item["id"] == parent["revisionId"] and
                    item["sha256"] == first_revision["sha256"] for item in original["timeline"]
                ), "Branch does not match the original revision.")
            row = db.execute("SELECT payload FROM sessions WHERE id=?", (session["id"],)).fetchone()
            merged = dict(session)
            if row:
                existing = json.loads(row[0])
                list_keys = {"timeline", "evidence"}
                if {k: v for k, v in existing.items() if k not in list_keys} != {
                    k: v for k, v in session.items() if k not in list_keys
                }:
                    raise RequestError("Attempt metadata conflicts with saved history.", 409)
                for key in list_keys:
                    old, new = existing[key], session[key]
                    overlap = min(len(old), len(new))
                    if old[:overlap] != new[:overlap]:
                        raise RequestError("This editor has a stale copy. Open the latest saved attempt.", 409)
                    merged[key] = old if len(old) >= len(new) else new
            db.execute("INSERT INTO sessions VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
                       (session["id"], json.dumps(merged, ensure_ascii=False)))
        return {"id": session["id"], "url": f"{ORIGIN}/review/{session['id']}" +
                (f"?revision={selected}" if selected else "")}


class App(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, _format, *_args):
        pass

    def context(self):
        if (self.headers.get_all("Host") != [f"127.0.0.1:{PORT}"] or
                len(self.headers.get_all("Origin", [])) > 1 or
                len(self.headers.get_all("Authorization", [])) > 1):
            raise RequestError("Use the documented loopback URL.", 403)
        origin = self.headers.get("Origin")
        if origin is not None and origin != ORIGIN:
            check(origin and origin == self.server.bridge.pairing.origin,
                  "Use the installed Kattnip extension in Chromium.", 403)
            check(self.command in ("POST", "OPTIONS") and self.path in ("/pair", "/api/panel", "/api/statement"),
                  "Open the local site or VS Code to use this action.", 403)

    def respond(self, status, data, content="application/json"):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8") if content == "application/json" else data
        byte_range = None
        if content == "video/mp4" and status == 200:
            request = re.fullmatch(r"bytes=(\d{1,12})-(\d{0,12})", self.headers.get("Range", ""))
            if request:
                total = len(raw)
                first = int(request[1])
                last = min(int(request[2] or total - 1), total - 1)
                if first <= last:
                    raw, status = raw[first:last+1], 206
                    byte_range = f"bytes {first}-{last}/{total}"
                else:
                    raw, status, byte_range = b"", 416, f"bytes */{total}"
        self.send_response(status)
        if content == "video/mp4":
            self.send_header("Accept-Ranges", "bytes")
        if byte_range:
            self.send_header("Content-Range", byte_range)
        origin = self.headers.get("Origin", "")
        if origin and origin == self.server.bridge.pairing.origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Content-Type", content if content.startswith(("image/", "video/")) else f"{content}; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; connect-src 'none'; media-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
        if status == 204:
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        try:
            self.end_headers()
            if raw:
                self.wfile.write(raw)
        except (ConnectionResetError, BrokenPipeError):
            # A chapter seek cancels the prior media request mid-transfer.
            if content != "video/mp4" and self.path not in ("/api/statement","/api/coach"):
                raise
            self.close_connection = True

    def do_DELETE(self):
        if self.path == "/mcp":
            return self.server.bridge.handle(self)
        self.respond(404, {"error": "Endpoint not found."})

    def do_OPTIONS(self):
        if self.path == "/mcp":
            return self.server.bridge.handle(self)
        try:
            self.context()
            self.respond(204, b"", "text/plain")
        except RequestError as error:
            self.respond(error.status, {"error": str(error)})

    def do_GET(self):
        if self.path == "/mcp":
            return self.server.bridge.handle(self)
        try:
            self.context()
            path = urlsplit(self.path).path
            if path.startswith("/api/"):
                check(self.server.bridge.valid_bearer(self), "Use VS Code.", 403)
                bridge=self.server.bridge
                repair=bridge.recovery(self) and path in {"/api/update-inventory","/api/catalog","/api/history"}
                check(repair or bridge.enrolled(self),"Pair the browser and this editor.",403)
            if path == "/api/update-inventory":
                check(not self.headers.get("Origin"), "Use the local recovery utility.",403)
                suites=self.server.personal.inventory()
                self.respond(200,dict(schema=1,urls=self.server.bridge.inventory(),
                                      cases=list(suites),suites=suites))
            elif path == "/api/runner":
                check(not self.headers.get("Origin"), "Use VS Code.",403)
                try:
                    probe()
                    ready=True
                except (JudgeUnavailable,OSError):
                    ready=False
                self.respond(200,dict(ready=ready))
            elif path == "/api/coach-status":
                check(not self.headers.get("Origin") and self.server.bridge.valid_bearer(self), "Pair VS Code.", 403)
                self.respond(200, coach_local.status())
            elif path == "/api/provider":
                self.respond(200, coach_mcp.config())
            elif path == "/api/catalog":
                data = {slug: {**item, "checks": len(CASES[slug])} for slug, item in CATALOG.items()}
                self.respond(200, data)
            elif path == "/api/history":
                self.respond(200, self.server.history.list())
            elif path.startswith("/api/session/") and is_id(path.removeprefix("/api/session/")):
                self.respond(200, self.server.history.get(path.removeprefix("/api/session/")))
            else:
                if path.startswith(("/practice", "/review", "/history", "/workspace", "/editor")) or path=="/" and "?" in self.path:
                    self.send_response(303)
                    self.send_header("Location","/")
                    self.send_header("Cache-Control","no-store")
                    self.end_headers()
                    return
                asset = ASSETS.get(path)
                if not asset:
                    raise RequestError("Page not found.", 404)
                file, content = asset
                if not (ROOT / file).is_file():
                    if path == "/":
                        self.respond(200, b"Kattnip service is running. Read START.md in the Linux bundle for setup.", "text/plain")
                        return
                    raise RequestError("This service-only kit does not include website assets.",404)
                if content == "application/json":
                    self.respond(200, json.loads((ROOT / file).read_text()))
                else:
                    self.respond(200, (ROOT / file).read_bytes(), content)
        except RequestError as error:
            self.respond(error.status, {"error": str(error)})

    def do_POST(self):
        if self.path == "/mcp":
            return self.server.bridge.handle(self)
        try:
            self.context()
            check(self.headers.get_content_type() == "application/json", "Send JSON.")
            check(len(self.headers.get_all("Content-Length", [])) == 1 and "Transfer-Encoding" not in self.headers,
                  "Send one content length.")
            length = int(self.headers.get("Content-Length", "0"))
            if self.path == "/pair":
                check(length <= (105000 if self.server.bridge.valid_bearer(self) else 512), "Connection request too large.")
            check(0 < length <= MAX_BODY, "Request is empty or too large.")
            bridge = self.server.bridge
            if self.path in ("/api/panel", "/api/statement"):
                check(bridge.pairing.origin and self.headers.get("Origin") == bridge.pairing.origin, "denied", 403)
                check(bridge.pairing.authenticated(bridge.browser_token(self)), "stale", 401)
                check(length <= (512 if self.path == "/api/panel" else 25000), "invalid")
            elif self.path != "/pair":
                check(bridge.valid_bearer(self), "Use the installed editor.", 403)
            if self.path in ("/api/coach","/api/model"):
                check(length <= 262144, "Choose a smaller coaching scope.")
            body = json.loads(self.rfile.read(length))
            check(isinstance(body, dict), "Expected a JSON object.")
            path = urlsplit(self.path).path
            if self.path == "/pair":
                return self.respond(*self.server.bridge.pair(self, body))
            if path not in ("/api/panel","/api/statement"):
                check(bridge.enrolled(self) or (path=="/api/practice-cases" and bridge.recovery(self)),"Pair the browser and this editor.",403)
            if path == "/api/model":
                from engine.models020 import handle
                try:return self.respond(200,handle(bridge.pairing,body))
                except (KeyError,IndexError,ValueError,TypeError):
                    raise RequestError("Review the model and request. No retry was sent.",409)
            if path == "/api/handoff":
                try:return self.respond(200,bridge.handoff(self,body))
                except (RuntimeError, ValueError, reader016.Unavailable,reader016.Cancelled):
                    raise RequestError("The problem could not be read or the handoff changed.",409)
            if path == "/api/panel":
                return self.respond(*bridge.pairing.panel(body, bridge.browser_token(self)))
            if path == "/api/statement":
                from engine.statement018 import explain
                return self.respond(*explain(bridge.pairing, bridge.browser_token(self), body, self.connection))
            if path == "/api/coach":
                try:
                    result = coach_local.dispatch(body, self.connection, coach_mcp.VERSION)
                except coach_local.Cancelled:
                    return
                except coach_local.Repeated:
                    raise RequestError("This preview was already used. Review again.", 409)
                except coach_local.Unavailable:
                    raise RequestError("Coach busy or unable to produce a safe answer. No retry was sent.", 503)
                except ValueError:
                    raise RequestError("Review the statement, model and scope. Remove private information.", 400)
                self.respond(200, result)
            elif path == "/api/analyze":
                code = body.get("code")
                check(isinstance(code, str) and len(code.encode("utf-8")) <= 64000, "Use up to 64 KB of C++.")
                self.respond(200, {"notes": insight.analyze(code)})
            elif path == "/api/intervention":
                problem, revision, line = body.get("problem"), body.get("revision"), body.get("line")
                validate_problem(problem)
                check(problem["source"] == "original" and problem["slug"] == "boundary-beacon",
                      "Controlled comparison is available only for Boundary Beacon.")
                valid_snapshot(revision)
                check(type(line) is int and 1 <= line <= MAX_SOURCE, "Invalid source line.")
                self.respond(200, assess(revision, line))
            elif path in ("/api/practice-reader", "/api/practice-samples", "/api/private-reader", "/api/private-samples", "/api/draft-samples"):
                problem = body.get("problem")
                validate_problem(problem)
                check(problem["source"] == "kattis", "Select an Open Kattis practice problem.")
                private = path.startswith("/api/private-")
                run = path.endswith("-samples")
                check(type(body.get("selection")) is int and 0 <= body["selection"] < 2**53, "Invalid selection.")
                fields = {"problem", "selection"} | ({"revision", "suite", "hash"} if run else set())
                check(body.keys() == fields, "Unexpected reader request.")
                if run:
                    valid_snapshot(body["revision"])
                try:
                    view = self.server.practice if private else self.server.bridge
                    if path == "/api/draft-samples":
                        view = DraftSamples(self.server.bridge)
                    result = reader016.dispatch(view, body, self.connection)
                except reader016.Cancelled:
                    return
                except reader016.Unavailable as error:
                    raise RequestError(str(error), 503)
                except RuntimeError as error:
                    raise RequestError(str(error), 409)
                self.respond(200, result)
            elif path == "/api/practice-cases":
                problem = body.get("problem")
                validate_problem(problem)
                check(problem["source"] == "kattis", "Personal cases require a Kattis link.")
                try:
                    if "cases" in body:
                        check("base" in body, "Reload personal cases.", 409)
                        data = self.server.personal.save(problem["slug"], body["cases"], body["base"])
                    else:
                        data = self.server.personal.read(problem["slug"])
                    self.respond(200, data)
                except (ValueError, RuntimeError) as exc:
                    raise RequestError(str(exc), 409 if isinstance(exc, RuntimeError) else 400)
            elif path == "/api/evaluate":
                problem, revision = body.get("problem"), body.get("revision")
                validate_problem(problem)
                valid_snapshot(revision)
                if problem["source"] == "kattis":
                    check(self.headers.get("Origin") == ORIGIN or self.server.bridge.valid_bearer(self),
                          "Pair your editor first.", 403)
                    try:
                        personal = self.server.personal
                        if "privateCases" in body:
                            # Restored profile data never repopulates the hub-wide session.
                            personal = Personal()
                            personal.save(problem["slug"], body["privateCases"], None)
                        return self.respond(200, personal.evaluate(problem["slug"], revision, body.get("suite")))
                    except (ValueError, RuntimeError) as exc:
                        raise RequestError(str(exc), 409 if isinstance(exc, RuntimeError) else 400)
                case_id = body.get("caseId")
                check(case_id is None or (isinstance(case_id, str) and case_id in CASES[problem["slug"]]),
                      "Unknown test input.")
                evidence = evaluate(problem["slug"], revision["id"], revision["sha256"], revision["code"],
                                    [case_id] if case_id else None)
                self.respond(200, evidence)
            else:
                raise RequestError("Endpoint not found.", 404)
        except RequestError as error:
            self.respond(error.status, {"error": str(error)})
        except JudgeUnavailable as error:
            self.respond(503, {"error": "No score. The isolated runner is unavailable or busy. Check the local service and retry."})
        except (ValueError, UnicodeError):
            self.respond(400, {"error": "Malformed request."})


def main(argv=None,on_ready=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / ".practice-data")
    args = parser.parse_args(argv)
    os.umask(0o077)
    args.data.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        probe()
    except JudgeUnavailable as error:
        print(f"Engine unavailable: {error} Review and capture remain available.", flush=True)
    with ThreadingHTTPServer(("127.0.0.1", PORT), App) as server:
        server.bridge = Bridge(args.data)
        server.bridge.protected = True
        server.practice = PrivatePractice(server.bridge.pairing)
        server.personal = Personal()
        server.history = History(args.data / "history.sqlite3")
        if on_ready:on_ready(server)
        print(f"Kattis Engine listening on {ORIGIN} · history in {args.data.resolve()}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
