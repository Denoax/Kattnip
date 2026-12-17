#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node="$(realpath "$(command -v node)")"
function isolated(){
  bwrap --die-with-parent --unshare-all --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib /lib64 --dev /dev --proc /proc --tmpfs /tmp --tmpfs /home --clearenv --setenv PATH /usr/bin --setenv HOME /home --ro-bind "$PWD" /src --ro-bind "$node" /node --chdir /src "$@"
}
isolated /node /src/tests/account021/probe.cjs
isolated /node /src/tests/account021/race.cjs
isolated /node /src/tests/account021/last021.cjs
isolated /node /src/tests/account021/late.cjs
isolated /node /src/tests/account021/lateRestart.cjs
isolated /usr/bin/python3 -B /src/tests/account021/revoke.py
isolated /node --test --test-concurrency=1 vscode/account*.test.js vscode/dashboard*.test.js vscode/submission.test.js vscode/connect016.test.js vscode/receipts015.test.js vscode/upload017.test.js
