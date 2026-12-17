"""Ephemeral, segregated statement cache and paired display lease."""
from collections import OrderedDict
import re
import threading
from time import monotonic


def visible(profile):
    if profile is None:
        return True
    if not isinstance(profile, dict) or not profile.keys() <= {
            "username", "verified", "avatar", "name", "at", "score", "rank", "url", "coverage"}:
        return False
    user = profile.get("username")
    return (isinstance(user, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,120}", user)
            and profile.get("url") == "https://open.kattis.com/users/" + user
            and profile.get("verified") is True and "@" not in str(profile.get("name"))
            and isinstance(profile.get("avatar", ""), str)
            and re.fullmatch(r"(?:data:image/png;base64,[a-zA-Z0-9+/=]{1,96000})?", profile.get("avatar", ""))
            and all(isinstance(profile.get(k), str) and len(profile[k]) <= 200
                    for k in ("name", "at", "coverage"))
            and all(profile.get(k) is None or re.fullmatch(r"[0-9.]{1,20}", str(profile[k]))
                    for k in ("score", "rank")))


class PrivatePractice:
    def __init__(self, pairing):
        self.pairing = pairing
        self.lock = threading.Lock()
        self.statements = OrderedDict()
        self.lease = None

    def display(self, body=None):
        with self.pairing.lock:
            session = self.pairing.session
            if body is not None:
                self.lease = (session, monotonic() + 4, body) if session else None
            if self.lease and self.lease[0] == session and self.lease[1] > monotonic():
                return self.lease[2]
            self.lease = None
            return {"displayProfile": None, "practiceToken": None}

    def reading(self, problem, selection, *, publish=None, revision=None):
        # Opaque selection supplied by the editor. Never write to public MCP state.
        key = (selection, problem["url"])
        with self.lock:
            if publish:
                self.statements[key] = publish
                if len(self.statements) > 12:
                    self.statements.popitem(last=False)
            return self.statements.get(key)



class DraftSamples:
    """Check a private editor snapshot without creating a shared revision.

    The real selection and statement hash remain mandatory during compilation.
    """
    def __init__(self, bridge):
        self.bridge = bridge

    def reading(self, problem, selection, *, revision):
        if revision is None:
            raise RuntimeError("A current editor snapshot is required.")
        return self.bridge.reading(problem, selection)
