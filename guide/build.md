[Kattnip](../README.md) / Development

# Build the desktop kit

Build the Chromium reader, VS Code extension, local service and website from the same checkout. Numbered modules and manifests are used together in the current build.

## Quick check

With Python 3.10+, Pillow and a C++20 compiler, run these from the repository root. Use `CXX` to select the compiler for the first example. Both experiments run without a browser, a model or a Kattis account.

```sh
python3 -IB tests/boundary.py
python3 -IB tests/mathematics003.py
```

[Expected outputs and derivations](experiments.md)

## Full build on Linux x86-64

Start with a fresh checkout and the [desktop prerequisites](../START.md#before-downloading). Use a normal user account. For release parity the baseline is CPython 3.14.10 with zlib-ng 1.3.1, Node 26.15.0, npm and `@vscode/vsce` 4.1.1 available as `vsce` on PATH. Compression tools can change archive bytes even when the unpacked files agree.

```sh
git clone https://github.com/Denoax/Kattnip.git
cd Kattnip
python3 -IB tools/notices014.py
python3 -IB tools/stage-art011.py
python3 -IB build_extension.py
python3 -IB tools/editor023.py
python3 -IB tools/pages023.py
python3 -IB tools/kit023.py
```

| Output | What to compare |
| --- | --- |
| `vscode/Kattnip-023.vsix` | [Staging list](../tools/export022.json) and [final inventory](../tools/export023.json) |
| `Site-023/` | The six website files checked into [docs](../docs/). The empty `.nojekyll` is a Pages marker. |
| `Public-023/` | The browser ZIP, VSIX, service ZIP, complete Linux kit and `SHA256SUMS` |

## Update the website

Edit the [web sources](../client/web/). After the build above, regenerate the site and copy the six output files into [docs](../docs/).

```sh
python3 -IB tools/pages023.py
cp Site-023/* docs/
python3 -m http.server --bind 127.0.0.1 --directory docs 8000
```

Open [the preview](http://127.0.0.1:8000/) and check the download links. Keep `docs/.nojekyll` in place. Pushing the source and updated `docs/` to `main` publishes [the website](https://denoax.github.io/Kattnip/).

## Optional local hints

[The local model helper](../tools/local_model012.py) can stage and start the pinned Ollama runtime for [local coaching](../engine/coach_local.py). It downloads nothing. Use a trusted local distribution with `tools/bin/ollama`, `tools/lib/ollama/` and `models/`. Keep the runtime and model files outside the checkout.

```sh
python3 -IB tools/local_model012.py stage --from-source /path/to/distribution
python3 -IB tools/local_model012.py verify
python3 -IB tools/local_model012.py serve
```

The server uses loopback port 11482. Run `python3 -IB tools/local_model012.py status` in another terminal to check it.

## Test the result

```sh
python3 -IB tests/release023.py
python3 -IB tests/kit_replay023.py Public-023
bash tests/checks023.sh
bash tests/account021.sh
node tests/panel023.cjs
node tests/registration023.cjs
```

Run the namespace tests on a host with working Bubblewrap, user namespaces and private loopback. The replay tests extract the kit. The account suite exercises controlled responses and revocation races. An error starting a sandbox leaves its tests unresolved. Keep those restrictions in place.

To verify the published Linux kit, save the [original downloads](https://github.com/Denoax/Kattnip/releases/tag/v0.23.0) and their checksum file in a separate directory. Run `sha256sum -c SHA256SUMS` there. The published files still use the original links. A new local build uses the current project URLs in the VSIX and setup guide, so its hashes can differ.

[Implementation map](architecture.md) · [License](../LICENSE.txt) · [Third-party notices](../docs/credits.txt)
