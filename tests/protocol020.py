"""Private, offline authority and expiry checks. No workstation services or data."""
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import sys
import tempfile
from threading import Thread
from uuid import uuid4

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine.bridge import Bridge, HOST, WEB, VERSION
from engine.pairing import Pairing
from serve import App

ORIGIN="chrome-extension://"+"a"*32
OTHER="chrome-extension://"+"b"*32
A,B="synthetic-a","synthetic-b"
EMPTY=dict(open=None,model=None,profile=None,failed=None)


def new():
    return secrets.token_urlsafe(32)


def ready():
    return dict(action="ready",protocol=18,nonce=str(uuid4()))


def invitation(pair,issuer):
    request=ready()
    st,ack=pair.browser(ORIGIN,request,"")
    assert st==200 and ack["nonce"]==request["nonce"] and ack["protocol"]==18
    st,waiting=pair.host("issue",issuer)
    assert st==200 and waiting["state"]=="waiting" and waiting["ms"]==60000
    return dict(action="redeem",ready=ack["ready"],code=waiting["code"])


def direct(data):
    now=0
    issuer,other=new(),new()
    pair=Pairing(data,lambda:now)
    assert pair.host("issue",issuer)==(200,{"state":"brave"})
    request=ready()
    assert pair.browser(OTHER,request,"")[0]==403
    assert pair.browser(ORIGIN,dict(request,protocol=17),"")[0]==400
    assert pair.browser(ORIGIN,dict(request,nonce="wrong"),"")[0]==400
    slot=pair.browser(ORIGIN,request,"")[1]
    assert slot["ms"]==120000 and slot["state"]=="ready"
    assert pair.browser(ORIGIN,request,"")[1]["ready"]==slot["ready"]
    assert pair.browser(ORIGIN,ready(),"")[0]==409
    assert pair.panel({"action":"state"},slot["ready"])[0]==401
    assert pair.browser(ORIGIN,{"action":"account"},slot["ready"])[0]==401
    assert pair.browser(ORIGIN,dict(action="withdraw",ready=new()),"")[0]==410
    assert pair.browser(ORIGIN,dict(action="withdraw",ready=slot["ready"]),"")[0]==200
    assert pair.host("issue",issuer)[1]=={"state":"brave"}
    pair.browser(ORIGIN,ready(),"")
    now+=121
    assert pair.host("issue",issuer)[1]=={"state":"brave"}
    print("PASS B01–02 locked first stage, wrong origin/version/nonce, competing readiness, no readiness scopes, withdrawal, expiry")
    token=invitation(pair,issuer)
    assert pair.host("new",other)[1]["state"]=="other"
    assert pair.browser(OTHER,token,"")[0]==403
    assert pair.browser(ORIGIN,dict(token,ready=new()),"")[0]==410
    assert Pairing(data).browser(ORIGIN,token,"")[0]==410
    pair.host("cancel",issuer)
    assert pair.browser(ORIGIN,token,"")[0]==410
    token=invitation(pair,issuer)
    for _ in range(5):
        now+=10
        assert pair.host("state",issuer)[1]["state"]=="waiting"
    now+=10
    assert pair.browser(ORIGIN,token,"")[0]==410
    now+=61
    token=invitation(pair,issuer)
    wrong=dict(token,code=str((int(token["code"])+1)%100000000).zfill(8))
    assert [pair.browser(ORIGIN,wrong,"")[0] for _ in range(5)]==[400]*4+[429]
    assert pair.browser(ORIGIN,token,"")[0]==429
    pair.host("cancel",issuer)
    token=invitation(pair,issuer)
    status,grants=pair.browser(ORIGIN,token,"")
    assert status==200 and set(grants)=={"session","receipt"}
    assert pair.browser(ORIGIN,token,"")[0]>=400
    assert pair.panel({"action":"state"},grants["receipt"])[0]==401
    assert pair.host("state",other,EMPTY)[1]["state"]=="other"
    pair.browser(ORIGIN,dict(action="restart",receipt=new()),"")
    assert pair.authenticated(grants["session"])
    pair.browser(ORIGIN,dict(action="restart",receipt=grants["receipt"]),"")
    assert not pair.authenticated(grants["session"])
    print("PASS B03 single use, wrong redeemer and issuer, 60-second expiry, five-attempt lockout, cancel, restart and one-purpose receipt")

    token=invitation(pair,issuer)
    auth=pair.browser(ORIGIN,token,"")[1]["session"]
    def request(body):
        return pair.panel(body,auth)
    def command(slug):
        return dict(action="open",slug=slug,id=str(uuid4()),follow=False)
    def publish(slug=None,failed=None):
        return pair.host("state",issuer,dict(EMPTY,open=slug,failed=failed))[1]["request"]
    state={"action":"state"}
    assert request(command(A))[0]==409
    publish()
    a,b,c=command(A),command(B),command(A)
    assert request(a)[1]["state"]=="pending"
    assert request(a)[1]["state"]=="pending"
    assert request(dict(a,slug=B))[0]==409
    assert publish()["id"]==a["id"] and request(state)[1]["open"] is None
    assert request(b)[1]["state"]=="pending" and publish()["id"]==b["id"]
    assert request(c)[1]["state"]=="pending" and publish()["id"]==c["id"]
    assert request(a)[0]==409 and request(b)[0]==409
    assert request(dict(action="cancel",id=a["id"]))[0]==200
    assert publish()["id"]==c["id"]
    assert publish(A) is None and request(state)[1]["open"]==A
    assert request(command(A))[1]["state"]=="open"
    publish(None)
    assert request(state)[1]["open"] is None
    launch=command(A)
    request(launch)
    assert not publish(None,launch["id"])
    assert request(launch)[0]==409
    delayed=command(B)
    request(delayed)
    now+=9
    assert publish()["id"]==delayed["id"]
    now+=6
    assert not publish()
    assert request(delayed)[0]==409
    assert request(dict(command(A),slug="../private"))[0]==400
    assert request(dict(command(A),follow="yes"))[0]==400
    assert request(dict(command(A),source="not allowed"))[0]==400
    publish(A)
    now+=13
    assert not request(state)[1]["online"]
    assert pair.host("state",other,EMPTY)[1]["state"]=="other"
    assert not request(state)[1]["online"]
    publish()
    assert request(state)[1]["online"]
    pair.host("close",issuer)
    assert request(state)[0]==401
    print("PASS W06–07 pending ≠ acknowledgment, coalescing, delayed A→B→A, canceled IDs, close, failure, owner expiry, competing window, explicit owner close")


