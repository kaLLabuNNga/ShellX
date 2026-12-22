# ShellX development

## Build a Windows preview

On Windows x64 with pnpm, Rust (MSVC), and the Visual Studio C++ build tools installed, run `pnpm install --frozen-lockfile` and then `pnpm run package:win:preview`. The first installer build needs internet access to fetch the NSIS tools. The unsigned installer and portable ZIP are written to `releases/v<version>/preview/`. The installer installs ShellX for the current Windows user. For the portable build, extract the ZIP and open `ShellX.exe`.

The first preview goes in `releases/v<version>/preview/`. Additional builds go in separate `build-*` directories inside it. The output lists the exact paths. Keep the matching source archive alongside each preview. It includes tracked files and new source modules under the project’s application, native, script, documentation and test directories. Check the archive before sharing local work.

## Choose checks

Use the smallest check that covers the change during development. Run commands from the project root.

| Change | Local check |
| --- | --- |
| Documentation only | Review the edited sections and run `git diff --check`. |
| Styles or layout only | Run `pnpm run build:tauri` once. Inspect the affected area in Dark and Light using the same build. |
| Isolated JavaScript behavior | Run the matching file, for example `node --test tests/recent-commands.test.mjs` for history logic or `node --test tests/session-routing.test.mjs` for paste detection. |
| Small UI behavior change | Exercise the affected workflow in ShellX, including the relevant failure or cancellation path. The unit tests for history and paste detection do not exercise the dialogs. |
| Isolated Rust behavior | Filter by module or test name, for example `cargo test --manifest-path src-tauri/Cargo.toml --release --locked wire::tests` for Telnet parsing. |
| Windows packaging or release scripts | Run `node --test tests/windows-package.test.mjs` for the local packaging and release fixtures. |

For substantial changes, including changes spanning input routing, connection handling and credential storage, run the full suite against a current build. The desktop smoke test runs multiple workflows in one process. It defaults to `src-tauri/target/release/shellx-desktop.exe` and also accepts an explicit executable path.

```powershell
node --test tests/*.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
node tests/tauri-smoke.cjs
```

The release script runs these checks on a fresh release build. For a portable preview from an already current build, run `node scripts/package-windows.cjs --preview`. It verifies the archive contents as part of packaging. Use a separate ZIP check when checking a transferred or recovered artifact.

Run `node tests/tauri-performance.cjs` separately for changes that could affect tab switching, terminal throughput, highlighting or logging under load. It accepts a candidate executable path. For a historical comparison only, use `node tests/tauri-performance.cjs releases/v0.9.7/ShellX.exe --baseline`. Keep the normal checks enabled for the candidate.

## Publish a Windows release

On the Windows release machine, compare the intended changes on `main` with the latest published tag and review the `Unreleased` section in `CHANGELOG.md`. Commit the intended changes and changelog. Run `pnpm run release:win -Plan` to check the selected version and reason before publishing with `pnpm run release:win`.

- A new user-facing capability under `### Added` advances the minor version and resets the patch to zero, for example `0.9.12` to `0.10.0`. This also applies when the release includes fixes.
- Other entries advance the patch version, for example `0.9.12` to `0.9.13`. Put small refinements, tests, tooling and documentation under `### Changed`. Documentation-only updates skip the release command.
- Empty headings do not count. Without pending entries the script keeps the published version unless a release is already prepared.

A higher version already set in the project takes precedence when resuming a release within the same major version. To select a version explicitly, include `-Version X.Y.Z` in both the plan and the release command. A major increase always requires explicit approval and this argument, including when resuming the first `1.0.0` release.

The command uses Git, the GitHub CLI, PowerShell 7, and the same Windows build tools as the preview. It can use the existing Git Credential Manager login, or a GitHub CLI login with push access to ShellX. For Tauri signing it uses the local ShellX key and Windows-protected password, or `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when provided.

The command tests the build, pushes the code and tag to ShellX, and publishes the installer, updater copy, portable ZIP, `.sig`, `latest.json`, and `CHANGELOG.md` in [ShellX Releases](https://github.com/kaLLabuNNga/ShellX/releases). The release notes show the entries for that version. Local files are in `releases/v<version>/`. If GitHub upload is interrupted after tagging, rerun with the same tag checked out on `main` and the local release files present. Existing assets are verified before any missing files are uploaded.

Use the local packages for maintainer tests. GitHub counts every direct package download, including the maintainer's. The dashboard counts the setup installer and portable ZIP. Through 0.9.11, in-app updates shared the setup asset and cannot be separated retrospectively. For later releases, `latest.json` points to a byte-identical `-updater.exe` with the same Tauri signature and its own GitHub counter.

Local packaging refuses to overwrite a tagged version or an existing package. For work on a published version, use the preview command. To verify an extracted release directory, run `node scripts/package-windows.cjs --verify-zip <path-to-zip>` with the matching executable and license files beside the ZIP.

The release script stages the installer, signature, portable files, manifest and changelog under `releases`. It validates them before tagging. If tagging or the final directory move fails, keep the matching `.pending-v<version>-<commit>` directory and rerun from the same clean commit on `main`. The script verifies those files again before continuing. A draft can only be resumed with a matching tag. The local packaging tests use a temporary Git repository, an ephemeral test key and simulated network commands.
