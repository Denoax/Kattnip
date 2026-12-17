"""Stage a private, pinned local runtime or run it. No downloads, credentials or global setup."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import coach_local as coach

BINARY = '0b879e7ffffde8e814fd588c0699a3f0eca4bbc5d7dc86f8c80026c70e79997f'
MANIFEST = Path('models/manifests/registry.ollama.ai/library') / coach.MODEL.replace(':','/')
DEFAULT = Path.home()/'.local/share/kattnip/model-012'


def checksum(path, digest):
    with path.open('rb') as f:
        sha = hashlib.sha256()
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            sha.update(chunk)
        if sha.hexdigest() != digest:
            raise SystemExit('Runtime content differs from pinned build. Nothing started.')


def layers(base):
    checksum(base/MANIFEST, coach.DIGEST)
    data = json.loads((base/MANIFEST).read_bytes())
    for layer in [data['config'], *data['layers']]:
        relative = Path('models/blobs') / layer['digest'].replace(':','-')
        checksum(base/relative, layer['digest'].removeprefix('sha256:'))
        yield relative


def verify(base):
    if base.is_symlink() or base.stat().st_uid != os.getuid() or base.stat().st_mode & 0o077:
        raise SystemExit('Use an owner-only runtime directory.')
    checksum(base/'bin/ollama', BINARY)
    if any(p.is_symlink() and not p.resolve().is_relative_to(base.resolve()) for p in base.rglob('*')):
        raise SystemExit('Runtime contains references outside its private directory.')
    list(layers(base))


def stage(source, target):
    if target.exists() or target.is_symlink():
        raise SystemExit('Runtime target already exists. Use verify or choose a new target.')
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(dir=target.parent, prefix='.kattnip-stage-') as prefix:
        work = Path(prefix)/'runtime'
        for name in ('bin','home','tmp','lib'):
            (work/name).mkdir(parents=True, mode=0o700)
        checksum(source/'tools/bin/ollama', BINARY)
        shutil.copy2(source/'tools/bin/ollama', work/'bin/ollama')
        # Stage CPU and CUDA 13 libraries for the pinned build.
        shutil.copytree(source/'tools/lib/ollama', work/'lib/ollama', symlinks=True,
                        ignore=shutil.ignore_patterns('cuda_v12'))
        for rel in [MANIFEST, *layers(source)]:
            (work/rel).parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copy2(source/rel, work/rel)
        verify(work)
        work.rename(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation',choices=['stage','verify','serve','status'])
    parser.add_argument('--runtime',type=Path, default=DEFAULT)
    parser.add_argument('--from-source', type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    root = args.runtime.absolute()
    if args.operation == 'stage':
        if not args.from_source:
            parser.error('stage requires --from-source pointing to trusted local tools and models')
        stage(args.from_source, root)
    elif args.operation == 'status':
        info = coach.local_status()
        print(json.dumps(info))
        return 0 if info['enabled'] else 1
    else:
        verify(root)
    if args.operation == 'serve':
        env = dict(HOME=str(root/'home'), TMPDIR=str(root/'tmp'), PATH='/usr/bin:/bin',
                   OLLAMA_HOST=f'127.0.0.1:{coach.PORT}', OLLAMA_MODELS=str(root/'models'),
                   OLLAMA_NO_CLOUD='1', OLLAMA_NOPRUNE='1', OLLAMA_CONTEXT_LENGTH='8192',
                   OLLAMA_NUM_PARALLEL='1', OLLAMA_MAX_LOADED_MODELS='1', OLLAMA_KEEP_ALIVE='8m')
        os.chdir(root)
        exe = root/'bin/ollama'
        os.execve(exe, [str(exe), 'serve'], env)
    print('Verified private Ollama and model', coach.MODEL, coach.DIGEST)


if __name__ == '__main__':
    sys.exit(main())
