"""An ephemeral, personal viewer for a selected public Open Kattis task.

Only the local editor can request a snapshot. No credentials, redirects, browser
storage, disk cache, search index, scripting, provider requests or HTML replay.
"""
import base64
import hashlib
from html.parser import HTMLParser
from http.client import HTTPSConnection, HTTPException
from io import BytesIO
import json
import re
import select
import socket
import threading
import time
import unicodedata

from . import judge
from .personal import tokens_match, valid_slug

HOST = "open.kattis.com"
ORIGIN = "https://" + HOST
AGENT = "Kattnip-Reader/0.23.0 (contact: https://github.com/Denoax)"
# Review the terms, wildcard groups and allowed paths again if the rules change.
ROBOTS = "ef71abcb3a9d26a72fe74666ab9c4de90aa6de2278fd8ec168197cf617fedffb"
JUDGE = "Kattnip · published samples v1"
INCOMPLETE = "The public statement is incomplete or unsupported. Open it on Kattis."
RESTRICTED = "Public access is unavailable. Open this problem on Kattis."
NO_PAIRS = "No published samples are available for this problem."
UNSUPPORTED = "Sample comparison is unavailable for this checking rule."
TOO_LARGE = "The published samples exceed local check limits."
BAD_PAIRS = "The published sample pairs are incomplete. Open this problem on Kattis."


class Unavailable(Exception):
    """Safe, static message for display in the reader."""


class Cancelled(Exception):
    pass


def need(condition, message=INCOMPLETE):
    if not condition:
        raise Unavailable(message)


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def digest(value):
    return hashlib.sha256(compact(value)).hexdigest()


def plain(value, limit):
    need(isinstance(value, str) and len(value.encode()) <= limit)
    need(not any(c not in "\r\n\t" and unicodedata.category(c) in ("Cc", "Cf", "Cs") for c in value))
    return value


def collapse(text):
    return " ".join(text.split())


def robots(value):
    # A private, in-memory display does not index anything. Deny other
    # directives conservatively, including ones introduced after this release.
    need(set(re.split(r"[\s,]+", value.lower())) <= {"", "all", "index", "noindex", "follow"}, RESTRICTED)


class Public:
    """One rate gate per hub, including robots and statement diagrams."""
    def __init__(self):
        self.lock = threading.Lock()
        self.next = self.review = 0

    def get(self, path, accepted, limit, guard, deadline):
        need(self.lock.acquire(timeout=2), "The public reader is busy. Reselect this problem.")
        try:
            guard()
            delay = self.next - time.monotonic()
            need(delay < 1.5, "Kattis is limiting requests. Reselect this problem later.")
            if delay > 0:
                time.sleep(delay)
            guard()
            remaining = deadline - time.monotonic()
            need(remaining > 0, "The public reader timed out. Open the problem on Kattis.")
            connection = HTTPSConnection(HOST, timeout=min(6, remaining))
            self.next = time.monotonic() + 0.8
            try:
                connection.request("GET", path, headers={"User-Agent": AGENT, "Accept-Language": "en",
                                                          "Accept": ", ".join(accepted)})
                response = connection.getresponse()
                if response.status in (429, 503):
                    after = response.getheader("Retry-After", "")
                    delay = int(after) if re.fullmatch("[0-9]{1,7}", after) else 300
                    self.next = time.monotonic() + max(30, delay)
                need(response.status == 200 and response.headers.get_content_type() in accepted, RESTRICTED)
                robots(response.getheader("X-Robots-Tag", ""))
                need(response.getheader("Content-Encoding", "identity") == "identity")
                need(response.length is None or response.length <= limit)
                size, data = response.length, bytearray()
                while chunk := response.read1(65536):
                    guard()
                    data.extend(chunk)
                    need(len(data) <= limit and time.monotonic() < deadline)
                need(size is None or len(data) == size)
                return bytes(data)
            finally:
                connection.close()
        finally:
            self.lock.release()

    def load(self, slug, selection, guard):
        valid_slug(slug)
        deadline = time.monotonic() + 18
        try:
            if self.review <= time.monotonic():
                rules = self.get("/robots.txt", ["text/plain"], 64000, guard, deadline)
                need(hashlib.sha256(rules).hexdigest() == ROBOTS, RESTRICTED)
                self.review = time.monotonic() + 1800
            page = self.get("/problems/" + slug, ["text/html"], 600000, guard, deadline)
            def fetch(path):
                return self.get(path, ["image/png", "image/jpeg"], 400000, guard, deadline)
            return parse(page.decode("utf-8"), slug, selection, fetch)
        except (OSError, HTTPException, UnicodeError, ValueError):
            raise Unavailable("Could not load the public statement. Open the problem on Kattis.") from None


