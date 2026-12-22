# Changelog

## Unreleased

### Changed

- Refresh the README with light and dark screenshots of the terminal and SFTP Split view. Clarify Windows downloads, updates, connection options, file transfers, backup steps and keyboard shortcuts.

## [0.10.0](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.10.0) — 2026-12-22

### Added

- Browse remote and local files over an existing SSH connection in Sidebar, Split or Files view. Queue uploads and downloads, pause or cancel transfers and manage folders without leaving ShellX.
- Copy entire folders, including empty subfolders, with a single queue entry. Drag selections between SFTP panes or drop files and folders from Windows Explorer onto the server.

### Changed

- Select minor releases for new features and patch releases for maintenance from the unreleased changelog. Show the reason in the release plan and require an explicit version for major releases.
- Document the SFTP workflow and cover transfers against a local SSH test server, including drag and drop, pause, resume and existing-file protection.

### Fixed

- Wait for the SFTP subsystem reply when a server adjusts the SSH channel window first. This prevents a false “Server declined SFTP” error.

### Removed

- Remove a redundant portable build ignore rule, a machine-specific release path and obsolete local preview, workspace and tooling notes from the project instructions and the 0.9.7 audit.

## [0.9.12](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.12) — 2026-12-21

### Added

- Review and edit multiline pastes in a compact Safe Paste dialog with a live line count. Single commands paste directly, including with Send to All. Safe Paste strips trailing line breaks by default, cancels if targets or input change and can be turned off in Terminal settings.
- Choose a preset or custom tab color per profile, including in backups. Right-click a tab to change its color for that session or save it to the profile.
- Show elapsed connection time for the focused session in the status bar and restart it on reconnect.
- Document and test multiline editing, direct paste, cancellation and temporary or saved tab colors.
- Sync cumulative ShellX installer and portable ZIP download counts by version from public GitHub releases to PostHog EU daily and on manual workflow runs.
- Ask once before sharing optional ShellX usage statistics. Expand Privacy details to read about PostHog EU, the data sent and the random installation ID. Settings → Privacy lets users reopen the consent dialog or stop sharing and remove the local ID. Escape keeps the current choice when reviewing consent.
- Document the limited event fields and cover consent, withdrawal and event filtering in automated tests.

### Changed

- Clarify which local checks to run for each type of change, when to reuse a build and how to avoid repeating preview ZIP checks. Release checks are unchanged.
- Give Recent Commands a slim, rounded scrollbar in both themes and keep it clear of the sidebar resize handle.
- Route future Windows in-app updates through a separate GitHub asset so they no longer increase the setup download count. Verify the update copy against the signed installer and test that the download dashboard excludes it. Existing release counts stay unchanged.

## [0.9.11](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.11) — 2026-12-21

### Changed

- Group session and logging actions in the title bar and show Global Logging as an on/off switch in both themes.
- Add direct controls for single, side-by-side, stacked and four-session layouts. Show the remaining five layouts in a visual picker and indicate the selected arrangement in the tab bar.
- Extend WebView checks for layout selection, previews and keyboard focus.

## [0.9.10](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.10) — 2026-12-20

### Added

- Add a collapsible, resizable Recent Commands list below Profiles, Active Sessions and the Command Manager. Insert or run commands using the same Send to All targets as typed input, copy them, save them in the Command Manager or remove them.
- Keep the latest 100 distinct commands across restarts by default. History is stored locally in plain text. Filters skip recognized sensitive commands but can miss secrets. Use Settings to disable history, change its size or clear it.
- Add unit and WebView tests for command history, including recipient changes and clearing or pausing history during input.

### Changed

- Update the README with light and dark screenshots of the combined title bar and Recent Commands, plus guidance on reusing commands, choosing recipients and managing history.

## [0.9.9](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.9) — 2026-12-20

### Changed

- Combine the title bar, quick connection controls and session actions in one row. Open connection options from the sliders button beside the turquoise Connect button. Update the connection guide to match.

## [0.9.8](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.8) — 2026-12-12

### Added

