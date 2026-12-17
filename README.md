<a href="https://denoax.github.io/Kattnip/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="./assets/banner/kattnip-still.webp"><img src="./assets/banner/kattnip.webp" width="100%" alt="Kattnip — open the project website"></picture></a>

<div align="center">

**A C++ practice engine for Kattis.**<br>Send a problem from your browser to VS Code and run its samples locally.

**[Download for Linux](https://github.com/Denoax/Kattnip/releases/download/v0.23.0/Kattnip-023-Linux-x86_64.zip)** · [Setup](START.md) · [Website](https://denoax.github.io/Kattnip/)

</div>

![Kattnip's browser reader and VS Code extension running an offline example. For input 5, the program prints 10 instead of 25.](assets/workspace.png)

## Solving a problem

Open a public problem on [Kattis](https://open.kattis.com/) and choose **Open in VS Code** in the Kattnip sidebar. Pick a C++ file or start a new one. The statement and samples stay beside your code.

**Run checks** compiles your file locally and shows the first difference. In the example above, the program adds five to itself instead of squaring it. Change `n + n` to `n * n`, save and run again.

You can add your own cases or [ask for a hint](vscode/README.md#help-and-models). Local checks work without a Kattis account. Only Kattis can give an official verdict.

## Source code

[Chromium reader](client/extension/) · [VS Code extension](vscode/) · [Local service](serve.py) · [Engine](engine/) · [Website](client/web/) · [GitHub Pages](docs/) · [Tests](tests/)

[Watch the walkthrough](https://denoax.github.io/Kattnip/#how) · [How it works](guide/architecture.md) · [Worked examples](guide/experiments.md) · [Build from source](guide/build.md) · [Releases](https://github.com/Denoax/Kattnip/releases) · [License](LICENSE.txt) · [Credits](docs/credits.txt)
