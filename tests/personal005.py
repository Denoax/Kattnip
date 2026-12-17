"""Run offline by default. Add --live for the actual isolated compiler and runner."""
import hashlib
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import judge
from engine.personal import Personal, MAX_PROBLEMS, PERSONAL_JUDGE


def revision(code):
    return {"id": str(uuid.uuid4()), "code": code, "sha256": hashlib.sha256(code.encode()).hexdigest()}


CASES = [{"input": "", "expected": "Hello, world!"}, {"input": "1\n", "expected": "1"}]
CODE = revision('#include <iostream>\nint main(){std::cout << "Hello,   world!\\n";}\n')
LIVE = "--live" in sys.argv
if LIVE:
    sys.argv.remove("--live")


class PersonalChecks(unittest.TestCase):
    def setUp(self):
        self.p = Personal()
        self.suite = self.p.save("hello", CASES, None)["suite"]

    def test_identity_immutable_and_cas(self):
        self.assertRegex(self.suite, r"^kattis/hello/personal-v1/[0-9a-f]{64}$")
        self.assertNotEqual(self.p.save("another", CASES, None)["suite"], self.suite)
        handoff = self.p.read("hello")
        handoff["cases"][0]["expected"] = "edited"
        self.assertEqual(self.p.read("hello")["cases"], CASES)
        self.assertEqual(self.p.save("hello", CASES, self.suite)["suite"], self.suite)
        for base in (None, "unknown"):
            with self.assertRaises(RuntimeError):
                self.p.save("hello", [], base)
        changed = self.p.save("hello", CASES[::-1], self.suite)["suite"]
        self.assertNotEqual(changed, self.suite)
        with self.assertRaises(RuntimeError):
            self.p.evaluate("hello", CODE, self.suite)
        self.assertEqual(self.p.save("hello", [], changed), {"suite": None, "cases": []})
        with self.assertRaises(RuntimeError):
            self.p.evaluate("hello", CODE)
        self.assertIsNone(Personal().read("another")["suite"])

    def test_limits_and_provenance(self):
        for bad in (None, "../a", "a/b", "x"*81, "x?y=0"):
            with self.assertRaises(ValueError):
                self.p.read(bad)
        for bad in (None, {}, [None], CASES*7, [dict(CASES[0], extra=1)], [{"input": ""}],
                    [dict(CASES[0], expected="   ")], [dict(CASES[0], input="é"*4097)],
                    [dict(CASES[0], expected="a"*3601)], [dict(CASES[0], input="\0")]):
            with self.assertRaises(ValueError):
                self.p.save("hello", bad, self.suite)
        with patch.object(judge, "run_box") as box:
            for bad in (None, {}, dict(CODE, code="tampered"), revision("a"*64001)):
                with self.assertRaises(ValueError):
                    self.p.evaluate("hello", bad)
            box.assert_not_called()
        for i in range(MAX_PROBLEMS - 1):
            self.p.save(f"extra{i}", CASES, None)
        with self.assertRaises(RuntimeError):
            self.p.save("full", CASES, None)
        self.p.save("hello", [], self.suite)
        self.p.save("full", CASES, None)

    def verify_run(self, result):
        self.assertEqual(result["judge"], PERSONAL_JUDGE)
        self.assertEqual(result["suite"], self.suite)
        self.assertEqual(result["sha256"], CODE["sha256"])
        self.assertEqual(result["revisionId"], CODE["id"])
        self.assertIsNone(result["problemRevision"])
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["requested"], 2)
        self.assertEqual([r["outcome"] for r in result["checks"]], ["passed", "wrong_answer"])
        self.assertEqual([r["id"] for r in result["checks"]], ["personal-01", "personal-02"])
        self.assertNotIn("code", result)

    def test_runner_wiring_and_exact_tokens(self):
        ok = (0, "", "")
        with patch.object(judge, "run_box", side_effect=[ok, ok, (0, "Hello,\tworld!\n", ""), (0, "01", "")]) as box:
            self.verify_run(self.p.evaluate("hello", CODE, self.suite))
            self.assertEqual(box.call_count, 4)
            self.assertIn("work", box.call_args_list[1].kwargs)
            self.assertEqual([c.args[1] for c in box.call_args_list[2:]], [b"", b"1\n"])
        with patch.object(judge, "run_box", side_effect=[ok, ok, (0, "000", "")]):
            # Original fixture comparison still normalizes integer leading zeroes.
            result = judge.evaluate("boundary-beacon", CODE["id"], CODE["sha256"], CODE["code"], ["curated-01"])
            self.assertEqual(result["checks"][0]["outcome"], "passed")
            self.assertEqual(result["judge"], judge.JUDGE)
            self.assertEqual(result["suite"], judge.SUITES["boundary-beacon"])

    def test_no_fallback_and_budget(self):
        with patch.object(judge, "run_box", side_effect=judge.JudgeUnavailable("disabled")):
            with self.assertRaises(judge.JudgeUnavailable):
                self.p.evaluate("hello", CODE)
        with patch.object(judge, "run_box", side_effect=[(0,"",""),(1, "", "compiler diagnostic")]):
            failed = self.p.evaluate("hello", CODE)
            self.assertEqual(failed["status"], "compile_error")
            self.assertEqual(failed["checks"], [])
        self.p.save("hello", CASES*6, self.suite)
        with patch.object(judge, "run_box", side_effect=[(0, "", "")]*2 + [("time_limit", "", "")]*3):
            stopped = self.p.evaluate("hello", CODE)
            self.assertEqual(stopped["status"], "budget_exhausted")
            self.assertEqual(len(stopped["checks"]), 3)

    def test_concurrent_save_invalidates_run(self):
        def modify(*args, **kwargs):
            if "work" in kwargs:
                self.p.save("hello", [], self.suite)
            return (0, "", "")
        with patch.object(judge, "run_box", side_effect=modify):
            with self.assertRaisesRegex(RuntimeError, "during this run"):
                self.p.evaluate("hello", CODE)

    @unittest.skipUnless(LIVE, "Pass --live to require Bubblewrap.")
    def test_live(self):
        judge.probe()
        self.verify_run(self.p.evaluate("hello", CODE))


if __name__ == "__main__":
    unittest.main(verbosity=2)