SOURCE = Public()


class Node:
    """Minimal, bounded tree of the public article and its visible metadata."""
    def __init__(self, tag, attributes):
        self.tag = tag
        self.attrs = attributes
        self.classes = attributes.get("class", "").split()
        self.children = []

    def find(self, tag):
        for child in self.children:
            if isinstance(child, Node):
                if child.tag == tag:
                    yield child
                yield from child.find(tag)

    def text(self):
        if self.tag in ("math","sup","sub"):
            return formula(self)
        if self.tag == "br":
            return "\n"
        if self.tag == "img" and "problem-license" in self.classes:
            return self.attrs.get("alt", "")
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)


class Article(HTMLParser):
    ROOTS = {"h1": "book-page-heading", "div": "problembody", "section": "problembody"}
    VOID = {"br", "hr", "wbr", "img", "col"}

    def __init__(self):
        super().__init__()
        self.roots = {}
        self.stack = []
        self.count = 0
        self.language = None
        self.canonical = None

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        if tag == "html":
            need(self.language is None)
            self.language = a.get("lang", "")
        if tag == "meta" and a.get("name", "").lower() in ("robots", "kattnip-reader"):
            robots(a.get("content", ""))
        if tag == "link" and "canonical" in a.get("rel", "").split():
            need(self.canonical is None)
            self.canonical = a.get("href", "")
        node = Node(tag, a)
        root = self.ROOTS.get(tag)
        if tag == "div" and "metadata-grid" in node.classes:
            root = "metadata-grid"
        if root and root in node.classes:
            need(not self.stack and root not in self.roots)
            self.roots[root] = node
        elif self.stack:
            self.stack[-1].children.append(node)
        else:
            return
        self.count += 1
        need(self.count < 5000 and len(self.stack) < 48 and len(a) == len(attrs))
        need(tag not in {"script", "style", "iframe", "form", "input", "button", "textarea", "object",
                         "template", "svg", "video", "audio", "select", "embed", "canvas"})
        need(not ({"hidden", "inert", "contenteditable"} & a.keys()) and a.get("aria-hidden") != "true"
             and not {"hidden", "is-hidden", "sr-only"}.intersection(node.classes)
             and not re.search(r"(display\s*:\s*none|visibility\s*:\s*hidden)", a.get("style", ""), re.I))
        if tag not in self.VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        if self.stack and tag not in self.VOID:
            need(self.stack[-1].tag == tag)
            self.stack.pop()

    def handle_data(self, text):
        need("\x01" not in text)
        if self.stack:
            self.stack[-1].children.append(text)


def metadata(grid, slug):
    need(any(a.attrs.get("href") == "/problems/" + slug + "/statistics" for a in grid.find("a")))
    items = []
    for card in grid.children:
        if not isinstance(card, Node):
            continue
        labels = [item for item in card.find("span") if "info_label" in item.classes]
        if not labels:
            continue
        label = collapse(labels[0].text())
        if label in ("Links", "Downloads"):
            continue
        chunks = [collapse(item.text()) for item in card.find("span") if item not in labels]
        value = " · ".join(t for t in chunks if t)
        if label and value:
            items.append(dict(label=plain(label, 96), value=plain(value, 1600)))
    need(0 < len(items) <= 20 and any("license" in m["label"].lower() for m in items))
    return items


