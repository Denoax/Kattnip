"""Exercise consent boundaries on the real HTTP handler. No HTTPS or paid calls."""
import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import serve
from engine import coach_mcp, bridge


class LocalProvider(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "KE_PROVIDER": "anthropic", "KE_MODEL": "test-model", "KE_API_KEY": "no-live-credentials"
        }, clear=True))
        self.explain = self.enterContext(patch.object(coach_mcp, "explain", return_value={
            "tier": "hypothesis", "text": "synthetic marker", "line": 1
        }))
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        server = self.enterContext(serve.ThreadingHTTPServer(("127.0.0.1", 0), serve.App))
        server.bridge = bridge.Bridge(directory)
        token = (directory / "bridge.token").read_text().strip()
        self.native = {"Authorization": "Bearer " + token}
        self.web = {"Origin": serve.ORIGIN}
        self.address = server.server_address
        self.args = {"slug": "hello", "source": "kattis", "snippet": "int n = 1;"}
        thread = threading.Thread(target=server.serve_forever, args=(0.03,), daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)

    def call(self, headers, **changes):
        conn = http.client.HTTPConnection(*self.address, timeout=3)
        try:
            body = {**self.args, "model": "test-model", "provider": "anthropic", **changes}
            conn.request("POST", "/api/explain", json.dumps(body),
                         {"Content-Type": "application/json", "Host": bridge.HOST, **headers})
            reply = conn.getresponse()
            raw = reply.read()
            self.assertNotIn(b"no-live-credentials", raw)
            self.assertNotIn(self.native["Authorization"].encode(), raw)
            return reply.status, json.loads(raw)
        finally:
            conn.close()

    def test_web_and_paired_editor(self):
        for headers in (self.web, self.native):
            self.explain.reset_mock()
            status, marker = self.call(headers)
            self.assertEqual(status, 200)
            self.assertEqual(marker["tier"], "hypothesis")
            self.explain.assert_called_once_with(self.args)
        args = dict(self.args, source="original", slug="relay-windows")
        self.explain.reset_mock()
        self.assertEqual(self.call(self.web, **args)[0], 200)
        self.explain.assert_called_once_with(args)

    def test_no_unapproved_requests(self):
        for headers in ({}, {"Authorization": "Bearer invalid"}, {"Origin": "https://example.org"},
                        {"Origin": "https://example.org", **self.native}):
            self.assertIn(self.call(headers)[0], (401, 403))
        for delta in ({"model": "changed"}, {"provider": "openai"}):
            self.assertEqual(self.call(self.web, **delta)[0], 409)
        for delta in ({"slug": "bad/path"}, {"source": "original"}, {"snippet": "x"*1601}):
            self.assertEqual(self.call(self.native, **delta)[0], 400)
        self.explain.assert_not_called()

    def test_provider_failure_is_redacted(self):
        self.explain.side_effect = ValueError("no-live-credentials")
        self.assertEqual(self.call(self.web)[0], 503)
        self.explain.assert_called_once()


if __name__ == "__main__":
    unittest.main(verbosity=2)
