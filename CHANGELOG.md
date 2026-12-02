# Changelog

## 0.1.4

### Added

- Telnet connections with automatic negotiation of common terminal options and window size.
- Telnet profiles and support for common username and password prompts using saved logins.

### Changed

- Saved login labels now apply to both SSH and Telnet.
- The protocol selector chooses the standard port when switching between SSH and Telnet.
- The README documents Telnet usage and its security limitations.

Telnet sends credentials and terminal traffic in clear text. Use SSH where possible. Saved Telnet logins are attempted once when standard prompts are detected; other prompts require manual entry.

## 0.1.3 and earlier

See the [GitHub releases](https://github.com/kaLLabuNNga/nodebox/releases) for previous release notes.