- Add the [ShellX 0.9.7 technical audit](docs/audit-0.9.7/ShellX-Audit-0.9.7.md) with findings, verification steps, and nine screenshots.
- Add regression tests for login selection, SSH cancellation, and credentials on failed, duplicated, and restarted connections.
- Add a backup review for changed destinations, login assignments and password reuse, plus recovery exports for profiles with invalid hosts.
- Add regression tests for command recipients, failed writes, overlapping logins, legacy credentials, backup approval and storage rollback.
- Add a [Windows performance comparison](docs/audit-0.9.7/Phase-3-Performance.md) and a repeatable WebView2 test for 500 profiles, terminal output, input latency, memory and log integrity.
- Add [UI verification notes and screenshots](docs/audit-0.9.7/Phase-4-Oberflaeche.md) and WebView2 tests for keyboard navigation, inline errors and tab switches in split layouts.
- Add [final audit results](docs/audit-0.9.7/Phase-5-Abschluss.md), a performance baseline mode and isolated Windows packaging and release recovery tests.

### Changed

- Start folder sessions in parallel with separate login prompts and a shared queue for private key selection. Document connection, backup and command behavior in the README.
- Show stable session numbers and actual command destinations, including local PowerShell, and keep Command Manager actions accessible in narrow panels.
- Share folder indexing between profiles and commands. Reuse profile and session rows on tab changes and refresh the layout once when closing all tabs.
- Pause syntax highlighting in hidden panes, reuse unchanged decorations, skip redundant resize requests and serialize terminal data directly from byte buffers.

### Fixed

- Set the notification offset on layout changes to avoid repeated style checks during terminal output.
- Protect tagged versions and existing packages from overwrites. Stage and verify ZIP contents byte for byte before moving the complete build into place. Resume interrupted releases from verified packages tied to the source commit.
- Include new application modules in preview source archives and preserve previous preview builds. Document local package checks and recovery.
- Preserve split layouts when switching to hidden tabs. Mark the focused pane, compact narrow selectors and expose full destinations in the menu. Explain pane selection in the README.
- Keep focus in the recipient list when it opens immediately after a tab switch. Show command storage failures in the editor and retain the draft for retry.
- Keep keyboard focus in modal editors, restore focus on close and display validation errors beside the affected controls, including nested Saved Logins.
- Improve placeholder contrast in both themes and keep editor actions visible in short windows.
- Keep profile credentials out of quick connections and preserve an explicit **No saved login** selection across restarts.
- Cancel SSH terminal login prompts with Ctrl+C without submitting partial input.
- Allow other connections while a login is pending and isolate cancellation and late completions by session.
- Preserve group selections across reconnects, turn off Send to All after the last device tab closes and report failed input queueing without automatic retries.
- Validate hosts before saving or connecting, and use the same credential identifiers for legacy profiles and logins in the Windows vault and encrypted backups.
- Report profile and login storage errors, restore previous passwords on metadata failures and switch linked profiles to interactive sign-in when a login is deleted.
- Read saved SSH and Telnet passwords again for each connection attempt. Prompt again for manually entered SSH passwords and key passphrases on restart or duplication. Document this behavior in the README.
- Clear temporary password buffers after SSH authentication and when Telnet auto-login completes, expires, or is interrupted.
- Release unused private key references, log paths and recipient rows when their sessions or controls close.
- Fit previously hidden terminals after rendering resumes so split panes can display the latest output without forcing users out of scrollback.

## [0.9.7](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.7) — 2026-12-11

### Changed

- Introduce the Remote Workspace subtitle and update the README introduction to match.
- Show Send to All recipients in a checklist next to the toolbar switch and mark receiving tabs in amber while broadcasting.
- Make the maintainer's `update` command commit and push documentation-only changes without creating a Windows release.

## [0.9.6](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.6) — 2026-12-11

### Changed

- Expanded the README with a direct link for feedback and ways to recommend ShellX.
- Moved Windows preview build and release instructions to the developer documentation and kept user update instructions in the README.

## [0.9.5](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.5) — 2026-12-11

### Added

- Register `ShellX.exe` under Windows App Paths for the installing user so ShellX can be launched from the Run dialog. Remove the registration on uninstall when it still points to that installation.

### Changed

