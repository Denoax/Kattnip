"""Transient native model requests. No keys, endpoints or account data in the protocol."""
import json
import re
import time

from . import coach_local as local, coach_route as coach

PROVIDERS = dict(ollama="ollama-loopback", openai="openai-responses", anthropic="anthropic-messages",
                 gemini="gemini-api", **{"gemini-oauth":"gemini-oauth"})


FAILURES = frozenset(("cancelled","expired","limited","quota","unsupported","invalid","model","policy","offline","unavailable","disconnected"))


class ProviderFailure(Exception):
    """Only the fixed reason code crosses from Code to the browser."""


def valid(route, model):
    return bool(isinstance(route,dict) and set(route)=={"provider","model","generation","local","standard"}
                and isinstance(model,str) and model==route["model"]
                and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,119}",model)
                and not re.match(r"(?:sk-|gh[pousr]_|github_pat_)",model,re.I)
                and isinstance(route["provider"],str) and route["provider"] in PROVIDERS
                and isinstance(route["generation"],str) and re.fullmatch(r"[0-9a-f]{32}",route["generation"])
                and route["local"] is (route["provider"]=="ollama")
                and route["standard"] is (route["local"] and model==local.MODEL))


def passage(link, job, data, route, system, schema, aborted):
    with link.lock:
        if aborted() or link.route!=route:
            raise local.Cancelled()
        if any(coach.PRIVATE.search(data[k]) for k in ("question","passage")):
            raise ValueError()
        content = {k:data[k] for k in ("slug","passage","question")}
        link.remote=dict(id=job[0], generation=route["generation"], system=system,
                         prompt=json.dumps(content,ensure_ascii=False),schema=schema)
    deadline=time.monotonic()+145
    while not job[1].wait(.08) and time.monotonic()<deadline:
        with link.lock:
            if aborted() or link.route!=route:
                raise local.Cancelled()
            if isinstance(link.remote_reply,ProviderFailure):
                raise link.remote_reply
            if link.remote_reply is not None:
                return link.remote_reply
    raise local.Cancelled()


def handle(link, body):
    with link.lock:
        r=link.route
        if not r or r["standard"] or body["generation"]!=r["generation"]:
            raise ValueError()
        if body.get("op")=="reply":
            if not link.remote or body["id"]!=link.remote["id"] or link.remote_reply is not None:
                raise ValueError()
            if set(body)=={"op","id","generation","failure"} and isinstance(body["failure"],str) and body["failure"] in FAILURES:
                link.remote_reply=ProviderFailure(body["failure"])
            elif (set(body)=={"op","id","generation","answer"} and isinstance(body["answer"],dict)
                    and len(json.dumps(body["answer"]))<=65536):
                link.remote_reply=body["answer"]
            else:
                raise ValueError()
            link.remote=None
            return {"received":True}
        info=dict(r,enabled=True,models=[dict(model=r["model"],efforts=[])],endpoint=PROVIDERS[r["provider"]])
        data=coach.approved(body["data"],native=info)
        code=data["code"]
        full=data["version"]==17
        if body["op"]=="plan":
            if full:
                return dict(system=coach.tutor_prompt(code),prompt=coach.tutor_content(data),schema=coach.tutor_schema(code))
            system=(coach.GUIDE+coach.DIRECTIONS[data["operation"]]+" End with one short experiment as a question. "
                    "Line is the most relevant 1-based line in code only or 0 if uncertain.")
            return dict(system=system,prompt=json.dumps({k:data[k] for k in local.SCOPE if data[k]},ensure_ascii=False),
                        schema=coach.schema_for(code))
        if body["op"]!="validate" or not isinstance(body["answer"],dict):
            raise ValueError()
        raw=body["answer"]
        if full:
            keys=coach.tutor_keys(code)
            if set(keys)!=set(raw):raise ValueError()
            result=coach.tutor_result({field:raw[key] for key,field in keys.items()},code)
        else:
            result=coach.clean(raw,code)
        return dict(result,**{k:data[k] for k in coach.CORRELATION})
