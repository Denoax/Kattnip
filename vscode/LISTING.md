# Kattnip

Open a public Kattis problem beside your C++20 solution. Run its samples, inspect the first difference and ask for a hint when you need one.

**Free extension for Microsoft VS Code on Linux x86-64.** Pair it with the [Chromium reader and local service](https://denoax.github.io/Kattnip/#setup). Install the reader manually from the project ZIP. A Kattis account and a model are optional for local sample checks.

## First problem

1. Install Kattnip in the VS Code profile where you write C++. Open a trusted local folder.
2. Follow the [setup guide](https://github.com/Denoax/Kattnip/blob/main/START.md) to load the reader and start the service. You need a C++20 compiler and the Linux isolation tools listed there.
3. Visit [Autori](https://open.kattis.com/problems/autori). Open the reader, choose **Pair browser**, then choose **Get pairing code** in VS Code. Enter the eight digits in the browser within 60 seconds.
4. Choose **Open in VS Code**. Check the title and start a draft or use your own saved C++ file. Run the local checks.

## When a sample fails

Compare the expected and actual values. If you need a clue, choose **Hint** and review what will be shared with your configured model. You edit the file. A passed sample covers that input. Kattis determines the official verdict on submission.

## Data and cost

Local checks use your local service. Sharing, Kattis account features and model access have their own controls. Review the destination before sending code or a question. Optional hosted providers can charge for use. Keep your Kattis configuration and credentials private.

[Project and setup](https://github.com/Denoax/Kattnip) · [Credits and licenses](https://denoax.github.io/Kattnip/credits.txt)
