# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Network administrators and technicians who repeatedly connect to switches, routers, and servers from a Windows workstation.

## Product Purpose

Nodebox helps operators connect to devices, run routine commands, and inspect terminal output. The primary design priority is fast repeat work across a saved device library. A successful routine visit starts with finding the right profile and ends with the operator getting the result they need in the intended session.

## Positioning

Nodebox brings SSH, Telnet, and serial consoles together with saved device profiles, reusable logins, and a searchable command library. Operators can use the same device library for routine work in one terminal or across several sessions.

## Operating Context

Nodebox runs as a Tauri desktop application on Windows and uses a web interface rendered by Microsoft Edge WebView2. Operators connect using an IP address, DNS name, or serial COM port. They can also open a local PowerShell session.

## Capabilities and Constraints

- Session Manager organizes saved profiles into folders. Active Sessions shows open connections and lets operators save them as profiles.
- Command Manager sends saved commands to the active terminal. Split View displays up to eight terminals, and Send to All sends input to selected remote sessions. Local PowerShell sessions are excluded.
- SSH shows host fingerprints for first-time trust and key changes. Saved passwords use Windows credential protection. Backup export offers readable JSON without passwords or a password-encrypted file that includes saved passwords.
- Operators can search terminal history, log output, export retained output, and adjust terminal appearance and keyboard shortcuts.

## Evidence on Hand

- [README.md](README.md) documents the connection, profile, command, backup, and terminal workflows.
- [src/index.html](src/index.html) contains the shipped interface. [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json) defines the desktop shell.

## Product Principles

- Make saved devices and frequently used commands quick to find and reuse.
- Keep the active session and the recipients of shared input clear when several terminals are open.
- Make trust and credential decisions explicit where operators connect to devices or transfer their library.