def diagram(node, slug, fetch):
    path = node.attrs.get("src", "")
    prefix = "/problems/" + slug + "/file/statement/"
    need(path.startswith(prefix) and re.fullmatch(r"(?:en/)?[a-zA-Z0-9_-]{1,110}\.(?:png|jpe?g)", path[len(prefix):], re.I))
    data = fetch(path)
    try:
        from PIL import Image
    except ImportError:
        raise Unavailable("Diagram support is unavailable. Open this problem on Kattis.") from None
    try:
        with Image.open(BytesIO(data), formats=("PNG", "JPEG")) as source:
            need(1 < source.width <= 4096 and 1 < source.height <= 4096 and
                 source.width * source.height <= 10000000 and not getattr(source, "is_animated", False))
            image = source.convert("RGBA")
            image.info.clear()
        for side in (1440, 960, 640):
            image.thumbnail((side, side))
            buf = BytesIO()
            image.save(buf, "PNG")
            if buf.tell() <= 475000:
                break
    except (OSError, ValueError, SyntaxError, OverflowError, Image.DecompressionBombError):
        raise Unavailable("Could not display a problem diagram. Open this problem on Kattis.") from None
    need(buf.tell() <= 475000)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def math_text(value):
    """Convert common constraints. Preserve unsupported TeX as plain text."""
    text = collapse(value)
    if text.startswith("$") and text.endswith("$"):
        text = text[1:-1]
    if (text[:2], text[-2:]) in ((r"\[", r"\]"), (r"\(", r"\)")):
        text = text[2:-2].strip()
    # Kattis groups thousands with a TeX thin space, sometimes followed by
    # source whitespace. Leave other spacing commands and literal samples alone.
    text = re.sub(r"(?<=[0-9])\\,\s*(?=[0-9]{3}(?![0-9]))", "", text)
    text = re.sub(r"\\(?:text|mathrm|textrm)\s*\{([^{}]*)\}", r"\1", text)
    text = re.sub(r"\\(?:d|t)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}", r"(\1) / (\2)", text)
    replacements = {"leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "lt": "<", "gt": ">",
                    "neq": "≠", "times": "×", "cdot": "·", "dots": "…", "ldots": "…", "pm": "±",
                    "in": "∈", "pi": "π", "infty": "∞", "approx": "≈"}
    text = re.sub(r"\\([a-zA-Z]+)\b", lambda m: replacements.get(m[1], m[0]), text)
    return re.sub(r"\^(?:\{(-?\d+)\}|(\d))", lambda m: (m[1] or m[2]).translate(
        str.maketrans("0123456789-", "⁰¹²³⁴⁵⁶⁷⁸⁹⁻")), text)


# The Code snapshot carries grouped notation and UTF-16 offsets for native
# selection. Nothing in either renderer executes source markup.
UNKNOWN_MATH = "[Unsupported formula]"
def grouped(node):
    """Linearize nested MathML. Select the presentation branch exactly once."""
    children = [c for c in node.children if isinstance(c, Node)]
    tag = node.tag
    if tag in ("mi", "mn", "mo", "mtext", "ms"):
        value = collapse("".join(c for c in node.children if isinstance(c, str)))
        return value if value and not children and len(value) <= 128 else UNKNOWN_MATH
    if tag == "mspace":
        return " "
    if tag == "semantics":
        return grouped(children[0]) if children else UNKNOWN_MATH
    if any(isinstance(c, str) and c.strip() for c in node.children):
        return UNKNOWN_MATH
    terms = [grouped(c) for c in children]
    if not terms or UNKNOWN_MATH in terms:
        return UNKNOWN_MATH
    if tag in ("math", "mrow", "mstyle", "mtd"):
        return re.sub(r"([(\[]) | ([,)\]])", r"\1\2", collapse(" ".join(terms))).replace("− ", "−")
    if tag == "mtable":
        return "cases{" + "; ".join(terms) + "}"
    if tag == "mtr":
        return " | ".join(terms)
    if tag == "msqrt":
        return "sqrt(" + collapse(" ".join(terms)) + ")"
    if len(terms) == 3 and tag in ("msubsup", "munderover"):
        a,b,c = terms
        return f"({a})_({b})^({c})"
    if len(terms) == 2:
        a,b = terms
        if tag == "mroot":
            return f"root({b}, {a})"
        if tag == "msub" and re.fullmatch(r"[A-Za-z]",a) and b == "i":
            return a+"ᵢ"
        op = {"msup":"^", "msub":"_", "mfrac":"/", "munder":"_", "mover":"^"}.get(tag)
        if op:
            return f"({a}){op}({b})"
    return UNKNOWN_MATH


def formula(node):
    if node.tag == "math":
        return grouped(node)
    if node.tag in ("sup","sub"):
        children = "".join(c if isinstance(c,str) else c.text() for c in node.children)
        return ("^" if node.tag=="sup" else "_")+"("+collapse(children)+")"
    nested = next(node.find("math"), None)
    if nested:
        return grouped(nested)
    raw = collapse(node.text())
    out = math_text(raw)
    out = re.sub(r"([a-zA-Z])_\s*(?:i\b|\{i\})", r"\1ᵢ", out)
    # Distinct thousands stay legible in long limits. Preserve ordinary
    # decimal, signs and all actual sample bytes.
    out = re.sub(r"\b(\d{2,3})(\d{3})\b", r"\1 \2", out)
    out = re.sub(r",\s*(?=[a-zA-Z])", ", ", out)
    return out if out and "\\" not in out else UNKNOWN_MATH+" "+raw


