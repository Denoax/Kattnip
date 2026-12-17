#!/usr/bin/env bash
# Run from the rebuilt Linux source tree.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"/..
test -s vscode/Kattnip-023.vsix
test -s tests/fixtures/relay.json
test -s tests/cpp020.py
node_bin="$(realpath -- "$(command -v node)")"
# Loopback is private to this namespace. No inherited provider settings, desktop
# session, credentials, workstation home, writable sources or external network.
exec /usr/bin/bwrap --unshare-all --new-session --die-with-parent --clearenv \
  --dev /dev --proc /proc --ro-bind /usr /usr --ro-bind /etc /etc \
  --symlink usr/bin bin --symlink usr/lib lib --symlink usr/lib lib64 \
  --ro-bind "$node_bin" /tools/node --ro-bind "$PWD" /source --chdir /source \
  --tmpfs /tmp --tmpfs /room --setenv HOME /room --setenv XDG_RUNTIME_DIR /room/run \
  --setenv PATH /tools:/usr/bin:/bin --setenv NODE /tools/node --setenv LANG C.UTF-8 \
  --setenv PYTHONDONTWRITEBYTECODE 1 /usr/bin/bash -seu -o pipefail <<'CHECKS'
umask 077
mkdir -m700 "$XDG_RUNTIME_DIR"
node --version
python3 -B -c 'import os,socket,sys;assert os.getuid()!=0 and not os.path.exists("/home") and [i[1] for i in socket.if_nameindex()]==["lo"];print("Private loopback only. Python",sys.version.split()[0])'
for suite in protocol020 files019 safety023 tutor019 retired018 sync006 reader016 challenge017 free015 free017 \
             coach017 provider003 provider005 insight005 mathematics003 coach012 coach015; do
  printf '\nRun %s\n' "$suite"
  python3 -B "tests/$suite.py"
done
# The HTTP /api/explain contract was retired. Keep independent catalog and
# one-shot MCP checks from models011, including their mock HTTPS transports.
python3 -B tests/models011.py Approval.test_disabled_catalog Stdio.test_mcp_single_use_route
node --test tests/handoff020.cjs vscode/test.js vscode/*.test.js
for suite in grade005 trace005 poll006; do node "tests/$suite.mjs"; done
# Personal --live means local compiler and isolated runner on known samples.
python3 -B tests/personal005.py --live
echo 'PASS isolated desktop, protocol, recovery, local runner and fixture regression checks'
CHECKS