- Brand the Windows setup with ShellX's terminal colors, logo, and command prompt artwork. Use the ShellX icon for setup and removal, and identify ShellX as the publisher. Include the Windows installer sources in preview source archives.

## [0.9.4](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.4) — 2026-12-11

### Added

- Include the GPL license, versioned third-party license notices, and corresponding-source information in the Windows installer and portable ZIP. Link to the matching source tag from the release notes.
- Display the ShellX copyright notice in the README and under Settings → Updates.
- Show an example switch session and saved device profiles in a ShellX screenshot in the README.

## [0.9.3](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.3) — 2026-12-10

### Added

- Automate the Windows release workflow, including source synchronization, tests, Tauri signing, and publishing the installer, portable ZIP, signature, manifest, and changelog.

### Changed

- Use the public ShellX repository for source code, Windows releases, and the desktop updater.
- License the project under GPL-3.0-only.

## [0.9.2](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.2) — 2026-12-10

### Added

- Show the running ShellX version in Settings → Updates, including when offline or when a newer version is available.

## [0.9.1](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.1) — 2026-12-10

### Fixed

- Duplicate profiles without accessing Windows Credential Manager unless the profile uses its own SSH password. Cover profile duplication and an independent duplicated session in the app smoke test.

## [0.9.0](https://github.com/kaLLabuNNga/ShellX/releases/tag/v0.9.0) — 2026-12-10

### Added

- Add a Windows x64 NSIS installer for the current user and a local preview command that packages both the installer and the portable ZIP.
- Configure the public signing key for future Tauri updates.
- Check ShellX-Downloads for updates at startup and from Settings. The Windows installer requires confirmation before downloading and installing an update, and the portable build links to manual downloads.

## [0.8.0](../../releases/tag/v0.8.0) — 2026-12-10

### Added

- Add the new ShellX icon to the Windows executable and the top-left corner of the app title bar.

### Changed

- Rename the application and Windows packages to ShellX. The app now uses fresh settings, credential storage, SSH trust records, and encrypted backup identifiers. Add a preview packaging option for unreleased Windows builds.

## [0.7.2](../../releases/tag/v0.7.2) — 2026-12-10

### Added

- Scroll overflowing session tabs horizontally with the mouse wheel while hovering over the tab strip.

## [0.7.1](../../releases/tag/v0.7.1) — 2026-12-10

### Added

- Add scroll arrows on both sides of the session tabs when the row overflows and bring newly selected sessions into view.

## [0.7.0](../../releases/tag/v0.7.0) — 2026-12-10

### Added

- Document ShellX’s primary users, workflows, and product priorities, and configure Impeccable to start new surfaces with an image mockup.
- Set up Impeccable’s Codex hooks to check UI edits and run a deeper scan at the end of a session.

### Fixed

- Launch Impeccable’s Windows hook commands through Command Prompt so they do not depend on the session shell parsing batch syntax.
- Show full saved profile addresses and give the connection protocol dropdown enough room for the Telnet label and chevron.

### Changed

- Redesign the workspace with a narrow vertical navigation rail with colored icons, a compact connection bar and session tabs, single-line IPv4 profiles, and active connection details in the bottom status bar. Open Settings in a separate dialog and put local PowerShell, logging, and other session actions in a collapsible upper-right toolbar.
- Use a blue-gray dark workspace palette and matching default terminal colors. Preserve saved terminal color preferences and the light theme's white workspace background.
- Update the workspace documentation and the Windows smoke test for the new navigation.
- Scope Impeccable exceptions to the raw HTML typography check and the CSS rule that flags tab drag insertion markers.
- Organize the Settings dialog into Appearance, Terminal, Connections, Logging, and Import & Export. Show one category at a time and support keyboard navigation between categories.
- Add Manage logins to Settings → Connections and keep it available from connection options.
- Match the Manage logins button in connection options to the adjacent field height and the dialog’s secondary button style.
- Document when to use visual checks, targeted tests, and the full test suite in the project instructions.

## [0.6.0](../../releases/tag/v0.6.0) — 2026-12-05

### Added

- Configure automatic reconnect for interrupted SSH and Telnet connections globally and override it per profile. Automatic reconnect is off by default. Backups include profile overrides.

