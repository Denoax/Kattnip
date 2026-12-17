"""Preview only by default. Approve the printed digest for one synthetic loopback run."""
import argparse
import hashlib
import json
import os
import secrets
import sys

from coach012_live import local_handler
from engine import coach_local, coach_route

# A single file with two different selections, an unrelated problem, then a
# synthetic failure. These are synthetic inputs only, with no user data.
FILE = """int hits=0;
for (int height : ridge) hits += height < fog;
int clips=0;
for (int height : ridge) clips += height <= fog;"""
TASK = "Count heights strictly below fog in an integer vector of up to 4000 elements."
EXAMPLE = "ridge = [9, 6, 9, 2], fog = 9"
SELECTIONS = [
    ("first", "selection", "\n".join(FILE.splitlines()[:2]), TASK, EXAMPLE,
     "Only 6 and 2 count. Prefix invariant counts strict matches, final value 2. Linear scan, constant auxiliary space."),
    ("changed", "selection", "\n".join(FILE.splitlines()[2:]), TASK, EXAMPLE,
     "All four count. Inclusive condition counts the two equals too. Linear scan, constant auxiliary space."),
    ("different", "selection", "int tail = units % width;", "How many items remain after filling equal boxes? "
     "units is nonnegative and width is positive, each below 1000000.", "units = 29, width = 6",
     "Remainder 5, in [0,6). Positive divisor, constant fixed-width arithmetic."),
    ("reported", "diagnosis", "int area = rows * cols;", "User-reported verdict · Wrong Answer. "
     "The product of two positive 32-bit integers must be exact.", "rows = 80000, cols = 70000",
     "Mathematical product 5,600,000,000 is outside signed 32-bit range. A hypothesis only.")
]


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--approve-local')
    p.add_argument('--only', choices=[s[0] for s in SELECTIONS])
    args = p.parse_args()
    if any(os.getenv(k) for k in ('KE_PROVIDER', 'KE_MODEL', 'KE_API_KEY')):
        sys.exit('Requires a local-only configuration.')
    chosen = [s for s in SELECTIONS if args.only in (None, s[0])]
    intent = dict(endpoint='ollama-loopback', provider='ollama', model=coach_local.MODEL,
                  version=15, effort='', requests=chosen)
    approval = digest(json.dumps(intent))
    if args.approve_local != approval:
        print(json.dumps(intent, ensure_ascii=False, indent=2))
        print('Approve these synthetic examples once with --approve-local', approval)
        return
    with local_handler() as call:
        status, info = call()
        assert status == 200 and info['enabled'] and all(intent[k] == info[k] for k in ('endpoint', 'provider', 'model'))
        for label, op, code, statement, example, invariant in chosen:
            data = dict(intent, operation=op, requestId=secrets.token_hex(32), generation=info['generation'],
                        code=code, statement=statement, example=example)
            del data['requests']
            status, result = call(data)
            if status != 200:
                print(json.dumps(dict(label=label, status=status, digest=digest(code))), flush=True)
                sys.exit(1)
            assert all(result[k] == data[k] for k in coach_route.CORRELATION)
            reply = {k: result[k] for k in coach_route.FIELDS}
            coach_route.clean(reply, code)
            record = dict(label=label, operation=op, provider=info['provider'], endpoint=info['endpoint'],
                          model=info['model'], inputSHA256=digest(code), expected=invariant,
                          elapsedMs=result['elapsedMs'], result=reply)
            print(json.dumps(record, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
