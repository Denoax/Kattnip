"""Offline adapter for the Code broker test. No HTTP listener or model."""
import json
import socket
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import models020 as service, statement018 as lesson

def run(request):
    route = request["route"]
    assert service.valid(route, route["model"])
    link = SimpleNamespace(lock=threading.RLock(), route=route, remote=None, remote_reply=None,
                           inference=None, authenticated=lambda token: token == "synthetic",
                           answered=[], clock=time.monotonic, _expire=lambda now: None, advertisement=route)
    payload = request.get("payload")
    if payload and payload["op"] != "reply":
        return service.handle(link, payload)
    data = dict(id=request["id"], slug="autori", passage="The input contains at most 5 letters.",
                question="Could I use 6?", generation=request.get("expected",route["generation"]))
    a,b = socket.socketpair()
    with a,b:
        result = []
        job = threading.Thread(target=lambda:result.append(lesson.explain(link, "synthetic", data, a)))
        job.start()
        try:
            until = time.monotonic() + 2
            while not link.remote and job.is_alive() and time.monotonic()<until:
                time.sleep(.002)
            if payload:
                service.handle(link,payload)
                job.join(2)
                assert link.remote_reply is None and link.remote is None
            if result:
                status,value = result[0]
                return dict(status=status,value=value)
            assert link.remote
            return dict(link.remote)
        finally:
            if link.inference:
                link.inference[1].set()
            job.join(2)

if __name__ == "__main__":
    print(json.dumps(run(json.load(sys.stdin))))
