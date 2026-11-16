# Nodebox

Nodebox is a Windows-first SSH terminal client, with macOS and Linux planned later.

## First working milestone

- Connect to SSH servers with an SSH agent, password, private key, or interactive login prompts.
- Leave the user name blank and enter it in the terminal when the server asks for it.
- Use an interactive terminal in separate session tabs.
- Show up to eight open sessions in Split View and resize each terminal to its pane.
- Use Send to All to broadcast terminal input to connected sessions.
- Switch between active sessions in the left Session Manager.
- Save SSH connection profiles in their own left-side Profiles manager and organize them in collapsible nested folders.
- Customize whether the left navigation and top toolbar show icons only or icons with labels in Settings.
- Save reusable command snippets in the Command Manager.
- Confirm and remember SSH server fingerprints before connecting.
- Save a raw terminal session log to a file.
- Optionally save a profile password in Windows' encrypted credential storage; private key contents are never saved.

## Run on Windows

1. Install the current Node.js LTS release from [nodejs.org](https://nodejs.org/).
2. Open PowerShell in this folder.
3. Run `npm install` once.
4. Run `npm run dev` to open Nodebox.

To build the unpacked Windows app, run `npm run package:win`. Start `release-portable/win-unpacked/Nodebox.exe`.

Session log files contain the raw terminal output, including ANSI control sequences. They may include sensitive information shown by the remote server. Choose where to save each log and stop logging when it is no longer needed.

## Current scope

This first milestone is intentionally SSH-only and implements terminal tabs, split view for up to eight sessions, Send to All, saved session profiles, session and command managers, and session logging. Command shortcuts are planned for a later step.

SSH authentication depends on the target device. **Prompt on connection** asks for a user name in the terminal after the encrypted SSH handshake, before authentication begins. It then displays a password prompt or server-provided keyboard-interactive prompts as needed. Some servers cannot accept a blank user name at all; enter it in **Connection options** for those devices. Standard SSH servers still authenticate the user before opening a shell, while some appliances also show their own login prompts inside the shell.
