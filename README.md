# Nodebox

Nodebox is a terminal for managing switches, routers and servers from Windows. Connect over SSH, Telnet or a serial console. Keep device profiles and frequently used commands together, and work on up to eight terminals side by side.

**[Download Nodebox 0.4.0 for Windows (64-bit ZIP)](https://github.com/kaLLabuNNga/nodebox/releases/download/v0.4.0/Nodebox-0.4.0-windows-x64.zip)** · [All releases and release notes](https://github.com/kaLLabuNNga/nodebox/releases)

Extract the ZIP and open `Nodebox.exe`. Nodebox requires the Microsoft Edge WebView2 Runtime. This release is unsigned, so Windows SmartScreen may show a warning when you first open it.

## Connect to a device

| Connection | How to start |
| --- | --- |
| SSH | Choose **SSH**, enter the IP address or DNS name in the top bar and press **Enter** or click the **→** button. Choose a saved login or enter your credentials when prompted. On the first connection, verify the device fingerprint before choosing **Trust and remember**. |
| Telnet | Choose **Telnet**, enter the address and press **Enter** or click the **→** button. Sign in at the device prompt or choose a saved login for standard username and password prompts. Telnet sends credentials and commands in plain text, so use it only on a trusted network. |
| Serial | Plug in your console adapter, choose **Serial** and select its COM port. **Connection options** lets you refresh the port list and match the device settings. The defaults are 9600 baud, 8 data bits, no parity, 1 stop bit and no flow control. |

If a known SSH device presents a different host key, Nodebox shows the old and new SHA-256 fingerprints. Verify the new fingerprint through a trusted channel, such as a serial console, before choosing **Replace trusted key**.

For devices that require a second factor after a key, SSH agent or password login, enter the requested response in the session tab. Recognized one-time codes appear as you type. The field is cleared after submission, outside the terminal history and session log.

## Keep devices and commands organized

- **Session Manager** shows open sessions above your saved profiles. Save a connected device with the **+** beside its session, then find it by name or address the next time you need it. Drag profiles and folders to arrange them.
- **Logins** stores reusable credentials and lets you choose a default account for new connections. Saved passwords are encrypted locally using Windows protection.
- **Command Manager** keeps frequently used commands in searchable folders. Select a command to send it to the active terminal. Right-click a saved command or profile to edit or duplicate it.

## Work across sessions

Use **Split View** to watch up to eight terminals at once. The selector at the bottom of each pane lets you choose which session it displays. To run the same command on several devices, turn on **Send to All** and use **Include in Send to All** to choose the recipients. The selection applies to both typed input and commands from the Command Manager.

Right-click a tab to restart or duplicate its session. If a connection fails, press **R** in that terminal to reconnect in the same tab.

## Find and save terminal output

Press **Ctrl+F** to search the terminal history. Enable **Global Logging** in the top bar or under **Settings → Logging** to record new connections and reconnects automatically. Profiles can inherit that setting, always log or never log automatically, and can use a separate folder. Each connection gets a log named after the profile or device and the local date and time. The default location is **Documents → Nodebox Logs**. Turn on **Logging** to record output as it arrives. If you already ran a command and want to keep the result, right-click the tab and choose **Save terminal output…** to export the text still in its history as a UTF-8 text file.

## Make the terminal easier to read

Choose a light or dark theme in **Settings**. Cisco syntax highlighting is enabled by default to help you spot interface names and port states in command output. Open **Syntax highlighting** to change the colors or highlight your own words.

Under **Terminal customization**, adjust the font, size, line spacing, cursor, colors and history length. You can also choose keyboard shortcuts and control whether selecting text copies it and right-clicking pastes it.

[Report a problem or suggest a feature](https://github.com/kaLLabuNNga/nodebox/issues)
