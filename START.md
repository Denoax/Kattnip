[Kattnip](README.md) / Installation

# Get to your first sample check

The Linux kit contains a Chromium reader, a VS Code extension and the service that runs C++20. Keep all three in the same version. Allow a few minutes for manual setup. An account and a model are optional.

## Before downloading

Use Linux x86-64, Microsoft VS Code Stable 1.147.0 or newer and a Chromium browser with the side panel API enabled (116 or newer). The service needs Python 3.10+ with Pillow, `/usr/bin/g++` with C++20 support, Bubblewrap with unprivileged user namespaces, `libseccomp.so.2`, `prlimit`, `flock` and `gio`. Leave IPv4 loopback port 8765 available. Optional account features need a working Secret Service keyring.

## 1. Verify the kit

Download the [Linux kit](https://github.com/Denoax/Kattnip/releases/download/v0.23.0/Kattnip-023-Linux-x86_64.zip) and its [checksums](https://github.com/Denoax/Kattnip/releases/download/v0.23.0/SHA256SUMS) together in a new private folder you can keep. To compile the project yourself, follow the [build guide](guide/build.md).

```sh
grep -F '  Kattnip-023-Linux-x86_64.zip' SHA256SUMS | sha256sum -c -
```

Continue only if the kit reports `OK`. Then check each member before extracting the components.

```sh
unzip Kattnip-023-Linux-x86_64.zip -d Kattnip-023
cd Kattnip-023
sha256sum -c SHA256SUMS
```

Stop if anything fails. Once each file reports `OK`, run the following in the same folder.

```sh
unzip Kattnip-023-browser.zip -d reader
unzip Kattnip-023-service.zip -d service
```

## 2. Install both extensions

**Chromium** — Open `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select `reader`, the folder containing `manifest.json`. Pin Kattnip and copy the extension ID. Leave file URL access and incognito access off. Keep this folder in place.

**VS Code** — In your preferred profile, open Extensions → … → **Install from VSIX…** and choose `Kattnip-023.vsix`. The VSIX is unsigned. Check that you have the verified `local-practice.kattis-engine` package, version 0.23.0. Open a trusted local folder that contains your own work.

## 3. Start the service

Replace `EXTENSION_ID` with the actual ID you copied. Run as your normal user and leave the terminal open.

```sh
cd service
/usr/bin/python3 -B start.py "$PWD/../reader" EXTENSION_ID
```

Wait for the isolated C++ sample and the listening service. If the sandbox check fails, fix the missing dependencies or ask your administrator about user namespaces. Keep isolation enabled.

## 4. Pair and run

1. Open [Autori](https://open.kattis.com/problems/autori) in Chromium. In the Kattnip panel choose **Pair browser**.
2. In the Kattnip sidebar in VS Code choose **Get pairing code**. Enter the eight digits in Chromium within 60 seconds and choose **Pair devices**. If the code expires, start again in Chromium.
3. Choose **Open in VS Code**. Check the problem title, select a saved C++ file or create a draft, and bind it to the problem.
4. Run the samples. Compare expected and actual output, then change your file and run again. Watching future tabs is a separate opt-in.

If content is missing, use the official problem page. Keep codes, credentials and private files out of screenshots and bug reports.

## Next time

Save your work before stopping the service with Ctrl+C. On restart, run the same command from `service` and renew pairing as needed. Run just one service. If another instance owns the port, save its work before closing it.

For upgrades, keep the previous reader folder, VSIX, service and private work. Disable the old reader before loading the new one. Check the [reader migration steps](tools/START023.md#move-your-reader) if the extension ID changes. To roll back, stop the new service and restore the previous matching components and reader ID. To uninstall, remove the extensions from their managers and stop the service. Your files remain yours to keep.

[Editor commands](vscode/README.md) · [Data flow](guide/architecture.md) · [Release files](https://github.com/Denoax/Kattnip/releases/tag/v0.23.0)