def sample_pair(table, index, empty_input):
    rows = list(table.find("tr"))
    need(len(rows) == 2, BAD_PAIRS)
    headers = [collapse(n.text()) for n in rows[0].find("th")]
    cells = list(rows[1].find("td"))
    need(len(cells) == len(headers) and len(cells) in (1, 2), BAD_PAIRS)
    if len(headers) == 1:
        need(empty_input, BAD_PAIRS)
    values = []
    for label, role, cell in zip(headers, ["Input", "Output"][-len(cells):], cells):
        need(re.fullmatch(f"Sample {role} {index}", label, re.I), BAD_PAIRS)
        pres = list(cell.find("pre"))
        need(len(pres) == 1 and cell.text().strip() == pres[0].text().strip() and
             all(isinstance(c, str) or c.tag == "br" for c in pres[0].children), BAD_PAIRS)
        # HTML consumes exactly the first newline immediately after <pre>.
        values.append(plain(pres[0].text().removeprefix("\n"), 64000))
    need(values[-1].strip(), BAD_PAIRS)
    return dict(label=f"Sample {index}", input=values[0] if len(values) == 2 else "", expected=values[-1])


def content(body, slug, fetch):
    blocks, pairs, images, line = [], [], [], []
    prose = " ".join(collapse(p.text()) for p in body.find("p"))
    empty_input = re.search(r"\b(?:there is no input|the input is empty|no input (?:is|will be) (?:given|provided))\b",
                            prose, re.I)

    def emit(kind, text, **kwargs):
        if text.strip():
            need(len(blocks) < 400)
            # Marked math spans use JS string offsets. Delimiters below are
            # internal, never accepted from a problem or a sample.
            parts = text.split("\x01")
            if len(parts)>1:
                need(len(parts)%2==1)
                cursor,ranges = 0,[]
                for i,part in enumerate(parts):
                    end = cursor+len(part.encode("utf-16-le"))//2
                    if i%2 and end>cursor:
                        ranges.append([cursor,end])
                    cursor=end
                text="".join(parts)
                if ranges: kwargs["math"]=ranges
            blocks.append(dict(kind=kind, text=plain(text, 64000), **kwargs))

    def flush():
        emit("paragraph", "\n".join(collapse(s) for s in "".join(line).split("\0")).strip())
        line.clear()

    def walk(node, marker="• "):
        if isinstance(node, str):
            line.append(node)
            return
        tag = node.tag
        if tag == "br":
            line.append("\0")
        elif tag == "img":
            flush()
            need(len(images) < 5)
            alt = collapse(node.attrs.get("alt", ""))
            emblem = slug=="dragonball1" and node.attrs.get("src","").endswith("/img-0001.png") and "illustration" in node.classes
            if not alt or alt.startswith(("\\includegraphics", "/problems/")):
                alt = "Dragon emblem" if emblem else "Problem figure"
            emit("diagram", alt, **({"editorial": True} if emblem else {}))
            images.append((blocks[-1], node))
        elif tag == "table" and "sample" in node.classes:
            flush()
            need(len(pairs) < 64)
            pairs.append(sample_pair(node, len(pairs) + 1, empty_input))
        elif "description" in node.classes and blocks and blocks[-1]["kind"]=="diagram":
            blocks[-1]["caption"]=plain(collapse(node.text()),1600)
        elif tag == "pre":
            flush()
            emit("pre", node.text().removeprefix("\n"))
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            flush()
            emit("heading", collapse(node.text()))
        elif tag == "tr":
            flush()
            row = [collapse(n.text()) for n in node.children if isinstance(n, Node) and n.tag in ("td", "th")]
            need(not any(re.match("Sample (Input|Output)", t, re.I) for t in row), BAD_PAIRS)
            emit("pre", "\t".join(row))
        elif tag in ("math","sup","sub") or "tex2jax_process" in node.classes:
            line.append("\x01" + formula(node) + "\x01")
        elif tag in ("ul", "ol"):
            flush()
            start = node.attrs.get("start", "1")
            need(re.fullmatch(r"-?\d{1,6}", start))
            number = int(start)
            for child in node.children:
                if isinstance(child, Node) and child.tag == "li":
                    walk(child, f"{number}. " if tag == "ol" else "• ")
                    number += 1
                else:
                    walk(child)
            flush()
        elif tag == "li":
            # Kattis wraps many list entries in <p>. Prefix the first rendered
            # paragraph, so its opening tag cannot flush a standalone bullet.
            flush()
            first = len(blocks)
            for child in node.children:
                walk(child)
            flush()
            if len(blocks) > first and blocks[first]["kind"] == "paragraph":
                blocks[first]["text"] = plain(marker + blocks[first]["text"], 64000)
                for span in blocks[first].get("math", ()):
                    span[0]+=len(marker)
                    span[1]+=len(marker)
        else:
            bordered = tag in ("p", "div", "center", "blockquote", "dt", "dd", "hr")
            if bordered:
                flush()
            for child in node.children:
                walk(child)
            if bordered:
                flush()

    walk(body)
    flush()
    headings = {b["text"].lower() for b in blocks if b["kind"] == "heading"}
    need({"input", "output"} <= headings or headings.intersection({"interaction", "interactive protocol"}))
    for section in ("input", "output"):
        if section in headings:
            need(any(b["kind"] == "heading" and b["text"].lower() == section and
                     i + 1 < len(blocks) and blocks[i + 1]["kind"] != "heading" for i, b in enumerate(blocks)))
    need(sum(1 for _ in body.find("img")) == len(images))
    for block, node in images:
        block["src"] = diagram(node, slug, fetch)
    return blocks, pairs