def interrupted(data):
    from types import SimpleNamespace
    from unittest.mock import patch
    from engine import reader016
    for cause in ("read", "commit", "already-open", "same-target", "lease", "expiry", "reconnect", "generation", "retry"):
        now=0
        bridge=Bridge(data)
        bridge.protected=True
        pair=bridge.pairing=Pairing(data,lambda:now)
        owner=new()
        request=dict(action="open",slug=B,id=str(uuid4()),follow=True)
        def connect():
            token=pair.browser(ORIGIN,invitation(pair,owner),"")[1]["session"]
            view=pair.host("state",owner,dict(EMPTY,open=A,completed=None))[1]
            handler=SimpleNamespace(headers={"Kattnip-Window":view["ownerKey"]})
            assert pair.panel(request,token)[1]["state"]=="pending"
            return token,handler
        before=bridge._run("get_state",{})
        selected=bridge._run("select_problem",dict(base=before["generation"],url="https://open.kattis.com/problems/"+A))
        token,handler=connect()
        def stage(name):
            return bridge.handoff(handler,dict(stage=name,base=selected["generation"],id=request["id"],slug=B,hash="fixture"))
        def cancel(job):
            assert pair.panel(dict(action="cancel",id=job["id"]),token)[0]==200
        def read(slug,base,current):
            if cause=="read":cancel(request)
            return {"hash":"fixture"}
        with patch.object(reader016.SOURCE,"load",read):
            try:
                stage("read")
                if cause=="commit":cancel(request)
                if cause=="already-open":
                    assert pair.panel(dict(request,id=str(uuid4()),slug=A),token)[1]["state"]=="open"
                if cause=="same-target":
                    second=dict(request,id=str(uuid4()))
                    assert pair.panel(second,token)[1]["state"]=="pending"
                    cancel(second)
                if cause=="lease":now+=13
                if cause=="expiry":
                    now+=9
                    pair.host("state",owner,dict(EMPTY,open=A,completed=None))
                    now+=6
                if cause=="reconnect":
                    pair.host("disconnect",owner)
                    token,handler=connect()
                if cause=="generation":
                    bridge._run("push_revision",dict(base=selected["generation"],url=selected["problem"]["url"],code="int main(){}"))
                if cause=="retry":
                    cancel(request)
                    request=dict(request,id=str(uuid4()))
                    assert pair.panel(request,token)[1]["state"]=="pending"
                    stage("read")
                stage("commit")
            except RuntimeError:
                assert cause!="retry"
        assert bridge._run("get_state",{})["problem"]["slug"]==(B if cause=="retry" else A),cause
    print("PASS B6 staged read, late commit, A → B → A, same-target cancellation, lease, expiry, reconnect, generation and retry")


def http(data):
    with ThreadingHTTPServer(("127.0.0.1",0),App) as server:
        server.bridge=Bridge(data)
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            checks(server,data)
        finally:
            server.shutdown()
            thread.join()


