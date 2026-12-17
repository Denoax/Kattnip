#!/usr/bin/env python3
"""Build a fresh unpacked Kattnip reader. Never inherit a stale content script."""
import argparse
import shutil
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--out", type=Path, default=ROOT / "Brave-023")
target = parser.parse_args().out.absolute()
shared = ROOT/'client/shared'
if target.is_symlink():
    raise SystemExit("Use a dedicated unpacked extension directory.")
target.parent.mkdir(exist_ok=True, parents=True)
with tempfile.TemporaryDirectory(dir=target.parent) as scratch:
    staging = Path(scratch)/'reader'
    for source in (ROOT/'client/extension',shared/'fonts/inter',shared/'fonts/dm-mono'):
        if source.is_symlink() or any(p.is_symlink() for p in source.rglob('*')):
            raise ValueError('Reader source must be an ordinary tree')
    shutil.copytree(ROOT/'client/extension', staging)
    shutil.copyfile(ROOT/'client/web/credits.txt',staging/'NOTICES.txt')
    for name in ('atelier.css','field.js','link.css','style.css','fonts/inter','fonts/dm-mono'):
        src, dst = shared/name, staging/'shared'/name
        dst.parent.mkdir(parents=True, exist_ok=True)
        (shutil.copytree if src.is_dir() else shutil.copyfile)(src, dst)
    for name in ('reader020.js','reader020.css','route022.js','reading022.css'):
        shutil.copyfile(ROOT/'vscode/media'/name, staging/'shared'/name)
    if target.exists():
        if not target.is_dir() or any(target.iterdir()) and (target != ROOT/'Brave-023' or
                not (target/'manifest.json').is_file() or any(p.is_symlink() for p in target.rglob('*'))):
            raise SystemExit("Choose a clean extension destination.")
        old = Path(scratch)/'previous'
        target.rename(old)
        try:
            staging.rename(target)
        except OSError:
            old.rename(target)
            raise
    else:
        staging.rename(target)
print(target)