CUSTOM = re.compile(r"interactive|interaction|(?:relative|absolute|maximum|rounding|allowed|precision) error|"
                    r"tolerance|(?:custom|special|output) (?:judge|checker|validator)|"
                    r"any (?:one|valid|correct|order|solution|answer)|(?:several|multiple|different) (?:valid |correct )?"
                    r"(?:solutions|answers|outputs)|(?:correct|accepted) if|output-only|"
                    r"(?:any|(?:an? )?arbitrary|either|whichever|different) (?:valid )?(?:permutation|order(?:ing)?|sequence|arrangement)|"
                    r"(?:order|ordering) (?:does not matter|is (?:irrelevant|arbitrary|unimportant))|"
                    r"(?:arbitrarily ordered|in no particular order|permutations? (?:are|is) (?:valid|allowed|accepted)|case.insensitive|ignore case|unordered|(?:valid|acceptable|allowed) (?:responses?|outputs?|answers?)|(?:both|also) [^.!?]{0,100}\b(?:valid|accepted|allowed|correct)\b|whitespace.sensitive|one (?:on|per) (?:each )?line)|"
                    r"floating.point|(?:decimal places|digits after the decimal)", re.I)


# The output section must positively describe a token or scalar. A second
# sentence or paragraph can override an apparently exact first instruction.
# Keep both expressions aligned with the snapshot verifier in reader016.js.
# Accept only a complete instruction in the supported output language.
# New qualifications must abstain until both clients can prove their meaning.
TOKEN_OUTPUT = re.compile(r"(?:print|output|write|display|return) (?:only )?(?:(?:(?:a|an|the|one) )?(?:single )?(?:number|integer|string|digit|letter|character|answer|result|value|token|sum|product|difference|count|length|size|total|minimum|maximum)(?: [a-z])?|(?:the )?two (?:numbers|integers|names|values)|(?:the |its )?(?:abbreviation|short variation)(?: of the (?:long )?name(?:, formed from the first letter of every part)?)?|the next letter in the alphabet|the greeting exactly as shown|the number of (?:elements in strictly increasing order|values strictly less than [a-z])|the (?:sum|product|difference) (?:as (?:one |an? )?integer|(?:of |from )(?:integers from )?(?:one|1) (?:through|to) [a-z]|of [a-z] and [a-z])|(?:yes|no)(?: in (?:upper|lower)case)?|hello(?: world!)?|[a-z]|[+-]?[0-9]+|(?:yes|no|[01]) if (?:the score|[a-z]) is (?:at least|at most|greater than|less than|equal to) [0-9]+(?:\. otherwise (?:print|write|output) | and )(?:yes|no|[01])(?: otherwise)?)\.?", re.I)


LAYOUT = re.compile(r"(?:print|output|write) (?:two lines with one integer per line(?:\. each line must contain exactly one integer)?|(?:the numbers \d+ and \d+|two integers?)(?:,? one per line|\. each must appear on its own line)|two strings\. separate them by exactly two spaces)\.?", re.I)

def layout_text(data):
    return data.replace("\r\n", "\n").removesuffix("\n")


def layout_match(actual, expected):
    return layout_text(actual) == layout_text(expected)


