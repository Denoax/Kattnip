# Get started with Kattnip 0.23.0

Use a permanent, private folder on Linux x86-64. Download [SHA256SUMS](https://github.com/Denoax/Kattnip/releases/download/v0.23.0/SHA256SUMS) from [the release](https://github.com/Denoax/Kattnip/releases/tag/v0.23.0). Choose one path below. For a source build, follow the [build guide](https://github.com/Denoax/Kattnip/blob/main/guide/build.md).

## Three separate downloads

Save the Chromium ZIP, VSIX and service ZIP beside SHA256SUMS. In that folder run

    grep -E '  Kattnip-023(-browser.zip|-service.zip|.vsix)$' SHA256SUMS | sha256sum -c -

Require three OK results before continuing to Check your system. No complete kit is needed.

## Complete kit

Save the Linux kit beside SHA256SUMS. In that folder run

    grep '  Kattnip-023-Linux-x86_64.zip$' SHA256SUMS | sha256sum -c -
    unzip Kattnip-023-Linux-x86_64.zip -d Kattnip-023
    cd Kattnip-023
    sha256sum -c SHA256SUMS

Require OK for the kit and every member. Stop on any mismatch.

## Check your system

Linux x86-64 desktop, Microsoft VS Code Stable 1.147.0 or later, a Chromium-based browser with the side panel API (Chromium 116 or later with the API enabled), Python 3.10 or later with Pillow, a C++20 compiler at /usr/bin/g++, Bubblewrap with working unprivileged user namespaces, libseccomp.so.2, prlimit, flock and gio are required for the full experience. Use a working Secret Service keyring for optional accounts. The editor uses its own Node zlib CRC helper or an included IEEE CRC fallback. No system Node or model server is required for local checking. Port 8765 on IPv4 loopback must be free.

1. Extract the browser ZIP with `unzip Kattnip-023-browser.zip -d reader`. Open `chrome://extensions` in Chrome or Chromium, enable Developer mode and **Load unpacked**. Select the reader folder containing manifest.json. Pin Kattnip and copy the extension ID shown in the manager. Open Details. Turn off Allow access to file URLs and Allow in Incognito if shown.
2. In the desired Code profile use **Extensions → … → Install from VSIX…**. Select **Kattnip-023.vsix**. This is an unsigned manual install of local-practice.kattis-engine, version 0.23.0. Only approve a file you have verified. If prompted to trust a workspace, continue only for your own local practice folder and the verified VSIX.
3. Extract the service and run the following, replacing EXTENSION_ID with that exact ID. Use your regular user account.

       unzip Kattnip-023-service.zip -d service
       cd service
       /usr/bin/python3 -B start.py "$PWD/../reader" EXTENSION_ID

   Wait for the isolated C++20 sample and the listening service. Leave this terminal running. If another service owns the port, save ongoing work and stop it through its own controls before retrying. If isolation fails, check the required packages and user namespace support with your administrator. Keep the sandbox enabled.
4. Open a permitted public problem such as [Autori](https://open.kattis.com/problems/autori) in Chromium. Open Kattnip and choose **Pair browser** first. In the intended Code window open the Kattnip sidebar and choose **Get pairing code**. Enter the eight digits in the browser within 60 seconds and choose Pair devices. If they expire start again in Chromium. No Kattis account is required.
5. Choose **Open in VS Code** for a one-time handoff. Follow is a separate opt-in. Check the title and select a saved C++ file in the trusted folder. Bind the named file, check samples, read the first difference, edit and check again. These are local checks. If the problem or media is unavailable, use the official page. Never work around a site restriction.

Account features depend on official responses. Only verify your own configuration privately in Code. A manual profile snapshot is separate from authentication. Remote models require your own connection, review and consent and may cost money. Local inference needs its own compatible service. No provider is needed for pairing. Do not share codes, configuration files, saved work or account screens.

## Upgrade, restart and remove

Save files, drafts, cases and timed work first. Resolve pending deliveries privately without automatically resending. Back up the existing service data and the earlier folders and VSIX. Unpair and stop the foreground process with Ctrl+C. Pairings and in-memory work can end on shutdown. Disable the previous reader before loading the new one. Install the new VSIX in each chosen profile and reopen Code. Only run one hub. Repeat steps 3 and 4 on restart, omitting the extraction. For removal, disable or remove the extensions in their managers and stop the service. Keep private data and source files. For rollback reinstall the previous VSIX, enable the previous reader, restart its matching service against the original saved directory and pair again. Never overwrite newer work.



## Move your reader

Check files with `sha256sum -c SHA256SUMS` in the extracted service folder. The separate same-named file in the Linux bundle verifies downloads there.

Save drafts, cases and any timed work before stopping the service. Record the earlier ID from your extension manager or the private brave.id file in ~/.local/share/kattis-engine/023-everyday/data. Disable the old reader. Load the new reviewed folder in the browser manager and check its ID. To cancel, leave the service stopped and keep the old folder. To confirm, run the following from the service directory, replacing all three values.

    /usr/bin/python3 -B start.py /absolute/new/reader NEW_ID --replace-reader PREVIOUS_ID

A failed preflight keeps the old registration. Success saves the previous ID in the private data directory and requires fresh pairing. To reverse the move, stop after saving work and run the same command with the original folder and exchanged IDs. On subsequent starts leave out the replacement option.

If your browser or organization disables Developer mode or the side panel, contact your administrator or use a supported desktop browser. The unpacked reader has no automatic updates. Download all three matching versions for an upgrade. Use a new permanent folder to keep the old one available for rollback.
