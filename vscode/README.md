# Kattnip for VS Code · 023

Open Kattnip from the Activity Bar or run **Kattnip: Show Kattnip Sidebar** from the Command Palette.

## First run on Linux

1. Keep the previous VSIX and save your work. The Linux kit includes the browser ZIP, the unsigned **Kattnip-023.vsix** and a required Linux service ZIP. Verify the Linux bundle in its own folder with `sha256sum -c SHA256SUMS`.
2. Extract the browser ZIP into a permanent folder. In the browser extensions manager, enable Developer mode, choose **Load unpacked**, select the folder and pin Kattnip. Copy its displayed extension ID.
3. In the intended Microsoft VS Code profile, choose **Extensions → Install from VSIX…** and select **Kattnip-023.vsix**. Open a trusted local folder.
4. Extract the service ZIP separately. Follow its **START.md**. From that folder run `python3 -B start.py /absolute/path/to/reader EXTENSION_ID` using the actual reader folder and ID. The service needs Python 3 with Pillow, g++, Bubblewrap, prlimit and working user namespaces. Keep it running on loopback port 8765.
5. Open [Autori](https://open.kattis.com/problems/autori) in the browser. In its pinned side panel choose **Pair browser**. In the desired Code window choose **Get pairing code**. Enter the eight digits in the browser within 60 seconds. You can use Kattnip without a Kattis account. Follow starts off.
6. Choose **Open in VS Code**. Check the problem title. The one-time Hello World tutorial can be paused or skipped.

## Connect Kattis

Pair the local apps first. Choose **Connect Kattis → Continue on Kattis**. Sign in on the official page. In Code choose **Use saved account** or **Choose Kattis file**. For a new account, download your personal configuration on Kattis first. Keep that file in a private local folder outside the workspace. Read the native account preview before verifying. No program is sent by this step.

If Kattis accepts the configuration without confirming a name, return to your problem. Use the official site for account-dependent work. A partial response never grants direct upload. Check **Troubleshoot** to preview the last response category. If storage is unavailable, unlock the system keyring. Do not choose weaker encryption.

**Bring in my profile** accepts your own selected rows or text export. Review the fields before importing. These are local, user-reported values. They do not sign you in. Display in Chromium requires approval and can be stopped in either app. **Disconnect account** leaves your personal file and official browser session in place. Retry if removal of a saved entry fails.

## Drafts and local checks

Use **Start a Draft** to create a C++20 file. **Use This C++ File Privately** associates an existing document. **Choose Problem from File** reopens a saved mapping. When a file belongs to an archived exercise, **Open file only** preserves the original record and unsaved edits. Use **Save As** to make a separate file for a different problem.

**Run Local Checks** needs a matching draft and a working local checker. Published samples and personal cases are separate. Sample results describe only those examples. Inspect the file and revision before acting on a diagnostic. Save a private case backup explicitly if you need it after restarting.

**Share This C++ Buffer Live** is optional. Review the file and problem before starting. Sharing replaces that problem’s checkpoint with the complete buffer, including unsaved text. Never share secrets or restricted contest material. Stop sharing before changing files.

## Help and models

Choose **Hint** while working on a draft. In the browser, select a passage in the reader and choose **Hint**. Review the active model, billing and proposed content before sending. Local inference requires a compatible installed runtime. A hosted provider can charge your account. Classroom offers a guided trace when the evidence supports it.

## Recovery

Use the menu to manage the connection. If the service stops, preserve local edits, restart it following **START.md** and reconnect. A service restart ends the current pairing and clears volatile checkpoints. A profile upgrade retains the extension ID `local-practice.kattis-engine`. To roll back, preserve drafts and cases first, then restore the matching previous VSIX, browser folder and service together.
