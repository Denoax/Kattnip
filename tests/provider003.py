"""Offline protocol and adapter tests. Does not access any API."""
import json
import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine import coach_mcp as c

body = {"slug":"relay-windows","snippet":"int x=0;"}
frames = [
    {"id":1,"method":"initialize","params":{"protocolVersion":c.VERSION,"capabilities":{},"clientInfo":{"name":"test","version":"1"}}},
    {"method":"notifications/initialized"},
    {"id":2,"method":"tools/list"},
    {"id":3,"method":"tools/call","params":{"name":"explain_selection","arguments":body}},
    {"id":4,"method":"tools/call","params":{"name":"unknown","arguments":body}},
]
raw="".join(json.dumps({"jsonrpc":"2.0",**m})+"\n" for m in frames)
test=subprocess.run([sys.executable,"-IB",c.__file__],input=raw,text=True,env={},capture_output=True,check=True)
init,listing,disabled,unknown=map(json.loads,test.stdout.splitlines())
assert init["result"]["protocolVersion"]==c.VERSION
assert listing["result"]["tools"]==[c.TOOL]
assert disabled["result"]["isError"] and "error" in unknown
print("Real stdio subprocess passed initialization, list, disabled tool and unsupported call.")
for provider,host,path,reply in (
    ("openai","api.openai.com","/v1/responses",{"output":[{"type":"message","content":[{"type":"output_text","text":"explanation"}]}]}),
    ("anthropic","api.anthropic.com","/v1/messages",{"content":[{"type":"text","text":"explanation"}]})):
    with patch.dict(os.environ,{"KE_PROVIDER":provider,"KE_MODEL":"test","KE_API_KEY":"unused-test-only"},clear=True),\
         patch.object(c.http.client,"HTTPSConnection") as conn:
        response=conn.return_value.getresponse.return_value
        response.status=200
        response.read.return_value=json.dumps(reply).encode()
        assert c.infer(body)=="explanation"
        assert conn.call_args.args[0]==host
        method,dest,payload,headers=conn.return_value.request.call_args.args
        assert (method,dest)==("POST",path)
        assert "unused-test-only" not in payload
        obj=json.loads(payload)
        assert json.loads(obj["input"] if provider=="openai" else obj["messages"][0]["content"])==body
        if provider=="openai": assert obj["store"] is False
        for item in (dict(body,slug="hello"),dict(body,snippet="x"*1601),dict(body,extra="more")):
            try: c.infer(item)
            except ValueError: pass
            else: raise AssertionError("invalid payload accepted")
        assert conn.call_count==1
        response.status=429
        try: c.infer(body)
        except ValueError: pass
        else: raise AssertionError("error accepted")
        print(provider,"mock HTTP adapter payload, response, bad inputs and 429 passed.")
print("PASS. No live provider requests.")
