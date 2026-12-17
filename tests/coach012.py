"""Deterministic rejection, routing, isolation and cancellation checks. No model or real profile."""
import json
import socket
import subprocess
import sys
import threading
import time
import unittest
from unittest.mock import patch

from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from coach012_live import coach, local_handler, payload, challenges
from engine import coach_mcp as protocol

SCOPE = dict(statement="How many values are strictly less than x? Read n and x.", code="int r = u <= x;", example="3 1\n1 1 3")
ANSWER = dict(question="Which values are included?", example="Check the boundary.", reasoning="Equality matters.", anchor="u <= x")


class Contracts(unittest.TestCase):
    def setUp(self):
        coach._cache = None
        coach._seen.clear()
        self.data = payload(**SCOPE)

    def test_status_metadata_only_and_requires_cloud_disabled(self):
        for cloud, digest, enabled in [(False, coach.DIGEST, False), (True, 'changed', False), (True, coach.DIGEST, True)]:
            coach._cache = None
            info = [{'cloud': {'disabled': cloud}}, {'models': [{'name': coach.MODEL, 'digest': digest}]}]
            with patch.object(coach, '_request', side_effect=info) as mocked:
                self.assertEqual(coach.status()['enabled'], enabled)
                self.assertEqual(coach.status()['enabled'], enabled)
                self.assertEqual(mocked.call_count, 2 if cloud else 1)
                self.assertFalse(any(c.args[0]=='/api/chat' for c in mocked.call_args_list))

    def test_no_scope_leak_or_ambient_credentials(self):
        def response(path, body):
            self.assertEqual(path, '/api/chat')
            self.assertEqual(body['model'], coach.MODEL)
            self.assertNotIn("tools", body)
            self.assertFalse(body['stream'])
            self.assertNotIn(self.data['requestId'], json.dumps(body))
            self.assertEqual(body['messages'][-1]['content'],
                'Task\n'+SCOPE['statement']+'\nInput example\n'+SCOPE['example']+'\nStudent C++\n'+SCOPE['code'])
            names = body['format']['required']
            raw = dict(zip(names, ('Trace these values.', 'Inspect the comparison.', 'Which values are included?', 'u <= x')))
            return dict(model=coach.MODEL, done=True, done_reason='stop',
                        message=dict(role='assistant', content=json.dumps(raw)))
        with patch.object(coach, '_verified'), patch.object(coach, '_request', side_effect=response) as mock:
            result = coach.infer('hint', SCOPE)
            self.assertEqual(result['question'], ANSWER['question'])
            self.assertIn('Local arithmetic', result['example'])
            mock.assert_called_once()

    def test_exclusive_native_bearer_and_exact_fields(self):
        with local_handler() as call, patch.object(coach, '_exchange', return_value=ANSWER) as exchange:
            self.assertEqual(call(authorize=False)[0], 403)
            self.assertEqual(call(self.data, False)[0], 403)
            self.assertEqual(call(self.data, origin='http://127.0.0.1:8765')[0], 403)
            for extra in [dict(model='cloud'), dict(provider='remote'), dict(operation='execute'),
                          dict(requestId='wrong'), dict(statement='  '), dict(code=None), dict(statement='🧠'*2000),
                          dict(statement='s'*3001), dict(code='a'*2401), dict(example='b'*1001),
                          dict(slug='hello'), dict(accepted=True), dict(code='/home/example/editor.cpp'),
                          dict(code='Bearer synthetic-example'), dict(code='\x00'), dict(example='\ud800')]:
                self.assertEqual(call({**self.data, **extra})[0], 400)
            exchange.assert_not_called()
            self.assertEqual(call(self.data)[0], 200)
            self.assertEqual(call(self.data)[0], 409)
            exchange.assert_called_once()
            last = exchange.call_args.args[0][-1]
            self.assertEqual(last['params'], {'name':'hint','arguments':SCOPE})

    def test_invalid_answer_never_reaches_editor(self):
        with local_handler() as call:
            for extra in [dict(command='run'), dict(anchor='a\nb'), dict(question=12), dict(question='Not a question'),
                          dict(question='[link](command:test)?'), dict(example='<b>html</b>'), dict(example='file:///etc/example'),
                          dict(example='I passed 29/29'), dict(reasoning='Hidden tests say yes'),
                          dict(reasoning='\u202e'), dict(reasoning='A'*581), dict(question='\n?'), dict(anchor='x'*121)]:
                with patch.object(coach,'_exchange',return_value={**ANSWER,**extra}) as exchange:
                    self.assertEqual(call(payload(**SCOPE))[0],503)
                    exchange.assert_called_once()

    def test_anchor_never_blames_unsubmitted_code(self):
        examples = [('a😀λz','😀λ','😀λ'), ('aaa','aa',''), ('','x',''), ('alpha','ALPHA',''),
                    ('x and x','x',''),('sized','sized','sized')]
        for code, anchor, expected in examples:
            result = coach.validate({**ANSWER, 'anchor':anchor}, code)
            self.assertEqual(result['anchor'], expected)

    def test_unverified_local_model_and_malformed_output_never_retry(self):
        with patch.object(coach,'_request',return_value={'cloud':{'disabled':False}}) as request:
            with self.assertRaises(coach.Unavailable):
                coach.infer('hint',SCOPE)
            request.assert_called_once_with('/api/status')
        for extra in [dict(model='cloud'),dict(done_reason='length'),dict(done=False),
                      dict(message={'role':'assistant','content':'not JSON'}),
                      dict(message={'role':'assistant','content':'{}','tool_calls':[{}]})]:
            raw = dict(model=coach.MODEL, done=True, done_reason='stop', message={'role':'assistant','content':'{}'})
            with patch.object(coach,'_verified'), patch.object(coach,'_request',return_value={**raw,**extra}) as request:
                with self.assertRaises(ValueError):
                    coach.infer('hint', SCOPE)
                request.assert_called_once()

    def test_disconnected_before_request(self):
        server, client = socket.socketpair()
        with server, patch.object(coach,'_exchange') as fn:
            client.close()
            with self.assertRaises(coach.Cancelled):
                coach.dispatch(self.data, server, protocol.VERSION)
            fn.assert_not_called()

    def test_disconnect_terminates_single_pending_child(self):
        # A deliberately slow disposable process substitutes for the model adapter.
        server, client = socket.socketpair()
        spawn = subprocess.Popen
        children = []
        def slow(command, **kw):
            self.assertEqual(kw['env'],{})
            self.assertEqual(command[-1],'--local')
            child = spawn([sys.executable,'-IB','-c','import time;time.sleep(5)'], **kw)
            children.append(child)
            return child
        close = threading.Timer(.18,client.close)
        with server, client, patch.object(coach.subprocess,'Popen',side_effect=slow):
            close.start()
            start = time.monotonic()
            with self.assertRaises(coach.Cancelled):
                coach.dispatch(self.data, server, protocol.VERSION)
            close.join()
            self.assertEqual(len(children),1)
            self.assertIsNotNone(children[0].poll())
            self.assertLess(time.monotonic()-start,1.5)

    def isolated_response(self, name, values):
        _, statement, code, example, operation = next(case for case in challenges() if case[0] == name)
        def respond(path, body):
            self.assertEqual(path, '/api/chat')
            self.assertNotIn('best[4]', json.dumps(body))
            self.assertNotIn('O(log n)', json.dumps(body))
            keys = body['format']['required']
            result = dict(zip(keys, values, strict=True))
            return dict(model=coach.MODEL, done=True, done_reason='stop',
                        message=dict(role='assistant', content=json.dumps(result)))
        with patch.object(coach, '_verified'), patch.object(coach, '_request', side_effect=respond):
            return coach.infer(operation, dict(statement=statement, code=code, example=example))

    def test_lookup_explanation_must_be_grounded_in_the_approved_rule(self):
        task = {'statement':'Read n and x. Print the number of values strictly less than x.',
                'code':'auto it = upper_bound(first, last, x);', 'example':'3 1\n1 1 3'}
        def attempt(rule):
            def respond(path,body):
                fields=body["format"]["required"]
                result=dict(zip(fields,['How are equal values counted?','Try the two ones.',rule,'upper_bound'],strict=True))
                return dict(model=coach.MODEL,done=True,done_reason='stop',
                            message=dict(role='assistant',content=json.dumps(result)))
            with patch.object(coach,'_verified'),patch.object(coach,'_request',side_effect=respond):
                return coach.infer('hint',task)
        for text in ('Sorting ensures the count is strictly less than x.', 'Read n and x.'):
            with self.assertRaises(ValueError):attempt(text)
        self.assertEqual(attempt('Print the number of values strictly less than x.')['anchor'],'upper_bound')

    def test_sample_numbers_and_reuse_rule_must_match(self):
        valid = [2, 3, 4, 'Can one project count twice?', 'Each project may be funded at most once.', 'best[b-cost]']
        answer = self.isolated_response('once', valid)
        self.assertTrue(answer['example'].startswith('Local arithmetic.'))
        self.assertIn('best[2] = 3', answer['example'])
        self.assertIn('best[4] = 3 + 3 = 6', answer['example'])
        for cost in [True, 2.0, '2', 1]:
            with self.assertRaises(ValueError):
                self.isolated_response('once', [cost] + valid[1:])
        with self.assertRaises(ValueError):
            self.isolated_response('repeatable', valid)
        changed = 'for(int i = fee; i <= limit; i++){score[i] = std::max(score[i], score[i-fee] + gain);}'
        sample = 'Budget 10. One project costs 5 and gives impact 8.'
        self.assertEqual(coach.one_project(changed,sample), (5,8,10,'score'))
        self.assertIsNone(coach.one_project(changed.replace('i++','i--'), sample))
        self.assertIsNone(coach.one_project(changed,sample.replace('10','8')))

    def test_jobs_separate_touching_and_overlap(self):
        valid = [1, 2, 'Which reward comes first?', 'Jobs that touch at an endpoint are compatible.', 'j.start >= last']
        self.assertIn('Overlap lasts 1.',self.isolated_response('overlap', valid)['example'])
        with self.assertRaises(ValueError):
            self.isolated_response('touch', valid)
        valid[1] = 1
        self.assertIn('touch without overlap', self.isolated_response('touch', valid)['example'])
        self.assertIsNone(coach.two_jobs('[1,1) worth 1 and [1,2) worth 1'))
        self.assertEqual(coach.two_jobs('[3,7) worth 4 and [9,12) worth 5'),(9,7,4,5))

    def test_review_needs_declared_constraint_and_precise_anchor(self):
        values = ['n is at most 100000','O(n) input','O(n) space','O(log n) lookup',
                  'Consider streaming.', 'Must you store each number?', 'a(n)']
        self.assertEqual(self.isolated_response('storage-review',values)['anchor'],'a(n)')
        with self.assertRaises(ValueError):
            self.isolated_response('storage-review',['n is at most 5000']+values[1:])
        self.assertEqual(coach.unique_expressions('vector<int> a(n); cin >> p; cin >> p;'), ['a(n)'])

    def test_only_unambiguous_arithmetic_added(self):
        self.assertIn('matches 2 values. The stated rule matches 0.', coach.local_trace(SCOPE))
        for override in [dict(example='invalid'),dict(example='2 1 1 1 3'),dict(code='u <= x || v < x'),
                         dict(statement='n and x'),dict(example='3 1 5 4 3')]:
            self.assertFalse(coach.local_trace({**SCOPE, **override}))


if __name__=='__main__':
    unittest.main(verbosity=2)
