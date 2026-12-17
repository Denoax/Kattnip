"""Fixed tutoring regressions. No model, account or external communication."""
from pathlib import Path
from unittest.mock import patch
import sys,tempfile,subprocess,json,re
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine import statement018 as q
class Canned:
    """Do not create any sockets. Pass a well-shaped neutral fixture to the real quiz postprocessor."""
    status=200
    def request(self,*args): pass
    def getresponse(self): return self
    def close(self): pass
    def read(self,_):
        response={'a_steps':['Consider the given rule.', 'Try a small example.']}
        for key in ('b_prediction','c_retry','d_transfer'):
            response[key]=dict(zip(q.SCHEMA['properties'][key]['required'],[key+'?',['a','b','c'],1,'Example.'],strict=True))
        return json.dumps(dict(model=q.local.MODEL,done_reason='stop',message=dict(role='assistant',content=json.dumps(response)))).encode()

def evaluate(passage):
    with patch.object(q.coach_route,'hosted_configured',return_value=False),patch.object(q.local,'_verified'),patch.object(q.http.client,'HTTPConnection',return_value=Canned()):
        result=q.generate(passage,'What does this mean?',lambda:False)
    if result.get('clarify'): return None
    return result['question']
cases=[('0',0),('1',1),('two',2),('9',9),('10',10),('10000',10000),('10,000',10000),('10 000',10000),('10\u202f000',10000),('1,234',1234),('1,000,000',1000000),('one hundred',100),('two thousand',2000),('10⁵',100000),('10^5',100000),('2.5',2.5),('10 million',10000000),('10³',1000),('2 × 10⁵',200000)]
print("Upper bounds. Synthetic inputs. The provider always returns a neutral question. DEFER means that no override was observed.")
summary={}
for raw,n in cases:
    reply=evaluate('Use at most '+raw+' items.') or ''
    m=re.match('With at most ([0-9]+) allowed',reply)
    result='DEFER' if not m else 'SAME' if int(m[1])==n else 'CHANGED'
    summary[result]=summary.get(result,0)+1
    print(result,repr(raw),'intended',n,'override',m[1] if m else 'none')
print(summary)
assert summary == {'SAME':18,'DEFER':1}
for ambiguous in ['You may not use at most 3 slots.', 'Use at most 4 slots or at most 5 items.',
                  'Use at most 1,23 items.', 'Use at most 2/3 items.', 'Choose at most 2 kg.',
                  'At most 2^3 items per hour.', 'Use at most 2 items, except on Sundays.']:
    assert evaluate(ambiguous) is None
for n in [0,1,2,1000000000]:
    data=q.bounded_lesson({},n,'slots')
    assert [x['bound'] for x in [data, data['retry'], data['transfer']]]==[n,max(0,n-1),n+3]
    for quiz in [data,data['retry'],data['transfer']]:
        amount=int(re.search(r'does (\d+) fit',quiz['question'])[1])
        assert quiz['choices'][quiz['answer']]==('Yes' if amount<=quiz['bound'] else 'No')
print('PASS negations, double limits, malformed numbers and units deferred. Zero and large diagrams agree.')

source="""#include <iostream>
using namespace std;
int main(){
  int score, count=0;
  const int cutoff = 9;
  cin >> score;
  if (score > cutoff) ++count;
  if (score == cutoff) ++count;
  cout << count;
}"""
print(subprocess.check_output(['g++','--version'],text=True).splitlines()[0])
with tempfile.TemporaryDirectory() as td:
    reverse=source.replace('if (score > cutoff) ++count;','@').replace('if (score == cutoff) ++count;','if (score > cutoff) ++count;').replace('@','if (score == cutoff) ++count;')
    for name,body in [('original',source),('braces',source.replace('++count;', '{ ++count; }')),('reverse',reverse),('broadened',source.replace('score > cutoff','score >= cutoff')),('missing equality',source.replace('if (score == cutoff) ++count;', ''))]:
        exe=Path(td)/'test'
        subprocess.run(['g++','-std=c++23','-O2','-x','c++','-','-o',str(exe)],input=body,text=True,check=True)
        numbers=list(range(-10,31))
        actual={x:int(subprocess.check_output([str(exe)],input=str(x)+'\n',text=True,timeout=2)) for x in numbers}
        different=[x for x,y in actual.items() if y!=int(x>=9)]
        assert different==([] if name in ('original','braces','reverse') else [9])
        print(name,'tested' ,len(numbers),'at [8,9,10]',[actual[x] for x in (8,9,10)],'failing inputs',different)

