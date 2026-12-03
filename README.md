# Nodebox

Nodebox is a Windows-first SSH, Telnet and serial terminal client designed for working with network devices. It brings sessions, saved commands and multi-session workflows together in one workspace.

## Download Nodebox for Windows

**[Download Nodebox v0.3.0 (Windows 64-bit ZIP)](https://github.com/kaLLabuNNga/nodebox/releases/download/v0.3.0/Nodebox-0.3.0-windows-x64.zip)**

1. Download the ZIP and extract it completely.
2. Open the extracted folder and start `Nodebox.exe`. The app uses the Microsoft Edge WebView2 Runtime.

This is an unsigned preview release. Windows may show a security warning. No Node.js installation is needed to run the downloaded app. For release notes and other versions, see [Releases](https://github.com/kaLLabuNNga/nodebox/releases).

## Features

- Connect to SSH servers with an SSH agent, password, private key, or interactive login prompts.
- Connect to Telnet devices and enter login details in the terminal, or select a saved login for standard username and password prompts.
- Leave the user name blank and enter it in the terminal when the server asks for it.
- Use an interactive terminal in separate session tabs.
- Show up to eight open sessions in Split View and resize each terminal to its pane.
- Use Send to All to broadcast terminal input and Command Manager commands to selected connected sessions.
- Switch between active sessions in the left Session Manager.
- Save SSH and Telnet connection profiles in the Session Manager and organize them in collapsible nested folders.
- Search, duplicate and move saved profiles, and save connected sessions as profiles.
- Resize the manager panel and reorder profiles and folders with drag and drop.
- Reconnect a disconnected session in the same tab using the reconnect button or the R key.
- Customize whether the left navigation and top toolbar show icons only or icons with labels in Settings.
- Save reusable command snippets in the Command Manager, organized in searchable folders.
- Edit session profiles and commands in dedicated dialogs.
- Confirm and remember SSH server fingerprints before connecting.
- Save a raw terminal session log to a file.
- Optionally save a profile password in Windows' encrypted credential storage; private key contents are never saved.
- Store multiple saved logins and select a default login.
- Automatically copy terminal selections and paste using the right mouse button.
- Adjust the terminal font, size, spacing, colors, cursor, scrollback, keyboard shortcuts and clipboard behavior under **Settings → Terminal customization**. Preview the colors on a Cisco interface table before saving.
- Highlight Cisco CLI status, interface names, addresses and configuration keywords by default; disable highlighting in Settings if preferred.

## Status and roadmap

Nodebox is an early preview and supports **SSH, Telnet and serial consoles on Windows**. macOS and Linux support is planned.

For a serial console, choose **Serial** and select your adapter's COM port. Before connecting, use **Connection options** to adjust the defaults of 9600 baud, 8 data bits, no parity, 1 stop bit and no flow control. Use **Refresh COM ports** there to rescan after plugging in an adapter.

SSH authentication depends on the target device. **Prompt on connection** asks for a user name in the terminal after the encrypted SSH handshake, before authentication begins. It then displays a password prompt or server-provided keyboard-interactive prompts as needed. Some servers cannot accept a blank user name at all; enter it in **Connection options** for those devices. Standard SSH servers still authenticate the user before opening a shell, while some appliances also show their own login prompts inside the shell.

SSH-level keepalive requests are disabled for compatibility with devices that do not respond during long-running operations. A lost connection may therefore take longer to detect.

## Security and privacy

Profiles, commands, preferences and remembered SSH server fingerprints are stored locally on the computer. Saved passwords are encrypted using Windows protection. Session logs contain raw terminal output and may include sensitive information; choose their storage location accordingly.

When connecting to a new device, verify its fingerprint through a trusted channel before choosing **Trust and remember**. Nodebox warns if a remembered key changes.

Telnet is unencrypted: commands and login details are transmitted in clear text. Use SSH where possible, and use Telnet only on a trusted network.

For Telnet, saved logins respond once to standard `Username:`, `Login:` and `Password:` prompts during the first minute. For other prompts, enter the login details manually.

## Build the Tauri version on Windows

The source builds a native Rust application with the existing Nodebox interface in Microsoft Edge WebView2. Version 0.2.0 is the first Windows release built with Tauri.

Install Rust for the Windows MSVC target, Visual Studio C++ Build Tools with the Windows SDK, Node.js 22.12 or newer, and pnpm. Run these commands in the repository:

```powershell
pnpm install --frozen-lockfile
pnpm run package:win
```

Open `Nodebox.exe` in the folder printed by the build. Windows needs the Microsoft Edge WebView2 Runtime.

Choose **Dark** or **Light** in Settings. Use **Syntax highlighting** to edit the built-in colors and add case-insensitive literal matches. To change a terminal shortcut, click its binding in **Terminal customization** and press the desired key combination.

## Feedback and issues

Found a problem or have an idea? [Open an issue](https://github.com/kaLLabuNNga/nodebox/issues). Please include your Nodebox version, Windows version, device model and software version where relevant, and steps to reproduce the issue. Remove passwords, IP addresses, hostnames and other sensitive information from screenshots and logs before sharing them.