### Removed

- Remove the terminal icon from session tabs.

## [0.5.1](../../releases/tag/v0.5.1) — 2026-12-05

### Fixed

- Preserve Send to All selections across disconnects, authentication and reconnects. Selected sessions resume receiving input after connecting again.

## [0.5.0](../../releases/tag/v0.5.0) — 2026-12-04

### Added

- Reorder open tabs by dragging, launch all saved profiles in a folder and its subfolders, and manage open sessions from the dedicated Active Sessions sidebar panel.

- Automatically negotiate Group14 SHA-1 with older SSH servers when no preferred modern key exchange is available.

- Back up and restore profiles, commands, folders and shared logins. Export readable JSON without stored passwords, or encrypt the entire backup with a separate passphrase to transfer saved passwords. Preview imports and choose how to handle existing entries.

- Support optional Authenticode signing and timestamp verification before creating Windows release archives.

- Open a local PowerShell terminal from the reorderable left navigation with interactive input, resizing and independent session tabs.

- Show matching profiles and recent addresses only while typing in Quick Connect, with mouse and keyboard selection.

### Changed

- Restyle session tabs with rounded corners, a right-hand close control and a terminal status icon.

### Fixed

- Clear the submitted search text when connecting from a profile suggestion.

- Keep edit dialogs open when a text selection ends outside the dialog. Mouse selections in dialogs respect the copy-on-release setting and exclude password fields.

## [0.4.0](../../releases/tag/v0.4.0) — 2026-12-03

### Added

- Review changed SSH host keys in a dedicated dialog with both fingerprints and an explicit replacement action.
- Continue SSH key, agent or password authentication when the server requests a second factor. One-time codes are visible in a session-specific form outside terminal history.

- Automatically record new sessions and reconnects using the Global Logging toolbar switch or Settings. Profiles can override the policy and output folder. Each connection receives a separate timestamped log.

### Fixed

- Show automatic logging settings in the saved profile editor instead of the folder form.

### Removed

- Remove the retired Electron client, its build dependencies and implementation-specific tests, and the original interface mockup.

## [0.3.2](../../releases/tag/v0.3.2) — 2026-12-03

### Changed

- Start a connection with Enter or the arrow button beside the address field. Clear the entered address when its session starts.
- Open saved profiles directly without displaying their address in the toolbar or replacing an address being typed.

### Fixed

- Suppress the browser context menu throughout ShellX, including settings dialogs and empty workspace areas.

## [0.3.1](../../releases/tag/v0.3.1) — 2026-12-03

### Changed

- Rewrite the download and usage guide for Windows users, covering connections, multi-session workflows and terminal settings.

### Removed

- Remove the sample Cisco output table from Terminal customization.

## [0.3.0](../../releases/tag/v0.3.0) — 2026-12-03

### Added

- Choose a dark or light ShellX theme with separate terminal color palettes.
- Configure built-in and custom literal highlighting rules in the Syntax highlighting dialog, and record terminal shortcuts directly from the keyboard.

- Customize terminal fonts, spacing, colors, Cisco highlights, cursor, scrollback, keyboard shortcuts and clipboard behavior in Settings, with a Cisco CLI preview.
- Improve Cisco table readability with larger monospaced text, magenta interface names, green connected states and amber warnings or unknown media.

- Right-click a saved profile or command to connect or run, edit, duplicate or delete it.
- Save a tab’s retained terminal output as a UTF-8 text file from its context menu.

### Changed

- Document the permanent location for versioned release and preview packages.

### Fixed

- Apply the selected theme to tab menus, dropdowns, toolbar controls and customization dialogs, and improve terminal text contrast.

### Removed

- Retire the one-time Windows Electron importer.

## [0.2.0](../../releases/tag/v0.2.0) — 2026-12-03

### Added

- Add a Tauri 2 desktop build using the existing terminal UI and native Rust SSH, Telnet and serial transports.
- Add native credential storage, SSH host verification, log file selection and window controls for the Tauri build.
- Import the current Windows user's Electron profiles, folders, commands, preferences and protected saved passwords from Settings.
- Add a Windows integration test for Electron data migration, SSH authentication, Telnet terminal input and serial port discovery.