def comparator(blocks, pairs):
    output = next((i for i, b in enumerate(blocks)
                   if b.get("kind") == "heading" and b["text"].lower() == "output"), -1)
    text = re.sub(r"\s+", " ", " ".join(b["text"] for b in blocks[output+1:])).strip()
    # An explicit single line has significant layout, even with one token.
    if re.fullmatch(r"(?:the )?(?:first and )?only line of output (?:should|must) contain (?:the appropriate short variation|(?:a |one )?(?:single )?(?:integer|string|letter))\.?",text,re.I):
        return "layout" if all(re.fullmatch(r"\S+",layout_text(p["expected"])) for p in pairs) else None
    if LAYOUT.fullmatch(text):
        shape = r"\S+  \S+" if "spaces" in text.lower() else r"[+-]?[0-9]+\n[+-]?[0-9]+"
        return "layout" if all(re.fullmatch(shape, layout_text(p["expected"])) for p in pairs) else None
    return "tokens" if TOKEN_OUTPUT.fullmatch(text) else None


def comparison(blocks, pairs, info):
    text = " ".join(b["text"] for b in blocks) + " " + " ".join(m["value"] for m in info)
    mode = comparator(blocks, pairs)
    if mode == "layout":
        text = re.sub(r"one per line", "", text, flags=re.I)
    if CUSTOM.search(re.sub(r"\s+", " ", text)):
        return UNSUPPORTED
    if not pairs:
        return NO_PAIRS
    if not mode:
        return UNSUPPORTED
    if len(pairs) > 12 or any(len(p["input"].encode()) > 8192 or len(p["expected"].encode()) > 3600 for p in pairs):
        return TOO_LARGE
    return ""


def parse(html, slug, selection, fetch):
    valid_slug(slug)
    url = ORIGIN + "/problems/" + slug
    need("\x01" not in html)
    page = Article()
    page.feed(html.replace("\r\n", "\n").replace("\r", "\n"))
    page.close()
    need(page.language == "en" and page.canonical in (None, url) and not page.stack)
    need(page.roots.keys() == {"book-page-heading", "problembody", "metadata-grid"})
    title = plain(collapse(page.roots["book-page-heading"].text()), 320)
    need(title and title.lower() not in ("loading", "loading…", "loading..."))
    info = metadata(page.roots["metadata-grid"], slug)
    blocks, pairs = content(page.roots["problembody"], slug, fetch)
    reason = comparison(blocks, pairs, info)
    content_hash = digest([ORIGIN, slug, url, "en", title, info, blocks, pairs, reason])
    suite = None if reason else f"kattis/{slug}/samples-v1/" + digest([content_hash, pairs])
    result = dict(origin=ORIGIN, slug=slug, url=url, language="en", title=title, metadata=info, blocks=blocks,
                  samples=pairs, reason=reason, selection=selection, hash=content_hash, suite=suite)
    need(len(compact(result)) <= 820000)
    return result


def dispatch(bridge, body, connection):
    problem, selection, revision = body["problem"], body["selection"], body.get("revision")

    def guard():
        if select.select([connection], [], [], 0)[0] and not connection.recv(1, socket.MSG_PEEK):
            raise Cancelled()
        return bridge.reading(problem, selection, revision=revision)

    snapshot = guard()
    if revision is None:
        if snapshot is None:
            snapshot = SOURCE.load(problem["slug"], selection, guard)
            guard()
            return bridge.reading(problem, selection, publish=snapshot)
        return snapshot
    preview = snapshot and snapshot["reason"] == UNSUPPORTED and 0 < len(snapshot["samples"]) <= 12 and all(
        len(p["input"].encode()) <= 8192 and len(p["expected"].encode()) <= 3600 for p in snapshot["samples"])
    if not snapshot or not (snapshot["suite"] or preview) or (body["suite"], body["hash"]) != (snapshot["suite"], snapshot["hash"]):
        raise RuntimeError("The published samples changed or are unavailable. Reselect this problem.")
    cases = [dict(id=f"sample-{i:02d}", kind="sample", input=p["input"], expected=p["expected"])
             for i, p in enumerate(snapshot["samples"], 1)]
    mode = comparator(snapshot["blocks"], snapshot["samples"])
    compare = {"tokens": tokens_match, "layout": layout_match}.get(mode)
    result = judge.run_suite(cases, revision["id"], revision["sha256"], revision["code"], judge=JUDGE,
                             version=snapshot["hash"], suite=snapshot["suite"], matches=None if preview else compare, guard=guard)
    guard()
    return dict(result, selection=selection, source=problem["source"], slug=problem["slug"])
