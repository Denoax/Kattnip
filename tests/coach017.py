"""Offline v17 MCP checks. All providers are isolated synthetic transports."""
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import coach_route as route, coach_local as local

CODE = "constexpr int cutoff = 42;\r\n" + "// count records\r\n" * 730 + "if (score > cutoff) ++count;\r\n"
REPLY = dict(behavior="This skips the equality case.", trace="A score of 42 is skipped.",
             invariant_and_cost="Counting all entries takes linear time.",
             experiment_question="What should happen at 42?", excerpt="score > cutoff")


class FullFile(unittest.TestCase):
    def setUp(self):
        for replacement in (
            patch.dict(os.environ, {"KE_COACH_GENERATION": "3"*32}, clear=True),
            patch.object(local, "_verified"),
            patch.object(local, "local_status", return_value=dict(enabled=True, provider="ollama", model=local.MODEL)),
            patch.object(local, "_request", side_effect=AssertionError("unapproved request")),
            patch.object(route, "hosted", side_effect=AssertionError("remote request")),
        ):
            replacement.start()
            self.addCleanup(replacement.stop)
        self.payload = dict(version=17, operation="hint", provider="ollama", model=local.MODEL, effort="",
                            generation="3"*32, endpoint="ollama-loopback", requestId="2"*64, code=CODE,
                            statement="Count scores at least cutoff.", example="", history="", question="What about equality?")

    def test_full_content_reaches_provider_with_bounded_capacity(self):
        request = local._request
        request.side_effect = None
        request.return_value = dict(done=True, done_reason="stop", model=local.MODEL, prompt_eval_count=4520,
                                    message=dict(role="assistant", content=json.dumps({k: REPLY[v] for k, v in route.tutor_keys(CODE).items()})))
        result = route.infer("hint", self.payload)
        self.assertEqual(route.validate(result, self.payload), REPLY)
        request.assert_called_once()
        path, body = request.call_args.args
        self.assertEqual(path, "/api/chat")
        self.assertEqual(body["options"]["num_ctx"], 32768)
        content = json.loads(body["messages"][-1]["content"])
        self.assertEqual(content["code"], CODE)
        self.assertGreater(content["code"].index("score > cutoff"), 12000)
        self.assertEqual(set(content), set(route.TUTOR_SCOPE))
        self.assertNotIn("tools", body)
        self.assertFalse(route.hosted.called)

    def test_indexed_condition_preserves_input_and_maps_only_exact_evidence(self):
        code = "if (letters[k] == marker) {\n  cout << letters[k];\n}"
        self.assertTrue(route.indexed(code))
        self.assertFalse(route.indexed(CODE))
        reply = dict(REPLY, excerpt="cout << letters[k];")
        local._request.side_effect = None
        local._request.return_value = dict(
            done=True, done_reason="stop", model=local.MODEL, prompt_eval_count=405,
            message=dict(role="assistant", content=json.dumps({k: reply[v] for k, v in route.tutor_keys(code).items()})))
        payload = dict(self.payload, code=code)
        result = route.infer("hint", payload)
        self.assertEqual(route.validate(result, payload), reply)
        call = local._request.call_args.args[1]
        self.assertEqual(call["format"], route.tutor_schema(code))
        self.assertEqual(json.loads(call["messages"][-1]["content"])["code"], code)
        local._request.assert_called_once()

    def test_unapproved_scope_and_capacity_fail_before_inference(self):
        for delta in (dict(operation="selection"), dict(version=15), dict(provider="openai"),
                      dict(code="a"*27990), dict(history="z"*12001), dict(question="x"*1201),
                      dict(code="\n"), dict(code="token=fake"), dict(statement="/home/x/a.cpp"),
                      dict(history="https://example.invalid"), dict(account="personal"), dict(generation="4"*32)):
            with self.assertRaises(ValueError):
                route.infer("hint", dict(self.payload, **delta))
        local._request.assert_not_called()
        route.hosted.assert_not_called()

    def test_absent_or_switched_model_never_substituted(self):
        local.local_status.return_value = {"enabled": False}
        with self.assertRaises(ValueError):
            route.infer("hint", self.payload)
        local._request.assert_not_called()
        route.hosted.assert_not_called()

    def test_response_missing_identity_or_context_witness_is_ignored(self):
        local._request.side_effect = None
        base = dict(done=True, done_reason="stop", model=local.MODEL, prompt_eval_count=5400,
                    message=dict(role="assistant", content=json.dumps({k: REPLY[v] for k, v in route.tutor_keys(CODE).items()})))
        for delta in (dict(model="different"), dict(done=False), dict(done_reason="length"),
                      dict(prompt_eval_count=0), dict(prompt_eval_count=32700)):
            local._request.return_value = dict(base, **delta)
            with self.assertRaises(ValueError):
                route.infer("hint", self.payload)
        route.hosted.assert_not_called()

    def test_multiline_evidence_requires_an_exact_unique_copy(self):
        excerpt = "if (a) {\r\n    ++b;\r\n}"
        answer = dict(REPLY, excerpt=excerpt)
        self.assertEqual(route.tutor_result(answer, "int b = 0;\r\n"+excerpt)["excerpt"], excerpt)
        self.assertEqual(route.tutor_result(answer, excerpt+excerpt)["excerpt"], "")
        self.assertEqual(route.tutor_result(answer, excerpt.replace("\r", ""))["excerpt"], "")

    def test_wrong_spans_never_reach_the_editor(self):
        for snippet in ("absent", "cutoff", "// count records", "  "):
            self.assertEqual(route.tutor_result(dict(REPLY, excerpt=snippet), CODE)["excerpt"], "")
        for delta in (dict(start=12), dict(trace="I ran the test."), dict(trace="https://example.invalid"),
                      dict(behavior="<script>bad</script>"), dict(trace="a"*721), dict(trace="token=bad")):
            with self.assertRaises(ValueError):
                route.tutor_result(dict(REPLY, **delta), CODE)


if __name__ == "__main__":
    unittest.main(verbosity=2)