### Changed

- Build and run the Tauri application by default and package a portable Windows executable that uses the system WebView2 runtime.

## [0.1.8](../../releases/tag/v0.1.8) — 2026-12-02

### Added

- Open Windows serial console sessions from the COM-port picker with configurable baud rate, data bits, parity, stop bits and flow control.
- Add a dependency lockfile for reproducible builds.

### Changed

- Document serial connections and update the Windows download link.

## [0.1.7](../../releases/tag/v0.1.7) — 2026-12-02

### Changed

- Give the Split View session picker a compact rounded outline and clearer hover and keyboard focus states.

- Select targets using the “Include in Send to All” checkbox in the terminal footer in both single and split views.

### Added

- Right-click a session tab to restart it in place, duplicate its connection, save it as a profile, or close it.

- Search the active terminal's scrollback with Ctrl+F, highlighted matches, a result count and previous/next navigation.
- Choose split layouts from visual previews, including side-by-side and stacked terminals. Select or swap sessions from the footer of each pane. Switching to another tab preserves the layout for when you return.

## [0.1.6](../../releases/tag/v0.1.6) — 2026-12-02

### Changed

- Expand optional Cisco terminal highlighting to cover interface names, IPv4 and MAC addresses, configuration keywords, and additional status messages while preserving device-provided colors.
- Enable Cisco syntax highlighting by default while retaining each user's saved preference.
- Update the Windows download link for version 0.1.6.

## [0.1.5](../../releases/tag/v0.1.5) — 2026-12-02

### Added

- Add an optional Cisco CLI highlight for common status, warning and error messages in terminal output.
- Add project instructions requiring the changelog to be updated with each change.
- Document the `update` chat command for synchronizing GitHub and publishing a release.

### Changed

- Store local release builds in versioned directories under `releases/` and exclude them from Git.
- Update the Windows download link for version 0.1.5.

## [0.1.4](../../releases/tag/v0.1.4) — 2026-12-02

### Added

- Telnet connections with automatic negotiation of common terminal options and window size.
- Telnet profiles and support for common username and password prompts using saved logins.

### Changed

- Saved login labels now apply to both SSH and Telnet.
- The protocol selector chooses the standard port when switching between SSH and Telnet.
- The README documents Telnet usage and its security limitations.

Telnet sends credentials and terminal traffic in clear text. Use SSH where possible. Saved Telnet logins are attempted once when standard prompts are detected; other prompts require manual entry.

## [0.1.3](../../releases/tag/v0.1.3) — 2026-12-02

Windows preview.

- Resize the Session and Command Manager panel and retain its width after restarting ShellX.
- Search and organize commands in folders; reorder commands and folders using drag and drop.
- Reorder session folders and profiles using drag and drop.
- Edit profiles and commands in dedicated dialogs.
- Improve the manager scrollbar and scroll to the latest terminal output when Enter is pressed.

## [0.1.2](../../releases/tag/v0.1.2) — 2026-12-02

Windows preview.

- Improve the terminal scrollbar and session labels.
- Disable SSH keepalive requests for compatibility with long-running operations on network devices. Lost connections may take longer to detect.
- Continue to provide saved session profiles, session reconnect, Split View and Send to All.

## [0.1.1 SSH Keepalive Test](../../releases/tag/v0.1.1-no-keepalive-test) — 2026-12-02

Separate Windows test build for diagnosing SSH timeouts during FTP copies on Cisco switches. It disables SSH keepalive; lost connections may take longer to detect. This was not a regular release. The tag points to the 0.1.1 source, while the test binary changes the keepalive interval.

## [0.1.1](../../releases/tag/v0.1.1) — 2026-12-02

Windows preview.

- Reconnect failed sessions in the same tab, including with the R shortcut.
- Save active sessions as profiles.
- Send terminal input and Command Manager commands to selected sessions.
- Add SSH keepalive and controlled reconnect on network errors. Keepalive was later disabled in 0.1.2 for device compatibility.

## [0.1.0](../../releases/tag/v0.1.0) — 2026-12-02

First Windows preview with SSH sessions, saved profiles and logins, Split View, Send to All and session logging.
