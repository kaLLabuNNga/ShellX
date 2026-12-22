# ShellX

**Remote Workspace**

Manage switches, routers and servers from one Windows workspace. Connect over SSH, Telnet or a serial console from the title bar. Reuse [recent commands](#recent-commands) from the sidebar and work on up to eight terminals side by side.

**[Download ShellX for Windows](https://github.com/kaLLabuNNga/ShellX/releases/latest)** · [All releases and release notes](https://github.com/kaLLabuNNga/ShellX/releases)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/shellx-screenshot-light.png">
  <img src="docs/shellx-screenshot.png" alt="ShellX with connection and session controls in one title bar. Recent Commands below the saved profiles lists the three commands shown in the switch terminal.">
</picture>

Choose the Windows installer (`-setup.exe`) or extract the portable ZIP and open `ShellX.exe`. The separate `-updater.exe` asset is for in-app updates. ShellX requires the Microsoft Edge WebView2 Runtime. ShellX verifies updates with the Tauri signature. Windows SmartScreen can still show a warning for downloads without a Windows publisher signature.

## Connect to a device

Choose a protocol on the left of the title bar. The sliders button next to **Connect** opens **Connection options**. On the right, use the chevron to show or hide session actions and the gear to open **Settings**.

| Connection | How to start |
| --- | --- |
| SSH | Choose **SSH**, enter the IP address or DNS name in the connection bar, and press **Enter** or click **Connect**. Choose a saved login under **Connection options**, or enter your credentials when prompted. On the first connection, verify the device fingerprint before choosing **Trust and remember**. |
| Telnet | Choose **Telnet**, enter the address, and press **Enter** or click **Connect**. Sign in at the device prompt or choose a saved login under **Connection options** for standard username and password prompts. Telnet sends credentials and commands in plain text, so use it only on a trusted network. |
| Serial | Plug in your console adapter, choose **Serial** and select its COM port. **Connection options** lets you refresh the port list and match the device settings. The defaults are 9600 baud, 8 data bits, no parity, 1 stop bit and no flow control. |

If a known SSH device presents a different host key, ShellX shows the old and new SHA-256 fingerprints. Verify the new fingerprint through a trusted channel, such as a serial console, before choosing **Replace trusted key**.

Choose **No saved login** in **Connection options** to keep quick connections independent of your default account, even after restarting ShellX. Saved profiles use their own login settings. If an SSH password profile has no stored password, enter it in the terminal after host verification. Press **Ctrl+C** at the SSH username or password prompt to cancel without submitting your input.

For devices that require a second factor after a key, SSH agent or password login, enter the requested response in the session tab. Recognized one-time codes appear as you type. The field is cleared after submission, outside the terminal history and session log.

Choose **Local terminal** in the title bar to start PowerShell on this PC. Local sessions are excluded from **Send to All**.

## Transfer files over SSH

Select a connected SSH tab and click **SFTP** in the left rail. The server must support the SFTP subsystem. **Sidebar** keeps the terminal beside the server files. **Split** shows both folders above a resizable terminal. **Files** expands the transfer queue. Click **SFTP** again to return to the terminal.

Double-click a folder to open it. Select files or folders with **Ctrl+click**, then choose **Download** or **Upload**. Double-clicking a regular file starts a transfer immediately. Downloads go to your Windows Downloads folder until you choose another folder.

Drag a selection between the two file lists to copy it. Drop on a folder to copy into it, or elsewhere in the list to use the current directory. You can also drag files and folders from Windows Explorer into the server list. In **Sidebar**, drag server items onto **Download to**, or use **… → Upload folder** to choose a local folder.

Each folder has one queue entry and includes its empty subfolders. ShellX skips links and special files in the two file lists. An existing destination with the same name stops that item. Cancelling leaves completed files and folders in place.

Switching views or tabs leaves transfers running. Pause, resume or cancel them in **Transfers**. Disconnecting ends the queue for that session. An interrupted upload may leave a temporary `.part` file on the server.

## Keep devices and commands organized

In a new or existing profile, choose **Tab color** from eight presets or use **Custom**. The first swatch restores the default. Backups include profile colors. Older ShellX builds may reject backups containing the new color field.

Right-click a tab and choose **Tab color…** to change just that tab until you close it. For a saved connection, check **Save as profile color** to update the profile and all its tabs that follow the profile color. Other tabs with their own colors keep them.

- **Profiles** shows the name, protocol, and address of each saved device in one row. Use **New** to add a profile or folder. Right-click a folder and choose **Open all sessions** to start its profiles and those in its subfolders in parallel. Each tab handles its own login. ShellX prompts for private key files one profile at a time.
- **Active** lists open sessions. Use **+** beside a session to save it as a profile. Drag the vertical navigation labels or the open tabs to reorder them.
- **Manage logins** stores reusable credentials and lets you choose a default account. Open it from **Settings → Connections** or **Connection options**. Saved passwords are encrypted locally using Windows protection.
- **Commands** keeps frequently used commands in searchable folders. Check the recipients above the list before selecting a command. Right-click a saved command or use the **···** button beside a profile to edit or duplicate it.

### Recent Commands

By default, **Recent Commands** shows the last 100 distinct commands across sessions, newest first. The list stays below **Profiles**, **Active** or **Commands** as you switch views. Click its heading to collapse it or drag the divider to change its height.

- **Click** a command to insert it for editing, or **double-click** to run it.
- **Right-click** to copy it, save it in the Command Manager, remove it or clear the history.
- With **Send to All** on, check the selected devices first. Both actions use the same targets as typed input. If ShellX detects unfinished input or a change of recipients between clicks, check each terminal before pressing **Enter**.

**ShellX saves history in plain text on this PC.** It survives restarts and stays out of backup exports. ShellX uses text echoed by the terminal and commands queued from the Command Manager. Hidden input, multiline pastes and some edits may be missing. Filters skip recognized sensitive commands but can miss secrets.

Under **Settings → Recent Commands**, you can set the limit from 1 to 1,000, pause recording or clear the history. Turning recording off hides the list and keeps existing entries. Reducing the limit removes older entries.

## Back up or transfer your device library

Open **Settings → Import & Export** to save profiles, commands, folders and saved login assignments. Choose **Without passwords** for a readable JSON file. Anyone with the file can read its device addresses, usernames and command text, including any secrets you typed into a command.

For a move to another PC, choose **With passwords** and set a separate backup password. This encrypts the whole file, including the saved device passwords. Keep the backup password somewhere safe. You need it to restore the file.

On the destination PC, choose **Import backup…**, open the file and review the preview. Existing entries are skipped by default. Choose **Update existing entries** to apply changes to matching records. A backup without passwords preserves passwords already stored on that PC. Imported passwords are saved in Windows Credential Manager. Select any private key files on the destination PC and verify SSH server fingerprints when connecting.

Check changes to hosts, ports, protocols and login assignments before approving password reuse. If an older profile has an invalid host, the preview names it. You can keep all profiles in a recovery export with or without passwords. Correct the host in the profile editor before connecting.

If a profile or login change fails, check the message and retry. ShellX attempts to restore the previous password if the library cannot be saved. Deleting a shared login switches linked profiles to interactive sign-in.

## Work across sessions

The status bar shows the focused session’s connection duration in hours, minutes and seconds. Switching tabs preserves each timer. A reconnect starts a new timer.

**Safe Paste** opens an editor only for multiline text. Check the recipients and edit the commands before choosing **Paste**, or press **Esc** to cancel. ShellX removes trailing line breaks by default. Clear **Remove trailing line breaks** to keep them. Internal line breaks can still execute commands. A change to the targets or their input while the editor is open cancels the paste.

Single commands paste directly without trailing line breaks, including with **Send to All**. For interactive authentication prompts, paste one response at a time. Multiline responses are blocked while Safe Paste is on.

Safe Paste is on by default. Turn it off in **Settings → Terminal** to paste directly with all line breaks intact. It applies to pasting into terminals, including right-click paste and keyboard shortcuts. Saved commands and Recent Commands keep their existing behavior.

Use the **Layout** buttons on the tab bar for a single terminal, two terminals side by side or stacked, or a four-terminal grid. Open **More layouts** with the chevron for 3, 5, 6, 7 or 8 terminals. Selecting a tab that is outside the layout replaces the session in the outlined pane. The previous session stays open. Use the selector below a pane to see full destinations or swap two visible sessions. To run the same command on several devices, turn on **Send to All** and open the target count next to the switch to choose the recipients. Amber icons mark the tabs that will receive input. The selection applies to typed input, the Command Manager and Recent Commands. The bottom status bar shows the focused session’s connection details and the number of open sessions.

Session numbers stay with their tabs when you reorder them. In PowerShell, commands and input stay local. Returning to a connected device resumes group input. Reconnecting preserves the selection. Closing the last device tab turns **Send to All** off.

If ShellX cannot queue a command, it names the affected sessions and does not retry automatically. Check the device output before sending again. A queued command can still fail on the device.

Under **Settings → Connections**, toggle **Automatic reconnect** for interrupted SSH and Telnet connections. It is off by default. When enabled, ShellX retries up to three times. Edit a saved profile and set **Automatic reconnect** to **On** or **Off** to override the global setting, or select **Use global setting** to follow it.

Right-click a tab to restart or duplicate its session. If a connection fails, press **R** in that terminal to reconnect in the same tab.

ShellX reads saved passwords again for each connection, including retries and duplicates. If you entered an SSH password or key passphrase manually, enter it again when prompted. If you changed the target or login assignment of a password profile, open the updated profile to start a new session.

## Find and save terminal output

Press **Ctrl+F** to search the terminal history. Enable **Global Logging** in the upper-right toolbar or under **Settings → Logging** to record new connections and reconnects automatically. Profiles can inherit that setting, always log or never log automatically, and can use a separate folder. Each connection gets a log named after the profile or device and the local date and time. The default location is **Documents → ShellX Logs**. Choose **Start logging** in the toolbar to record output as it arrives. If you already ran a command and want to keep the result, right-click the tab and choose **Save terminal output…** to export the text still in its history as a UTF-8 text file.

## Make the terminal easier to read

Choose a light or dark theme under **Settings → Appearance**. Use **Settings → Terminal** to customize fonts, colors, keyboard shortcuts, or syntax highlighting. Cisco syntax highlighting is enabled by default to help you spot interface names and port states in command output.

Under **Terminal customization**, adjust the font, size, line spacing, cursor, colors and history length. You can also choose keyboard shortcuts and control whether selecting text copies it and right-clicking pastes it.

## Optional usage statistics

The first time you open a version with usage statistics, choose **Allow statistics** or **No thanks**. Escape declines on first launch. ShellX works either way. In **Settings → Privacy**, use the checkbox or select **Show consent dialog again** to review your choice. When you reopen the dialog, Escape keeps your current setting.

After you opt in, ShellX sends app starts, successful connections (SSH, Telnet, serial or local) and layout selections (pane count and stacking) to PostHog EU. Each event includes the app version and a random installation ID so returning installations can be counted. PostHog receives the source IP address as part of the network request. ShellX requests no IP geolocation or person profiles. It sends no connection targets, commands, credentials or terminal contents and does not record screens.

Turning sharing off stops future events and removes the ID locally. Previously sent events remain in PostHog. Turning sharing back on creates a new ID. Neither the ID nor the preference is part of a library backup.

## Support ShellX

- **Give feedback.** [Open a GitHub issue](../../issues/new) to report a bug or suggest an improvement. For bugs, include your ShellX version and the steps to reproduce the problem. For suggestions, tell us what you were trying to do.
- **Spread the word.** If ShellX helps you, star this repository or share [the ShellX download page](../../releases/latest) with a colleague.

## Development

See the [developer documentation](docs/DEVELOPMENT.md) for Windows preview builds and releases.

## License

Copyright © 2026 Tino Krampitz

ShellX is licensed under the [GNU General Public License v3.0 only](LICENSE).

The Windows installer and portable ZIP include `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt`, and `SOURCE-CODE.txt`. The latter points to the exact release tag or the matching source archive provided alongside an unpublished preview. The third-party notices identify the dependency versions and their source locations.

## Update ShellX

ShellX 0.9.0 through 0.9.2 use the previous update URL. Download a newer installer or portable ZIP manually from the release page above to switch to the new update feed.

ShellX checks for updates at startup and under **Settings → Updates**. On a Windows installation, select **Install update…** and confirm to start the download. The portable ZIP opens the download page so you can replace your copy manually.
