[Kattnip](../README.md) / Architecture

# What happens when you run a check?

![Chromium selects a public problem. VS Code binds the draft. The local service runs C++20.](../assets/figures/handoff.svg)

## The browser chooses the problem

The [reader manifest](../client/extension/manifest.json) declares the extension’s permissions. [The worker](../client/extension/worker.js) handles tab context and [the panel](../client/extension/panel.js) presents the statement and actions. Opening a problem once and following future public tabs are separate choices.

The [launcher](../tools/boot023.py) checks the reader registration and starts the local service. [Pairing](../engine/pairing.py) connects the clients to that service. A pairing code does not establish who owns a Kattis account.

## The editor chooses the file

[File associations](../vscode/attempt017.js) tie a local file to a particular problem. The host checks which document is active. When you start a run, [the extension](../vscode/extension.js) records the attempt, selected problem, active document version and account generation. It checks those again before updating the view.

Try an edit while a check is running. A result for the old version must never describe the changed file. This is why the result belongs to a revision, even when the filename stays the same.

## The service checks one revision

[The HTTP service](../serve.py) routes paired requests on loopback. The [statement reader](../engine/reader016.py) can fetch public content for the editor. It does not import the browser’s cookies. The [editor reader](../vscode/reader016.js) handles available samples. [Custom cases](../engine/personal.py) use your own input and expected output and compare token strings. Some problems need special judging. A local mismatch on those problems may need manual interpretation.

[The runner](../engine/judge.py) compiles and runs C++ in a restricted environment. Source errors, a timeout and a wrong answer have different causes. Save the input as well as the revision when reproducing a discrepancy. A local success covers just the cases run.

## What leaves your machine?

| Action | Scope |
| --- | --- |
| Read a public problem | The browser or service requests public content from Kattis. |
| Check samples | The editor and local service exchange the source revision and checks. An official submission is a separate action. |
| Ask for a hint | [Provider settings](../vscode/providers020.js) and [routing](../engine/coach_route.py) determine the destination. Review the context before sending it. Hosted models may charge for use. |
| Connect or submit | [Account handling](../vscode/account015.js) and [submission](../vscode/submission.js) rely on official responses. A saved snapshot or a local pass cannot verify a live account or an official result. |

Use assistance only where the problem and contest rules permit it. Report a bug with a small example you can share, the installed component versions and the expected result. Keep accounts, unsubmitted solutions and private data out of the report.

[How code questions are located](../engine/insight.md) · [Run the experiments](experiments.md) · [Build](build.md)
