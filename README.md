# ShellX

ShellX is a Windows x64 terminal for managing switches, routers and servers. Connect over SSH, Telnet or serial, open a local PowerShell session and work in up to eight panes at once. The built-in SFTP file manager uses your SSH connection to transfer files and folders.

**[Download ShellX for Windows](https://github.com/kaLLabuNNga/ShellX/releases/latest)** · [Release notes](https://github.com/kaLLabuNNga/ShellX/releases) · [Report a problem](https://github.com/kaLLabuNNga/ShellX/issues/new)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/shellx-screenshot-light.png">
  <img src="docs/shellx-screenshot.png" alt="ShellX showing a switch interface table with highlighted port states, three colored session tabs, saved profiles and recent commands.">
</picture>

[Installation](#install-and-update-shellx) · [Connections](#connect-to-a-device) · [SFTP](#transfer-files-over-ssh) · [Profiles and commands](#keep-devices-and-commands-organized) · [Backups](#back-up-or-transfer-your-device-library) · [Multiple sessions](#work-across-sessions) · [Shortcuts](#terminal-shortcuts-and-logging) · [Privacy](#optional-usage-statistics) · [Help](#help-and-feedback)

## Install and update ShellX

Open the [latest release](https://github.com/kaLLabuNNga/ShellX/releases/latest) and choose one file under **Assets**. You need Windows x64 and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).

| Edition | File | Getting started |
| --- | --- | --- |
| Installer | `ShellX-<version>-windows-x64-setup.exe` | Run the installer for your Windows account. Choose this edition for in-app updates. |
| Portable | `ShellX-<version>-windows-x64.zip` | Extract the whole ZIP to a folder and open `ShellX.exe`. |

You can ignore `-updater.exe`, `.sig` and `latest.json` for manual installation. ShellX verifies in-app updates with a Tauri signature. Windows SmartScreen may still warn about downloads without a Windows publisher signature.

ShellX checks for updates at startup. To check manually, open **Settings → Updates → Check for updates**. Finish any transfers and save your work before updating.

- **Installed copy** — Select **Install update…** and confirm. ShellX closes your sessions during installation.
- **Portable copy** — Select **Open downloads**, download the new ZIP, close ShellX and replace the extracted files.
- **Versions 0.9.0–0.9.2** — These versions use the previous update URL. Download the latest installer or ZIP manually once.

## Connect to a device

1. Choose **SSH** in the title bar, enter the device address or DNS name and press **Enter** or click **Connect**.
2. On the first connection, verify the SHA-256 fingerprint with the device administrator or through a trusted console before choosing **Trust and remember**.
3. Sign in when prompted. To reuse the connection, right-click its tab and choose **Save as profile…**.

Use the sliders beside **Connect** for **Connection options**, including the login and port (SSH defaults to 22, Telnet to 23). The gear opens **Settings**. The chevron on the right shows or hides session actions.

| Connection | Options |
| --- | --- |
| SSH | Use an interactive prompt, a password, a private key file or an SSH agent. For key files, choose the private key when connecting. |
| Telnet | Enter the address and press **Enter**. Sign in at the device prompt or choose a saved login for standard username and password prompts. Telnet sends credentials and commands in plain text. Use it only on a trusted network. |
| Serial | Plug in the console adapter, choose **Serial** and select its COM port. Refresh the port list and match the device settings in **Connection options**. Defaults are 9600 baud, 8 data bits, no parity, 1 stop bit and no flow control. |
| Local | Choose **Local terminal** in the title bar to start Windows PowerShell on this PC. Local sessions are excluded from **Send to All**. |

**If an SSH host key changes**, ShellX shows the old and new fingerprints. Verify the new one independently before choosing **Replace trusted key**.

Choose **No saved login** in **Connection options** to ignore your default account for quick connections, even after restarting ShellX. Saved profiles use their own login settings. If a password profile has no stored SSH password, enter it in the terminal after host verification. Press **Ctrl+C** at the SSH username or password prompt to cancel.

For devices that require a second factor, enter the response in the session tab. Recognized one-time codes appear as you type. ShellX clears the field after submission and keeps the response out of terminal history and session logs.

## Transfer files over SSH

Select a connected **SSH** tab and click **SFTP** in the left rail. The server must support SFTP. **Sidebar** shows server files beside the terminal. Choose **Split** to see the server on the left and your PC on the right. Drag the **Terminal** bar to resize the terminal below them.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/shellx-sftp-light.png">
  <img src="docs/shellx-sftp.png" alt="ShellX in Split view with a server backup directory on the left, a local Windows folder on the right, two transfers in the queue and the SSH terminal below.">
</picture>

### Copy files and folders

- **Choose a destination.** Open a folder by double-clicking it. Downloads go to your Windows Downloads folder until you choose another folder under **Download to** or in the **Local** pane.
- **Start a transfer.** Select files or folders with **Ctrl+click**, then choose **Download** or **Upload**. Double-clicking a regular file starts a transfer immediately.
- **Drag and drop.** Drag between the two lists or from Windows Explorer into the server list. Drop on a folder to copy into it, or on the list background to use the current directory. In **Sidebar**, drag server items onto **Download to** or use **… → Upload folder…**.
- **Manage folders.** Use **New folder** on either side. Right-click a server item to rename or permanently delete it. Only empty directories can be deleted.

### Manage transfers

**Files** expands the queue. Pause, resume or cancel items under **Transfers**. Click **SFTP** again to return to the terminal. Switching views or tabs leaves transfers running. Disconnecting ends the queue for that session.

Each folder has one queue entry and includes empty subfolders. ShellX skips links and special files. **ShellX does not overwrite files or merge folders.** If the destination name already exists, rename the item or choose another folder and retry. Cancelling leaves completed files and folders in place. An interrupted upload may leave a temporary `.part` file on the server.

## Keep devices and commands organized

- **Profiles** lists saved SSH and Telnet connections. Use **New** to add a profile or folder. Right-click a folder and choose **Open all sessions** to start its profiles and those in subfolders in parallel. Each tab handles its own login. ShellX prompts for private key files one profile at a time.
- **Active** lists open sessions. Use **+** beside an SSH or Telnet session to save it as a profile. Drag navigation labels or tabs to reorder them.
- **Settings → Connections → Manage logins…** lets you save reusable credentials and choose a default account. Passwords are stored locally in Windows Credential Manager. Deleting a shared login switches linked profiles to interactive sign-in.
- **Commands** keeps frequently used commands in searchable folders. Check the recipients above the list before selecting a command. Right-click a saved command or use **···** beside a profile to edit or duplicate it.

### Tab colors

In a new or existing profile, choose **Tab color** from eight presets or use **Custom**. The first swatch restores the default. Backups include profile colors. Older ShellX builds may reject backups containing the new color field.

Right-click a tab and choose **Tab color…** to change just that tab until you close it. For a saved connection, check **Save as profile color** to update the profile and all its tabs that follow the profile color. Other tabs with their own colors keep them.

### Recent Commands

By default, **Recent Commands** shows the last 100 distinct commands across sessions, newest first. The list stays below **Profiles**, **Active** or **Commands** as you switch views. Click its heading to collapse it or drag the divider to change its height.

- **Click** a command to insert it for editing, or **double-click** to run it.
- **Right-click** to copy it, save it in the Command Manager, remove it or clear the history.
- With **Send to All** on, check the selected devices first. Both actions use the same targets as typed input. If ShellX detects unfinished input or a change of recipients between clicks, check each terminal before pressing **Enter**.

**ShellX saves history in plain text on this PC.** It survives restarts and stays out of backup exports. ShellX uses text echoed by the terminal and commands queued from the Command Manager. Hidden input, multiline pastes and some edits may be missing. Filters skip recognized sensitive commands but can miss secrets.

Under **Settings → Recent Commands**, you can set the limit from 1 to 1,000, pause recording or clear the history. Turning recording off hides the list and keeps existing entries. Reducing the limit removes older entries.

## Back up or transfer your device library

Open **Settings → Import & Export** and select **Export…** to save profiles, commands, folders and login assignments.

| Export option | What the file contains |
| --- | --- |
| **Include saved passwords** unchecked (default) | Readable JSON. Anyone with the file can read device addresses, usernames and command text, including secrets written in commands. |
| **Include saved passwords** checked | The entire backup, including saved device passwords, is encrypted with a separate backup password. Keep that password safe. You need it to restore the file. |

To restore a backup or move to another PC, open **Settings → Import & Export** on the destination PC.

1. Select **Import… → Choose file…**, open the backup and enter the backup password if prompted.
2. Review the preview. Existing entries are skipped by default. Choose **Update existing entries** to apply changes to matching records. Check hosts, ports, protocols and login assignments before approving password reuse.
3. Confirm the import. A backup without passwords preserves passwords already stored on that PC. ShellX saves imported passwords in Windows Credential Manager. Select your private key files on the destination PC and verify SSH server fingerprints when connecting.

If an older profile has an invalid host, the preview names it. A recovery export keeps all profiles, with or without passwords. Correct the host in the profile editor before connecting. If a profile or login change fails, check the message and retry. ShellX attempts to restore the previous password if the library cannot be saved.

## Work across sessions

### Layouts and group input

- **Layout** on the tab bar offers a single terminal, two terminals side by side or stacked, and a four-terminal grid. Open **More layouts** with the chevron for 3, 5, 6, 7 or 8 panes.
- **Switch panes.** Select a tab outside the layout to replace the session in the outlined pane. The previous session stays open. Use the selector below a pane to see full destinations or swap two visible sessions. Session numbers stay with their tabs when you reorder them.
- **Send to All** sends typed input, saved commands and recent commands to multiple devices. Click the target count to choose recipients. Check the amber tab icons before typing. PowerShell input stays local. Returning to a connected device resumes group input. Reconnecting preserves the selection. Closing the last device tab turns **Send to All** off.

If ShellX cannot queue a command, it names the affected sessions and does not retry automatically. Check the device output before sending again. A queued command can still fail on the device.

### Safe Paste

**Safe Paste** opens an editor only for multiline text. Check the recipients and edit the commands before choosing **Paste**, or press **Esc** to cancel. ShellX removes trailing line breaks by default. Clear **Remove trailing line breaks** to keep them. Internal line breaks can still execute commands. A change to the targets or their input while the editor is open cancels the paste.

Single commands paste directly without trailing line breaks, including with **Send to All**. For interactive authentication prompts, paste one response at a time. Multiline responses are blocked while Safe Paste is on.

Safe Paste is on by default. Turn it off in **Settings → Terminal** to paste directly with all line breaks intact. It applies to pasting into terminals, including right-click paste and keyboard shortcuts. Saved commands and Recent Commands keep their existing behavior.

### Connection duration and reconnects

The status bar shows the number of open sessions, the focused connection and its duration in hours, minutes and seconds. Switching tabs preserves each timer. A reconnect starts a new timer.

Under **Settings → Connections**, toggle **Automatic reconnect** for interrupted SSH and Telnet connections. It is off by default. When enabled, ShellX retries up to three times. Edit a saved profile and set **Automatic reconnect** to **On** or **Off** to override the global setting, or select **Use global setting** to follow it.

Right-click a tab to restart or duplicate its session. If a connection fails, press **R** in that terminal to reconnect in the same tab.

ShellX reads saved passwords again for each connection, including retries and duplicates. If you entered an SSH password or key passphrase manually, enter it again when prompted. If you changed the target or login assignment of a password profile, open the updated profile to start a new session.

## Terminal shortcuts and logging

| Default shortcut | Action |
| --- | --- |
| **Ctrl+F** | Find text in the terminal history. |
| **Ctrl+Shift+C** | Copy the selection. |
| **Ctrl+Shift+V** | Paste from the clipboard. |

- **Save previous output.** Right-click the tab and choose **Save terminal output…** to export the text still in its history as a UTF-8 text file.
- **Record from now on.** Choose **Start logging** in the toolbar.
- **Record new sessions automatically.** Enable **Global Logging** in the upper-right toolbar or under **Settings → Logging**. Each new connection or reconnect gets a log named after the profile or device and the local date and time. The default folder is **Documents → ShellX Logs**. Profiles can override both automatic logging and the folder.

## Customize the terminal

- **Settings → Appearance** switches between light and dark themes.
- **Settings → Terminal → Customize…** lets you adjust the font, size, line spacing, cursor, colors, history length and keyboard shortcuts. By default, releasing the mouse after selecting text copies it and right-clicking pastes it. You can turn either action off here.
- **Settings → Terminal → Syntax highlighting → Configure…** lets you change Cisco highlighting and define custom matches. Cisco highlighting is enabled by default to help you spot interface names and port states.

## Optional usage statistics

The first time you open a version with usage statistics, choose **Allow statistics** or **No thanks**. Escape declines on first launch. ShellX works either way. In **Settings → Privacy**, use the checkbox or select **Show consent dialog again** to review your choice. When you reopen the dialog, Escape keeps your current setting.

After you opt in, ShellX sends app starts, successful connections (SSH, Telnet, serial or local) and layout selections (pane count and stacking) to PostHog EU. Each event includes the app version and a random installation ID so returning installations can be counted. PostHog receives the source IP address as part of the network request. ShellX requests no IP geolocation or person profiles. It sends no connection targets, commands, credentials or terminal contents and does not record screens.

Turning sharing off stops future events and removes the ID locally. Previously sent events remain in PostHog. Turning sharing back on creates a new ID. Neither the ID nor the preference is part of a library backup.

## Help and feedback

| Problem | What to check |
| --- | --- |
| **SFTP** is unavailable | Select a connected SSH tab. SFTP is unavailable for Telnet, serial and local sessions. |
| **Server declined SFTP** | Check with the server administrator that the SFTP subsystem is enabled and allowed for your account. SSH shell access alone may still work. |
| A serial adapter is missing | Connect the adapter, select **Serial** and refresh the COM port list in **Connection options**. |
| A connection dropped | Focus the failed terminal and press **R** to reconnect. Check the [reconnect settings](#connection-duration-and-reconnects) for automatic retries. |

[Open a GitHub issue](https://github.com/kaLLabuNNga/ShellX/issues/new) to report a bug or suggest an improvement. For bugs, include the ShellX version from **Settings → Updates**, your Windows version, the connection type and the steps to reproduce the problem. Remove passwords, keys, hostnames and other private information from logs and screenshots before sharing them.

If ShellX helps you, star this repository or share [the download page](https://github.com/kaLLabuNNga/ShellX/releases/latest) with a colleague.

## Development

See the [developer documentation](docs/DEVELOPMENT.md) for Windows preview builds and releases.

## License

Copyright © 2026 Tino Krampitz

ShellX is licensed under the [GNU General Public License v3.0 only](LICENSE).

The Windows installer and portable ZIP include `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt`, and `SOURCE-CODE.txt`. The latter points to the exact release tag or the matching source archive provided alongside an unpublished preview. The third-party notices identify the dependency versions and their source locations.
