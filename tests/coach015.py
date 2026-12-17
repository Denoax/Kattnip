"""Controlled transports only. No remote requests, account, user workspace or inference."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import threading
import unittest
import uuid
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT/'tests')]
from coach012_live import local_handler
from coach015_live import SELECTIONS, digest
from engine import coach_local as local, coach_mcp as mcp, coach_route as route, personal

FIELDS = dict(behavior='A remainder.', trace='Seven modulo three is one.',
              invariant_and_cost='Positive divisor.', experiment_question='What happens for zero?', line=1)


def payload(info, operation='selection'):
    return dict(version=15, provider=info['provider'], model='second', effort='high', operation=operation,
                endpoint=info['endpoint'], generation=info['generation'], requestId=secrets.token_hex(32),
                statement='' if operation == 'selection' else 'Use integer division.', example='', code='int r = x % y;')


class Transport(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {'KE_PROVIDER': 'openai', 'KE_MODEL': 'first,second@low+high',
                                     'KE_API_KEY': 'fixture-only-private', 'KATTIS_TOKEN': 'discard'}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        local._seen.clear()
        self.data = payload(route.status())

    def test_invalid_routes_never_reach_model(self):
        with local_handler() as call, patch.object(local, '_exchange') as transport:
            for delta in (dict(provider='anthropic'), dict(effort='max'), dict(model='third'),
                          dict(endpoint='https://example.invalid/'), dict(account='never'), dict(operation='upload'),
                          dict(version=True), dict(code='x'*1601), dict(code='/home/private/source.cpp'),
                          dict(code='token=never'), dict(example='https://example.invalid/private'),
                          dict(statement='ok', code=' ', operation='diagnosis'), dict(generation='!')):
                self.assertEqual(call({**self.data, **delta})[0], 400, sorted(delta))
            self.assertEqual(call(self.data, authorize=False)[0], 403)
            transport.assert_not_called()

    def test_catalog_refresh_and_local_fallback_refusal(self):
        before = route.status()
        self.assertNotIn(os.environ['KE_API_KEY'], json.dumps(before))
        self.assertEqual(before['models'][1]['efforts'], ['low', 'high'])
        self.assertEqual(route.status(), before)
        os.environ['KE_API_KEY'] = 'different-fixture'
        self.assertNotEqual(before['generation'], route.status()['generation'])
        with self.assertRaises(ValueError):
            route.approved(self.data)
        os.environ['KE_MODEL'] = 'other@unsupported'
        with patch.object(local, '_request') as mock:
            self.assertFalse(route.status()['enabled'])
            with self.assertRaises(ValueError):
                local.dispatch(dict(operation='hint', provider='ollama', model=local.MODEL), None, mcp.VERSION)
            mock.assert_not_called()

    def test_controlled_provider_envelopes_all_operations(self):
        for provider in ('openai', 'anthropic'):
            os.environ['KE_PROVIDER'] = provider
            info = route.status()
            for operation in route.OPERATIONS:
                data = payload(info, operation)
                env = route.environment(data)
                self.assertEqual(set(env), {'KE_PROVIDER', 'KE_MODEL', 'KE_API_KEY', 'KE_COACH_GENERATION'})
                response = (dict(model='second', status='completed', output=[
                    dict(type='message', content=[dict(type='output_text', text=json.dumps(FIELDS))])])
                    if provider == 'openai' else dict(model='second', stop_reason='end_turn',
                    content=[dict(type='text', text=json.dumps(FIELDS))]))
                with patch.dict(os.environ, env, clear=True), patch.object(route.http.client, 'HTTPSConnection') as conn:
                    reply = conn.return_value.getresponse.return_value
                    reply.status = 200
                    reply.read.return_value = json.dumps(response).encode()
                    result = route.infer(operation, data)
                    self.assertEqual(route.validate(result, data), FIELDS)
                    conn.return_value.request.assert_called_once()
                    verb, path, raw, headers = conn.return_value.request.call_args.args
                    body = json.loads(raw)
                    self.assertEqual(verb, 'POST')
                    self.assertEqual(body['model'], 'second')
                    self.assertNotIn('tools', body)
                    self.assertNotIn(data['requestId'], raw)
                    self.assertNotIn(env['KE_API_KEY'], raw)
                    self.assertIn(env['KE_API_KEY'], str(headers))
                    if provider == 'openai':
                        self.assertEqual(path, '/v1/responses')
                        self.assertFalse(body['store'])
                        self.assertEqual(body['reasoning']['effort'], 'high')
                        sent = body['input']
                    else:
                        self.assertEqual(path, '/v1/messages')
                        self.assertEqual(body['output_config']['effort'], 'high')
                        sent = body['messages'][0]['content']
                    self.assertEqual(json.loads(sent), {k: data[k] for k in local.SCOPE if data[k]})
                    print('Fixture only', provider, operation, info['endpoint'], 'model second effort high · 1 dispatch')

    def test_tool_refusal_wrong_model_malformed_and_timeout_no_retry(self):
        with patch.dict(os.environ, route.environment(self.data), clear=True), \
             patch.object(route.http.client, 'HTTPSConnection') as conn:
            blob = dict(model='second', status='completed', output=[
                dict(type='message', content=[dict(type='output_text', text=json.dumps(FIELDS))])])
            reply = conn.return_value.getresponse.return_value
            reply.status = 200
            for delta in [dict(status='incomplete'), dict(output=[dict(type='function_call')]),
                          dict(model='first'), dict(error='fixture'), dict(output=[]),
                          dict(output=[dict(type='message', content=[dict(type='refusal')])])]:
                reply.read.return_value = json.dumps({**blob, **delta}).encode()
                with self.assertRaises(ValueError):
                    route.infer('selection', self.data)
            conn.return_value.getresponse.side_effect = TimeoutError()
            with self.assertRaises(TimeoutError):
                route.infer('selection', self.data)
            self.assertEqual(conn.return_value.request.call_count, 7)
            self.assertEqual(conn.return_value.close.call_count, 7)

    def test_output_boundaries_and_line_grounding(self):
        for delta in [dict(line=True), dict(line=-1), dict(line=2), dict(line=3), dict(trace='Visit https://x'),
                      dict(trace='I ran this'), dict(trace='Line 99'), dict(trace='tool_call'),
                      dict(experiment_question='No question'), dict(trace='[go](command:go)'), dict(extra=1)]:
            with self.assertRaises(ValueError):
                route.clean({**FIELDS, **delta}, 'a\n')
        self.assertEqual(route.clean({**FIELDS, 'trace':'\x60x\x60 here'}, 'a')['trace'], 'x here')

    def test_local_route_exact_scope_without_path_account_or_context(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(local, '_verified'), \
             patch.object(local, '_request') as call:
            local._cache = None
            info = route.status()
            data = dict(payload(info), model=info['model'], effort='', code='int Δ = 2;\r\n// 😀')
            call.return_value = dict(model=local.MODEL, done=True, done_reason='stop',
                message=dict(role='assistant', content=json.dumps(FIELDS)))
            with patch.dict(os.environ, route.environment(data), clear=True):
                self.assertEqual(route.validate(route.infer('selection', data), data), FIELDS)
            call.assert_called_once()
            body = call.call_args.args[1]
            self.assertEqual(json.loads(body['messages'][-1]['content']), {'code': data['code']})
            self.assertNotIn('tools', body)
            self.assertEqual(body['format']['properties']['line']['enum'], [0,1,2])
            local._cache = None

    def test_mcp_mismatch_aborts_and_does_not_reuse_consent(self):
        with local_handler() as call, patch.object(local,'_exchange') as transport:
            corr = {k:self.data[k] for k in route.CORRELATION}
            transport.return_value = {**FIELDS, **corr, 'model':'other'}
            self.assertEqual(call(self.data)[0], 503)
            self.assertEqual(call(self.data)[0], 409)
            transport.assert_called_once()
            self.assertEqual(transport.call_args.args[0][-1]['params']['arguments'], self.data)

    def test_abort_transport_kills_only_the_pending_private_child(self):
        server, client = socket.socketpair()
        launch = subprocess.Popen
        children = []
        def substitute(command, **opts):
            self.assertEqual(command[-1], '--coaching')
            self.assertEqual(opts['env'], route.environment(self.data))
            child = launch([sys.executable,'-IB','-c','import time;time.sleep(5)'], **opts)
            children.append(child)
            return child
        with server, client, patch.object(local.subprocess,'Popen',side_effect=substitute):
            close = threading.Timer(.18, client.close)
            close.start()
            try:
                with self.assertRaises(local.Cancelled):
                    local.dispatch(self.data, server, mcp.VERSION)
            finally:
                close.join()
            self.assertEqual(len(children), 1)
            self.assertIsNotNone(children[0].poll())


class Sandbox(unittest.TestCase):
    def test_faktor_report_discrepancy_then_none(self):
        cases = [dict(input='38 24', expected='875'), dict(input='2 3', expected='5'), dict(input='1 2', expected='2')]
        p = personal.Personal()
        suite = p.save('faktor', cases, None)['suite']
        for expression in ('a*i', 'a*(i-1)+1'):
            code = '#include <iostream>\nint main(){int a,i;std::cin>>a>>i;std::cout<<'+expression+';}'
            revision = dict(id=str(uuid.uuid4()), sha256=hashlib.sha256(code.encode()).hexdigest(), code=code)
            result = p.evaluate('faktor', revision, suite)
            self.assertEqual(result['sha256'], revision['sha256'])
            self.assertEqual(result['revisionId'], revision['id'])
            self.assertEqual(result['suite'], suite)
            # The parent invokes only existing Bubblewrap evaluation. Node is
            # used solely to read the returned evidence through the shipped UI.
            js = """const {describe}=require('./vscode/reproduce015');
            const [run,cases,src]=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            process.stdout.write(describe('faktor',run,cases,src));"""
            text = subprocess.run(['node','-e',js],cwd=ROOT, text=True, check=True, capture_output=True,
                                  input=json.dumps([result,cases,code])).stdout
            print('Synthetic sandbox ·', revision['sha256'], '\n'+text)
            if expression == 'a*i':
                self.assertIn('Input · 2 3', text)
                self.assertIn('Expected · 5', text)
                self.assertIn('Observed · 6', text)
            else:
                self.assertIn('No local reproducer', text)


if __name__ == '__main__':
    unittest.main(verbosity=2)
