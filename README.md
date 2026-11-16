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

## Test SSH locally

Nodebox includes a small SSH demo server that listens only on `127.0.0.1` and is not reachable from other devices on your network.

1. Open a second PowerShell window in this folder and run `npm run demo:ssh`.
2. In Nodebox, choose **SSH** and enter host `127.0.0.1`. Open **Connection options** with the gear button, set the port to `2222`, leave the user name blank, keep **Prompt on connection**, and select **Done**. Then select **Connect**.
3. On the first connection, select **Trust and remember** in the SSH fingerprint prompt. The demo host key is stored locally so it stays the same the next time you run the demo.
4. When the terminal asks for the username and password, enter `demo` and `nodebox-demo`.
5. Try `help`, `whoami`, `date`, or `echo hello`. Start logging, run a few commands, then stop logging and open the saved `.log` file.
6. Type `exit` in Nodebox and press Ctrl+C in the demo server window to stop the local server.

The demo server accepts only the test credentials above and handles a small set of commands. It is for checking Nodebox's SSH connection, terminal input/output, and logging; it is not a general purpose shell.

Session log files contain the raw terminal output, including ANSI control sequences. They may include sensitive information shown by the remote server. Choose where to save each log and stop logging when it is no longer needed.

## Current scope

This first milestone implements SSH, terminal tabs, session and command managers, and session logging. Saved session profiles, split view, Send to All, command shortcuts, Telnet, and serial connections are planned for later steps. The protocol dropdown already shows the planned connection types; SSH is the only supported protocol in this milestone.

SSH authentication depends on the target device. **Prompt on connection** asks for a user name in the terminal after the encrypted SSH handshake, before authentication begins. It then displays a password prompt or server-provided keyboard-interactive prompts as needed. Some servers cannot accept a blank user name at all; enter it in **Connection options** for those devices. Standard SSH servers still authenticate the user before opening a shell, while some appliances also show their own login prompts inside the shell.
