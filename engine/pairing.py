"""One issuing VS Code host, one registered side panel, one local hub boot.

Invitations and browser credentials live only in this instance. Each window
holds an unpredictable issuer ID, in addition to the host's normal bearer.
"""
from collections import deque
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
import stat
import threading
import time


UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,79}")


def registered(data):
    """An installer records the exact unpacked extension ID before startup."""
    directory = Path(data).absolute()
    try:
        info = directory.lstat()
        if (directory.resolve() != directory or info.st_uid != os.getuid()
                or not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077):
            return None
        fd = os.open(directory / "brave.id", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_nlink != 1 or info.st_mode & 0o077):
                return None
            key = f.read(34)
            if re.fullmatch(rb"[a-p]{32}\n?", key):
                return "chrome-extension://" + key.decode("ascii").strip()
    except (OSError, RuntimeError):
        pass
    return None


def valid_id(text):
    return isinstance(text, str) and bool(re.fullmatch(r"[a-zA-Z0-9_-]{43}", text))


def denied(status, reason):
    return status, {"error": reason}


class Pairing:
    def __init__(self, data, clock=time.monotonic):
        self.origin = registered(data)
        self.lock = threading.RLock()
        self.clock = clock
        self._key = secrets.token_bytes(32)
        self.issues, self.guesses = deque(), deque()
        self.owner = None
        self._reset()

    def _reset(self):
        self.verifier = self.session = self.receipt = None
        self.reader_version = None
        self.account = False
        self.setup = None
        self.consumed_setup = None
        self.revoked=False
        self.owner_key = None
        self.browser_until = 0
        self.route = None
        self.ready = self.nonce = None
        self.ready_end = 0
        self._clear_desktop()
        self._expiry_reset()

    def _clear_desktop(self):
        self.advertisement = self.pending = self.result = None
        self.model_picker = False
        self.remote = self.remote_reply = self.route = None
        self.answered = deque(maxlen=64)
        if getattr(self, 'inference', None):
            self.inference[1].set()
        self.inference = None

    def _expiry_reset(self):
        self.end = self.lease = self.failures = 0
        self.owner = self.last_owner = self.reason = None

    def _digest(self, text):
        return hmac.digest(self._key, text.encode("ascii"), hashlib.sha256)

    def _retire(self, reason):
        self.verifier = None
        self.reason = reason

    def permits(self, key):
        with self.lock:
            self._expire(self.clock())
            return bool(self.owner and self.session and self.owner_key and valid_id(key)
                        and hmac.compare_digest(key, self.owner_key))

    def _expire(self, now):
        if self.session and self.browser_until and now >= self.browser_until:
            self._reset()
            self.reason = 'restarted' 
        if self.ready and now >= self.ready_end:
            self.ready = self.nonce = None
            if self.verifier:
                self._retire("expired")
        if self.result and now >= self.result["until"]:
            self.result = None
        if self.pending and now >= self.pending["until"]:
            self.answered.append(self.pending["id"])
            self.pending = None
        if self.verifier and now >= self.end:
            self._retire("expired")
        if self.owner and now >= self.lease:
            self.owner = self.owner_key = None
            self._clear_desktop()
            if self.verifier:
                self._retire("closed")
        for queue in (self.issues, self.guesses):
            while queue and queue[0] <= now - 60:
                queue.popleft()

    def authenticated(self, auth):
        with self.lock:
            return bool(self.session and valid_id(auth) and
                        hmac.compare_digest(self._digest(auth), self.session))

    def panel(self, body, bearer):
        with self.lock:
            now = self.clock()
            self._expire(now)
            if not self.authenticated(bearer):
                return denied(401, "stale")
            self.browser_until = now+155
            view = self.advertisement
            if body == {"action": "state"}:
                state = dict(protocol=18, online=bool(view), open=view and view["open"],
                             profile=view and view["profile"], model=view and view["model"])
                if self.setup and self.setup[2]>now:
                    state["setup"]={"id":self.setup[0],"step":self.setup[1]}
                if view and self.route:state["route"]={k:self.route[k] for k in ("provider","model","local","generation")}
                if self.result:
                    state["handoff"] = {k: self.result[k] for k in ("id", "slug", "state")}
                return 200, state
            ident = body.get("id")
            if not isinstance(ident, str) or not UUID.fullmatch(ident):
                return denied(400, "invalid")
            if body.get("action") == "cancel":
                if self.result and self.result["id"] == ident:
                    self.result = None
                if self.pending and self.pending["id"] == ident:
                    self.pending = None
                self.answered.append(ident)
                return 200, {"state": "cancelled", "id": ident}
            slug = body.get("slug")
            if (set(body) != {"action", "id", "slug", "follow"} or body["action"] != "open" or
                    type(body["follow"]) is not bool or not isinstance(slug, str) or not SLUG.fullmatch(slug)):
                return denied(400, "invalid")
            if not view:
                return denied(409, "offline")
            if ident in self.answered:
                return denied(409, "stale")
            # Only the same operation is a retransmission. A fresh request
            # supersedes the old one even when its target is already visible.
            if self.pending:
                if self.pending["id"] == ident:
                    if self.pending["slug"] != slug or self.pending["follow"] != body["follow"]:
                        return denied(409, "stale")
                    return 200, dict(id=ident, state="pending")
                self.answered.append(self.pending["id"])
                self.pending = None
            if view["open"] == slug:
                self.result = dict(id=ident, slug=slug, state="open", until=now+15)
                self.answered.append(ident)
                return 200, dict(id=ident, state="open")
            self.result = None
            self.pending = dict(id=ident, slug=slug, follow=body["follow"], until=now+14)
            return 200, dict(id=ident, state="pending")

    def _advertise(self, desktop):
        from .practice017 import visible
        from .coach_local import MODEL
        if desktop is None:
            self._clear_desktop()
            return None
        from .models020 import valid
        route = desktop.get("route") if isinstance(desktop,dict) else None
        if (not isinstance(desktop, dict) or set(desktop) - {"completed","failure","route","setup"} != {"open", "profile", "model", "failed"}
                or any(desktop.get(k) is not None and
                       (not isinstance(desktop[k], str) or not UUID.fullmatch(desktop[k]))
                       for k in ("failed", "completed"))
                or not visible(desktop["profile"]) or not (valid(route,desktop["model"]) if route is not None else desktop["model"] in (None, MODEL))
                or desktop["open"] is not None and not SLUG.fullmatch(str(desktop["open"]))
                or desktop["open"] is not None and not isinstance(desktop["open"], str)):
            self._clear_desktop()
            return None
        intent=desktop.get("setup")
        if not intent:self.setup=None
        elif (isinstance(intent,dict) and set(intent)=={"id","step"} and
              isinstance(intent["id"],str) and UUID.fullmatch(intent["id"]) and
              intent["step"] in ("guide","file","return") and intent["id"]!=self.consumed_setup):
            if not self.setup or self.setup[0]!=intent["id"]:
                self.setup=(intent["id"],intent["step"],self.clock()+4)
        self.advertisement = {k: desktop[k] for k in ("open", "profile", "model")}
        if self.revoked:
            self.revoked=desktop["profile"] is not None
            self.advertisement["profile"]=None
        if self.route != route:
            if self.inference:self.inference[1].set()
            self.remote = self.remote_reply = None
            self.route = route
        if not desktop["model"] and self.inference:
            self.inference[1].set()
        job = self.pending
        # Protocol 18 hosts without completed only advertised the current slug.
        # Current hosts also confirm the exact request to disambiguate A → B → A.
        if job and (job["id"] == desktop["failed"] or
                    (job["slug"] == desktop["open"] and job["id"] == desktop.get("completed", job["id"]))):
            self.result = dict(id=job["id"], slug=job["slug"], until=self.clock()+15,
                               state=("read-error" if desktop.get("failure")=="reader" else "busy" if desktop.get("failure")=="busy" else "refused") if job["id"] == desktop["failed"] else "open")
            self.answered.append(job["id"])
            self.pending = None
        return self.pending and {k: self.pending[k] for k in ("id", "slug", "follow")}

    def host(self, action, issuer, desktop=None):
        if not valid_id(issuer):
            return denied(400, "Use a local VS Code window.")
        with self.lock:
            now = self.clock()
            self._expire(now)
            # A suspended issuer may disconnect on resume before its next
            # heartbeat. Only the last owner retains that right, and only
            # while no other authenticated window has taken over.
            mine = self.owner == issuer or (
                self.owner is None and self.session is not None and self.last_owner == issuer)
            if self.session and not mine:
                return 200, {"state":"other"}
            if self.owner and not mine:
                return 200, {"state": "other"}
            if action == "close":
                if mine:
                    if self.verifier:
                        self._retire("closed")
                    self._reset()
                return 200, {"state": "offline"}
            if action in ("cancel", "disconnect"):
                if mine and (action == "disconnect" or not self.session):
                    self._reset()
                elif self.session:
                    return 200, {"state": "paired" if mine else "other"}
                return 200, {"state": "offline"}
            if action not in ("state", "issue", "new"):
                return denied(400, "Unknown connection action.")
            if not self.origin:
                return 200, {"state": "setup"}
            if action == "new" and (self.verifier or self.session) and not mine:
                return 200, {"state": "other"}
            if action in ("issue", "new") and (action == "new" or not (self.verifier or self.session)):
                if not self.ready:
                    return 200, {"state": "brave"}
                if len(self.issues) >= 8 or len(self.guesses) >= 15:
                    limit = self.issues[0] if len(self.issues) >= 8 else self.guesses[0]
                    return 200, {"state": "limited", "ms": max(1, int((limit + 60 - now) * 1000))}
                self.failures = 0
                self.reason = None
                self.owner, self.lease = issuer, now + 12
                self.issues.append(now)
                code = f"{secrets.randbelow(100_000_000):08d}"
                self.verifier = self._digest(code)
                self.end = now + 60
                self.ready_end = max(self.ready_end, self.end)
                return 200, {"state": "waiting", "code": code, "ms": 60000}
            if self.session or self.verifier:
                self.owner, self.lease = issuer, now + 12
            if self.session:
                if not self.owner_key:self.owner_key = secrets.token_urlsafe(32)
                self.last_owner = issuer
                account, self.account = "unshare" if self.revoked else self.account, False
                picker, self.model_picker = self.model_picker, False
                return 200, {"state": "paired", "account": account, "ownerKey": self.owner_key, "protocol": 18,
                             "browserVersion": self.reader_version, "serviceVersion": "0.23.0", "request": self._advertise(desktop),
                             "picker":picker,"lesson":self.remote,"opened":self.consumed_setup}
            if self.verifier:
                return 200, {"state": "waiting", "ms": max(1, int((self.end - now) * 1000))}
            return 200, {"state": self.reason or "offline"}

    def browser(self, origin, body, bearer):
        if not self.origin or origin != self.origin:
            return denied(403, "Open the installed Kattnip extension in Chromium.")
        action = body.get("action")
        with self.lock:
            now = self.clock()
            self._expire(now)
            if action == "ready" and not bearer:
                nonce = body.get("nonce")
                if (body.get("protocol") != 18 or not isinstance(nonce, str) or not UUID.fullmatch(nonce)
                        or set(body)-{"version"} != {"action", "protocol", "nonce"}
                        or ("version" in body and (not isinstance(body["version"],str) or not re.fullmatch(r"[0-9]{1,4}(?:\.[0-9]{1,4}){2}",body["version"])))):
                    return denied(400, "invalid")
                if self.session or self.ready and nonce != self.nonce:
                    return denied(409, "busy")
                if not self.ready:
                    self.reader_version = body.get("version")
                    self.nonce = nonce
                    self.ready = secrets.token_urlsafe(32)
                    self.ready_end = now + 120
                    self.reason = None
                reply = dict(state="ready", protocol=18, nonce=nonce, ready=self.ready,
                             ms=max(1, int((self.ready_end-now)*1000)))
                if self.reason in ("expired", "closed"):
                    reply["invitation"] = self.reason
                return 200, reply
            if action in ("redeem", "withdraw"):
                if not self.ready or not valid_id(body.get("ready")) or not hmac.compare_digest(body["ready"], self.ready):
                    return denied(410, "stale")
                if action == "withdraw":
                    self._reset()
                    return 200, {"state": "waiting"}
            if action == "restart" and not bearer:
                # The restart receipt can revoke one session. It cannot authorize
                # a practice operation or be exchanged for another credential.
                proof = body.get("receipt")
                if self.receipt and valid_id(proof) and hmac.compare_digest(self.receipt, self._digest(proof)):
                    self._reset()
                    self.reason = "restarted"
                return 200, {"state": "offline"}
            if action=="claim":
                if (not self.authenticated(bearer) or not self.setup or self.setup[2]<=now
                        or self.setup[0]!=body.get("id")):
                    return denied(409,"stale")
                self.consumed_setup=self.setup[0]
                self.setup=None
                return 200,{"claimed":True}
            if action in ("disconnect", "account", "model","unshare","continue"):
                if not self.authenticated(bearer):
                    return denied(401, "Disconnected. Choose Connect in VS Code.")
                if action in ("account","model","unshare","continue"):
                    if not self.owner:
                        return denied(409, "Open Kattnip in VS Code and choose Connect first.")
                    if action == "model":self.model_picker = True
                    elif action=="unshare":
                        if self.advertisement:self.advertisement["profile"]=None
                        self.revoked=True
                        self.account="unshare"
                    elif self.account!="unshare":self.account = "continue" if action=="continue" else True
                    return 200, {"state": "paired"}
                self._reset()
                return 200, {"state": "offline"}
            code = body.get("code")
            if action != "redeem" or bearer or not isinstance(code, str) or not re.fullmatch("[0-9]{8}", code):
                return denied(400, "Enter the eight digits shown in VS Code.")
            if len(self.guesses) >= 15:
                return denied(429, "Too many attempts. Wait a minute, then choose New code.")
            if not self.verifier:
                if self.session:
                    return denied(409, "Code already used. Manage the connection in VS Code.")
                if self.reason == "expired":
                    return denied(410, "Code expired. Choose New code in VS Code.")
                if self.reason == "locked":
                    return denied(429, "Too many attempts. Choose New code in VS Code.")
                return denied(410, "No active code. Choose Connect in VS Code.")
            if not hmac.compare_digest(self.verifier, self._digest(code)):
                self.guesses.append(now)
                self.failures += 1
                if self.failures >= 5:
                    self._retire("locked")
                    return denied(429, "Too many attempts. Choose New code in VS Code.")
                return denied(400, "Incorrect code. Check the digits in VS Code and try again.")
            self.ready = self.nonce = None
            self._retire("used")
            self.last_owner = self.owner
            session, receipt = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            self.browser_until = now+155
            self.owner_key = secrets.token_urlsafe(32)
            self.session, self.receipt = self._digest(session), self._digest(receipt)
            return 200, {"session": session, "receipt": receipt}