def checks(server,data):
    secret=(data/"bridge.token").read_text().strip()
    native={"Authorization":"Bearer "+secret}
    user={"Origin":ORIGIN}
    web={"Origin":WEB,"X-Kattis-Web":"1","Sec-Fetch-Site":"same-origin"}
    marker="synthetic-private-"+new()
    def post(headers,path,body,expect=200):
        h={"Host":HOST,"Content-Type":"application/json","Accept":"application/json, text/event-stream",
           "MCP-Protocol-Version":VERSION,**headers}
        with closing(HTTPConnection(*server.server_address,timeout=4)) as connection:
            connection.request("POST",path,json.dumps(body),h)
            response=connection.getresponse()
            payload=response.read()
            assert response.status==expect,(path,expect,response.status)
            assert response.getheader("Cache-Control")=="no-store"
            if headers!=native:
                assert marker.encode() not in payload and secret.encode() not in payload
                assert marker not in str(response.headers)
            return json.loads(payload) if payload else None
    def rpc(name,**args):
        return dict(jsonrpc="2.0",id=1,method="tools/call",params=dict(name=name,arguments=args))
    def desktop(name,**args):
        result=post(native,"/mcp",rpc(name,**args))["result"]
        assert not result["isError"]
        return result["structuredContent"]
    url="https://open.kattis.com/problems/"+A
    post(native,"/mcp",rpc("get_state"),403)
    post(native,"/api/handoff",{},403)
    unauth=dict(native)
    issuer=new()
    assert post(native,"/pair",dict(action="issue",issuer=issuer))==dict(state="brave")
    post(web,"/pair",ready(),403)
    post({"Origin":OTHER},"/pair",ready(),403)
    ack=post(user,"/pair",ready())
    unpaired=dict(user,Authorization="Bearer "+ack["ready"])
    for route in ("/api/panel","/api/statement"):post(unpaired,route,{"action":"state"},401)
    invite=post(native,"/pair",dict(action="issue",issuer=issuer))
    redeem=dict(action="redeem",code=invite["code"],ready=ack["ready"])
    post(user,"/pair",dict(redeem,ready=new()),410)
    result=post(user,"/pair",redeem)
    browser=dict(user,Authorization="Bearer "+result["session"])
    session=post(native,"/pair",dict(action="state",issuer=issuer,desktop=EMPTY))
    assert session["state"]=="paired" and "ownerKey" not in result
    post(unauth,"/mcp",rpc("get_state"),403)
    native["Kattnip-Window"]=session["ownerKey"]
    base=desktop("get_state")["generation"]
    base=desktop("select_problem",url=url,base=base)["generation"]
    desktop("push_revision",url=url,base=base,code=marker)
    snapshot=desktop("get_state")
    assert marker in str(snapshot)
    for slug in ("boundary-beacon","relay-windows","workshop-grants"):
        post(native,"/mcp",rpc("select_problem",base=snapshot["generation"],url=WEB+"/practice/"+slug),403)
        assert desktop("get_state")==snapshot
    for path in ("/practice","/practice/boundary-beacon","/review/example","/history","/workspace","/editor","/?kattis=hello"):
        with closing(HTTPConnection(*server.server_address,timeout=4)) as connection:
            connection.request("GET",path,headers={"Host":HOST})
            res=connection.getresponse()
            assert res.status==303 and res.getheader("Location")=="/",(path,res.status)
            assert marker.encode() not in res.read()
    print("PASS M8 three built-in MCP selections denied to paired editor and seven retired routes returned to root")

    state=post(browser,"/api/panel",dict(action="state"))
    assert state==dict(open=None,profile=None,model=None,online=True,protocol=18)
    for auth in (browser,web,unpaired,dict(native,Origin=ORIGIN),dict(native,Origin=WEB)):
        for call in (rpc("get_state"),rpc("get_state",since=base),rpc("push_revision",base=snapshot["generation"],url=url,code="replacement"),
                     rpc("select_problem",url=url,base=base),dict(jsonrpc="2.0",method="notifications/initialized")):
            post(auth,"/mcp",call,403)
        for suffix in ("display","practice-cases","private-reader","practice-reader","session","selection",
                       "selection-status","coach","draft-samples","evaluate","provider"):
            post(auth,"/api/"+suffix,{},403)
    post({"Authorization":browser["Authorization"]},"/mcp",rpc("get_state"),401)
    for body in [dict(action="get_state"),dict(action="push_revision",code="replace"),dict(action="state",url=url)]:
        post(browser,"/api/panel",body,400)
    post(browser,"/pair",dict(action="disconnect"))
    post(browser,"/api/panel",dict(action="state"),401)
    post(native,"/mcp",rpc("get_state"),403)
    print("PASS W04 actual loopback, protected synthetic revision unchanged, 25 denied MCP reads/writes/notifications, 55 rejected legacy API calls, denied origin-less browser token, projection and revocation")


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as t:
        data=Path(t)
        (data/"brave.id").write_text(ORIGIN.split("//")[-1])
        (data/"brave.id").chmod(0o600)
        direct(data)
        interrupted(data)
        http(data)
