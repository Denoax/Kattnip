import os,json,uuid,sys
sys.path.insert(0,'/src')
from pathlib import Path
from engine.pairing import Pairing
p=Path('/tmp/p');p.mkdir(mode=0o700);(p/'brave.id').write_text('a'*32)
h=Pairing(p); b=h.browser
origin=h.origin;session='B'*43
_,ready=b(origin,{'action':'ready','nonce':str(uuid.uuid4()),'protocol':18},None)
_,code=h.host('issue',session)
_,redeemed=b(origin,{'action':'redeem','code':code['code'],'ready':ready['ready']},None)
br=redeemed['session']
profile=dict(username='alfa',name='Alfa',at='2026-12-15T15:00:00Z',verified=True,coverage='partial',url='https://open.kattis.com/users/alfa')
desktop=dict(open=None,failed=None,profile=profile,model=None)
def panel():
 return h.panel({'action':'state'},br)[1]['profile']
def advertise():
 return h.host('state',session,desktop)[1]
advertise()
assert panel()==profile
assert b(origin,{'action':'unshare'},br)[0]==200
assert panel()==None
response=advertise()
assert response['account']=='unshare'
print('unshare, first stale incoming heartbeat restores profile:',panel()==profile)
response=advertise()
print('unshare lost on dropped first response:',response['account']==False and panel()==profile)