# Separate an actual one-shot worker's lifetime from a deliberately slow
# fixture provider. Neither side is a model, an account, or a measurement of GPU work.
import socket,threading,time
from engine import coach_local
start=time.monotonic()
times={}
children=[]
launch=subprocess.Popen
server,client=socket.socketpair()
provider,worker=socket.socketpair()

def measured_worker(command,**opts):
    source="""import os,sys
fd=int(sys.argv[1])
os.write(fd,b'ready')
os.read(fd,1)
"""
    child=launch([sys.executable,'-IB','-c',source,str(worker.fileno())],pass_fds=[worker.fileno()],**opts)
    children.append(child)
    return child

def slow_provider():
    provider.settimeout(3)
    try:
        if provider.recv(5)!=b'ready':
            return
        times['cancel']=time.monotonic()-start
        client.close()
        time.sleep(.4)
        times['provider finished']=time.monotonic()-start
        try:
            provider.send(b'x')
        except BrokenPipeError:
            times['provider reply discarded']=True
    finally:
        client.close()

with server,client,provider,worker,patch.object(coach_local.subprocess,'Popen',side_effect=measured_worker):
    task=threading.Thread(target=slow_provider)
    task.start()
    try:
        coach_local._exchange([{'params':{'arguments':{}}}],server)
        raise AssertionError('Expected cancellation')
    except coach_local.Cancelled:
        assert len(children)==1 and children[0].poll() is not None
        times['worker stopped']=time.monotonic()-start
    finally:
        worker.close()
        task.join()
assert times['cancel']<=times['worker stopped']<times['provider finished'] and times['provider reply discarded']
print('PASS S07 cancellation (seconds, simulated provider)',times)

for phrase in ['Print any single line except the string "AB".',
               'Read the string "AB" and print the reversed string on one line.',
               'Print a single line containing the string "AB" followed by a period.',
               'Never emit the string "AX" on one line.']:
    assert evaluate(phrase) is None
assert evaluate('Print a single line containing the string "AB".')=='Which single line matches the exact string?'
print('H6 plain quoted output only, four exclusions abstained')
distributions=[set() for _ in range(3)]
patterns=set()
for n in [0,1,2,3,4,7,9,10,23,47,100,100000,1000000000]:
    for noun in ('items','slots','tickets'):
        lesson=q.bounded_lesson({},n,noun)
        assert lesson==q.bounded_lesson({},n,noun)
        pattern=[]
        for i,item in enumerate([lesson,lesson['retry'],lesson['transfer']]):
            count=int(re.search(r'does (\d+) fit',item['question'])[1])
            answer=item['choices'][item['answer']]
            assert answer==('Yes' if count<=item['bound'] else 'No')
            distributions[i].add((item['answer'],answer))
            pattern.append(item['answer'])
        patterns.add(tuple(pattern))
assert all(len(d)==6 for d in distributions), distributions
assert len(patterns)>1
assert '10' in q.bounded_lesson({},9,'slots','Does 10 fit?')['steps'][0]
print('H7 all 39 limits preserved. Both answers in each slot and phase. Correct positions',sorted(patterns))

# Regression for a changed subject after a numeric question.
follow = 'Use at most 73 slots.'
def shifted(question, step):
    raw=json.loads(json.loads(Canned().read(65536))['message']['content'])
    raw['a_steps'][0]=step
    return q.interpret(raw,follow,question)
cost='Checking one count against the limit takes constant time.'
assert shifted('Does 74 fit?',cost)['steps'][0].startswith('74 slots exceed')
answer=shifted('What is the time cost of checking this limit?',cost)
assert answer['steps'][0]==cost and answer['bound']==73
assert 'constant time' in shifted('Cost of the comparison?', 'The limit is 73.')['steps'][0]
assert 'constant time' in shifted('What is the time cost of checking this limit?', 'This takes linear time.')['steps'][0]
assert 'alone' in shifted('What is the complexity of the algorithm?',cost)['steps'][0]
print('PASS H5 distinct follow-up on cost, contradiction control and original 73 exercise')
