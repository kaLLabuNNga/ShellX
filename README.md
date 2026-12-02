# Nodebox

Nodebox is a Windows-first SSH terminal client, with macOS and Linux planned later.

## Download Nodebox for Windows

**[Download Nodebox v0.1.3 (Windows 64-bit ZIP)](https://github.com/kaLLabuNNga/nodebox/releases/download/v0.1.3/Nodebox-0.1.3-windows-x64.zip)**

1. Download the ZIP and extract it completely.
2. Open the extracted folder and start `Nodebox.exe`.

This is an unsigned preview release. Windows may show a security warning. No Node.js installation is needed to run the downloaded app. For release notes and other versions, see [Releases](https://github.com/kaLLabuNNga/nodebox/releases).

## First working milestone

- Connect to SSH servers with an SSH agent, password, private key, or interactive login prompts.
- Leave the user name blank and enter it in the terminal when the server asks for it.
- Use an interactive terminal in separate session tabs.
- Show up to eight open sessions in Split View and resize each terminal to its pane.
- Use Send to All to broadcast terminal input and Command Manager commands to selected connected sessions.
- Switch between active sessions in the left Session Manager.
- Save SSH connection profiles in the Session Manager and organize them in collapsible nested folders.
- Search, duplicate and move saved profiles, and save connected sessions as profiles.
- Resize the manager panel and reorder profiles and folders with drag and drop.
- Reconnect a disconnected session in the same tab using the reconnect button or the R key.
- Customize whether the left navigation and top toolbar show icons only or icons with labels in Settings.
- Save reusable command snippets in the Command Manager, organized in searchable folders.
- Edit session profiles and commands in dedicated dialogs.
- Confirm and remember SSH server fingerprints before connecting.
- Save a raw terminal session log to a file.
- Optionally save a profile password in Windows' encrypted credential storage; private key contents are never saved.

## Develop on Windows

1. Install the current Node.js LTS release from [nodejs.org](https://nodejs.org/).
2. Open PowerShell in this folder.
3. Run `npm install` once.
4. Run `npm run dev` to open Nodebox.

To build the unpacked Windows app, run `npm run package:win`. Start `release-portable/win-unpacked/Nodebox.exe`.

Session log files contain the raw terminal output, including ANSI control sequences. They may include sensitive information shown by the remote server. Choose where to save each log and stop logging when it is no longer needed.

## Current scope

This first milestone is intentionally SSH-only and implements terminal tabs, split view for up to eight sessions, Send to All, saved session profiles, session and command managers, and session logging. Command shortcuts are planned for a later step.

SSH authentication depends on the target device. **Prompt on connection** asks for a user name in the terminal after the encrypted SSH handshake, before authentication begins. It then displays a password prompt or server-provided keyboard-interactive prompts as needed. Some servers cannot accept a blank user name at all; enter it in **Connection options** for those devices. Standard SSH servers still authenticate the user before opening a shell, while some appliances also show their own login prompts inside the shell.

SSH-level keepalive requests are disabled for compatibility with devices that do not respond during long-running operations. A lost connection may therefore take longer to detect.
