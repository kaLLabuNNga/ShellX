# ShellX

ShellX is a terminal for managing switches, routers and servers from Windows. Connect over SSH, Telnet or a serial console. Keep device profiles and frequently used commands together, and work on up to eight terminals side by side.

**[Download ShellX for Windows](https://github.com/kaLLabuNNga/ShellX/releases/latest)** · [All releases and release notes](https://github.com/kaLLabuNNga/ShellX/releases)

![ShellX on Windows showing saved device profiles and syntax-highlighted output from an example switch session.](docs/shellx-screenshot.png)

Choose the Windows installer or extract the portable ZIP and open `ShellX.exe`. ShellX requires the Microsoft Edge WebView2 Runtime. ShellX verifies updates with the Tauri signature. Windows SmartScreen can still show a warning for downloads without a Windows publisher signature.

## Connect to a device

| Connection | How to start |
| --- | --- |
| SSH | Choose **SSH**, enter the IP address or DNS name in the connection bar, and press **Enter** or click **Connect**. Choose a saved login under **Options**, or enter your credentials when prompted. On the first connection, verify the device fingerprint before choosing **Trust and remember**. |
| Telnet | Choose **Telnet**, enter the address, and press **Enter** or click **Connect**. Sign in at the device prompt or choose a saved login under **Options** for standard username and password prompts. Telnet sends credentials and commands in plain text, so use it only on a trusted network. |
| Serial | Plug in your console adapter, choose **Serial** and select its COM port. **Connection options** lets you refresh the port list and match the device settings. The defaults are 9600 baud, 8 data bits, no parity, 1 stop bit and no flow control. |

If a known SSH device presents a different host key, ShellX shows the old and new SHA-256 fingerprints. Verify the new fingerprint through a trusted channel, such as a serial console, before choosing **Replace trusted key**.

For devices that require a second factor after a key, SSH agent or password login, enter the requested response in the session tab. Recognized one-time codes appear as you type. The field is cleared after submission, outside the terminal history and session log.

Choose **Local terminal** in the upper-right session toolbar to start PowerShell on this PC. Local sessions are excluded from **Send to All**. Use the chevron at the right edge to collapse or expand the toolbar. The gear in the title bar opens a separate **Settings** dialog.

## Keep devices and commands organized

- **Profiles** shows the name, protocol, and address of each saved device in one row. Use **New** to add a profile or folder. Right-click a folder and choose **Open all sessions** to open its profiles and those in its subfolders.
- **Active** lists open sessions. Use **+** beside a session to save it as a profile. Drag the vertical navigation labels or the open tabs to reorder them.
- **Manage logins** stores reusable credentials and lets you choose a default account. Open it from **Settings → Connections** or **Options**. Saved passwords are encrypted locally using Windows protection.
- **Commands** keeps frequently used commands in searchable folders. Select a command to send it to the active terminal. Right-click a saved command or use the **···** button beside a profile to edit or duplicate it.

## Back up or transfer your device library

Open **Settings → Import & Export** to save profiles, commands, folders and saved login assignments. Choose **Without passwords** for a readable JSON file. Anyone with the file can read its device addresses, usernames and command text, including any secrets you typed into a command.

For a move to another PC, choose **With passwords** and set a separate backup password. This encrypts the whole file, including the saved device passwords. Keep the backup password somewhere safe. You need it to restore the file.

On the destination PC, choose **Import backup…**, open the file and review the preview. Existing entries are skipped by default. Choose **Update existing entries** to apply changes to matching records. A backup without passwords preserves passwords already stored on that PC. Imported passwords are saved in Windows Credential Manager. Select any private key files on the destination PC and verify SSH server fingerprints when connecting.

## Work across sessions

Use **Layout** to watch up to eight terminals at once. The selector at the bottom of each pane lets you choose which session it displays. To run the same command on several devices, turn on **Send to All** in the upper-right toolbar and use **Include in Send to All** to choose the recipients. The selection applies to both typed input and commands from the Command Manager. The bottom status bar shows the focused session’s connection details and the number of open sessions.

Under **Settings → Connections**, toggle **Automatic reconnect** for interrupted SSH and Telnet connections. It is off by default. When enabled, ShellX retries up to three times. Edit a saved profile and set **Automatic reconnect** to **On** or **Off** to override the global setting, or select **Use global setting** to follow it.

Right-click a tab to restart or duplicate its session. If a connection fails, press **R** in that terminal to reconnect in the same tab.

## Find and save terminal output

Press **Ctrl+F** to search the terminal history. Enable **Global Logging** in the upper-right toolbar or under **Settings → Logging** to record new connections and reconnects automatically. Profiles can inherit that setting, always log or never log automatically, and can use a separate folder. Each connection gets a log named after the profile or device and the local date and time. The default location is **Documents → ShellX Logs**. Choose **Start logging** in the toolbar to record output as it arrives. If you already ran a command and want to keep the result, right-click the tab and choose **Save terminal output…** to export the text still in its history as a UTF-8 text file.

## Make the terminal easier to read

Choose a light or dark theme under **Settings → Appearance**. Use **Settings → Terminal** to customize fonts, colors, keyboard shortcuts, or syntax highlighting. Cisco syntax highlighting is enabled by default to help you spot interface names and port states in command output.

Under **Terminal customization**, adjust the font, size, line spacing, cursor, colors and history length. You can also choose keyboard shortcuts and control whether selecting text copies it and right-clicking pastes it.

## Support ShellX

- **Give feedback.** [Open a GitHub issue](../../issues/new) to report a bug or suggest an improvement. For bugs, include your ShellX version and the steps to reproduce the problem. For suggestions, tell us what you were trying to do.
- **Spread the word.** If ShellX helps you, star this repository or share [the ShellX download page](../../releases/latest) with a colleague.

## Build a Windows preview

On Windows x64 with pnpm, Rust (MSVC), and the Visual Studio C++ build tools installed, run `pnpm install --frozen-lockfile` and then `pnpm run package:win:preview`. The first installer build needs internet access to fetch the NSIS tools. The unsigned installer and portable ZIP are written to `releases/v<version>/preview/`. The installer installs ShellX for the current Windows user. For the portable build, extract the ZIP and open `ShellX.exe`.

## License

Copyright © 2026 Tino Krampitz

ShellX is licensed under the [GNU General Public License v3.0 only](LICENSE).

The Windows installer and portable ZIP include `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt`, and `SOURCE-CODE.txt`. The latter points to the exact release tag or the matching source archive provided alongside an unpublished preview. The third-party notices identify the dependency versions and their source locations.

## Publish updates

ShellX 0.9.0 through 0.9.2 use the previous update URL. Download a newer installer or portable ZIP manually from the release page above to switch to the new update feed.

ShellX checks for updates at startup and under **Settings → Updates**. On a Windows installation, select **Install update…** and confirm to start the download. The portable ZIP opens the download page so you can replace your copy manually.

On the Windows release machine, commit the intended changes and changelog on `main`, then run `pnpm run release:win`. You can preview the version with `pnpm run release:win -Plan` or select one with `pnpm run release:win -Version X.Y.Z`. The default advances the patch version when `Unreleased` has entries, and respects a higher version already set in the project.

The command uses Git, the GitHub CLI, PowerShell 7, and the same Windows build tools as the preview. It can use the existing Git Credential Manager login, or a GitHub CLI login with push access to ShellX. For Tauri signing it uses the local ShellX key and Windows-protected password, or `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when provided.

The command tests the build, pushes the code and tag to ShellX, and publishes the installer, portable ZIP, `.sig`, `latest.json`, and `CHANGELOG.md` in [ShellX Releases](https://github.com/kaLLabuNNga/ShellX/releases). The release notes show the entries for that version. Local files are in `releases/v<version>/`. If GitHub upload is interrupted after tagging, rerun with the same tag checked out on `main` and the local release files present. Existing assets are verified before any missing files are uploaded.
