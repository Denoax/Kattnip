"""Kattnip 011 model routes. Real loopback server and real stdio with synthetic HTTPS."""
import http.client
import json
import os
import subprocess
from contextlib import closing
import unittest
from unittest.mock import patch

import provider_http005 as handler
from provider005 import ARGS, KEY, NOTE, envelope
from engine import bridge, coach_mcp as coach


class Approval(handler.LocalProvider):
    def test_selected_route_only(self):
        os.environ["KE_MODEL"] = "small,large@medium+low+high"
        expected = {"enabled": True, "provider": "anthropic", "model": "small", "models": [
            {"model": "small", "efforts": []}, {"model": "large", "efforts": ["low", "medium", "high"]}
        ]}
        with closing(http.client.HTTPConnection(*self.address, timeout=3)) as conn:
            conn.request("GET", "/api/provider", headers={"Host": bridge.HOST, **self.web})
            response = conn.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read()), expected)
        for headers in (self.web, self.native):
            for model, effort in (("small", ""), ("large", "low"), ("large", "high")):
                self.explain.reset_mock()
                self.assertEqual(self.call(headers, model=model, effort=effort)[0], 200)
                self.explain.assert_called_once_with(self.args, route=("anthropic", model, effort))

    def test_reject_changed_or_unlisted_routes_before_mcp(self):
        os.environ["KE_MODEL"] = "small,large@low+high"
        for model, effort in (("small", "low"), ("large", "medium"), ("large", ""), ("large", ["high"]),
                              (None, ""), ("unknown", "high"), ("large", None)):
            self.assertEqual(self.call(self.web, model=model, effort=effort)[0], 409)
        self.assertEqual(self.call(self.native, provider="openai", model="small")[0], 409)
        self.assertIn(self.call({}, model="large", effort="high")[0], (401, 403))
        os.environ["KE_MODEL"] = "small"
        self.assertEqual(self.call(self.web, model="large", effort="high")[0], 409)
        self.explain.assert_not_called()

    def test_disabled_catalog(self):
        for raw in ("", "small,small", "small@", "small@low+low", "small@implicit", "a@minimal",
                    "https://not-an-endpoint", "no-live-credentials", ",".join(str(i) for i in range(17))):
            os.environ["KE_MODEL"] = raw
            self.assertEqual(coach.config(), {"enabled": False, "provider": "", "model": ""})
        os.environ.update(KE_MODEL="small", KE_API_KEY="")
        self.assertFalse(coach.config()["enabled"])
        self.explain.assert_not_called()


class Stdio(unittest.TestCase):
    def test_mcp_single_use_route(self):
        catalog = "first,second@low+medium+high"
        self.enterContext(patch.dict(os.environ, {"KE_MODEL": catalog, "KE_API_KEY": KEY,
                                                  "NEVER_FORWARDED": "private"}, clear=True))
        run = subprocess.run
        for provider in ("openai", "anthropic"):
            os.environ["KE_PROVIDER"] = provider
            script = """
import http.client, sys, json, runpy
from unittest.mock import patch
with patch.object(http.client, 'HTTPSConnection') as http:
    res = http.return_value.getresponse.return_value
    res.status = 200
    res.read.return_value = %r
    runpy.run_path(sys.argv[1], run_name='__main__')
    http.return_value.request.assert_called_once()
    method, path, raw, headers = http.return_value.request.call_args.args
    body = json.loads(raw)
    assert method == 'POST' and body['model'] == 'second'
    if %r == 'openai':
        assert path == '/v1/responses' and body['reasoning']['effort'] == 'high'
        assert not body['store'] and body['text']['format']['type'] == 'json_schema'
        content = body['input']
    else:
        assert path == '/v1/messages' and body['output_config']['effort'] == 'high'
        assert body['output_config']['format']['type'] == 'json_schema'
        content = body['messages'][0]['content']
    assert json.loads(content) == {'snippet': %r}
""" % (json.dumps(envelope(provider)).encode(), provider, ARGS["snippet"])

            def child(command, **options):
                self.assertEqual(options["env"], {"KE_MODEL": "second@high", "KE_PROVIDER": provider,
                                                  "KE_API_KEY": KEY})
                self.assertNotIn(KEY, options["input"])
                result = run([*command[:-1], "-c", script, command[-1]], **options)
                self.assertNotIn(KEY, result.stdout + result.stderr)
                return result

            with patch.object(coach.subprocess, "run", side_effect=child) as patched:
                with self.assertRaises(ValueError):
                    coach.explain(ARGS, route=(provider, "second", "max"))
                patched.assert_not_called()
                note = coach.explain(ARGS, route=(provider, "second", "high"))
                self.assertEqual(note["title"], NOTE["title"])
                self.assertEqual(note["tier"], "hypothesis")
                patched.assert_called_once()
            self.assertEqual(os.environ["KE_MODEL"], catalog)


if __name__ == "__main__":
    unittest.main(verbosity=2)
