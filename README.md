# Nodebox

Nodebox is a Windows-first SSH terminal client, with macOS and Linux planned later.

## First working milestone

- Connect to SSH servers with an SSH agent, password, private key, or interactive login prompts.
- Leave the user name blank and enter it in the terminal when the server asks for it.
- Use an interactive terminal in separate session tabs.
- Switch between active sessions in the left Session Manager.
- Save reusable command snippets in the left Command Manager and send them to the active terminal.
- Confirm and remember SSH server fingerprints before connecting.
- Save a raw terminal session log to a file.
- Keep passwords and private key contents out of saved settings.

## Run on Windows

1. Install the current Node.js LTS release from [nodejs.org](https://nodejs.org/).
2. Open PowerShell in this folder.
3. Run `npm install` once.
4. Run `npm run dev` to open Nodebox.

To build the unpacked Windows app, run `npm run package:win`. Start `release-portable/win-unpacked/Nodebox.exe`.

Session log files contain the raw terminal output, including ANSI control sequences. They may include sensitive information shown by the remote server. Choose where to save each log and stop logging when it is no longer needed.

## Current scope

This first milestone is intentionally SSH-only and implements terminal tabs, session and command managers, and session logging. Saved session profiles, split view, Send to All, and command shortcuts are planned for later steps.

SSH authentication depends on the target device. **Prompt on connection** asks for a user name in the terminal after the encrypted SSH handshake, before authentication begins. It then displays a password prompt or server-provided keyboard-interactive prompts as needed. Some servers cannot accept a blank user name at all; enter it in **Connection options** for those devices. Standard SSH servers still authenticate the user before opening a shell, while some appliances also show their own login prompts inside the shell.
