# ShellX development

## Build a Windows preview

On Windows x64 with pnpm, Rust (MSVC), and the Visual Studio C++ build tools installed, run `pnpm install --frozen-lockfile` and then `pnpm run package:win:preview`. The first installer build needs internet access to fetch the NSIS tools. The unsigned installer and portable ZIP are written to `releases/v<version>/preview/`. The installer installs ShellX for the current Windows user. For the portable build, extract the ZIP and open `ShellX.exe`.

## Publish a Windows release

On the Windows release machine, commit the intended changes and changelog on `main`, then run `pnpm run release:win`. You can preview the version with `pnpm run release:win -Plan` or select one with `pnpm run release:win -Version X.Y.Z`. The default advances the patch version when `Unreleased` has entries, and respects a higher version already set in the project.

The command uses Git, the GitHub CLI, PowerShell 7, and the same Windows build tools as the preview. It can use the existing Git Credential Manager login, or a GitHub CLI login with push access to ShellX. For Tauri signing it uses the local ShellX key and Windows-protected password, or `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when provided.

The command tests the build, pushes the code and tag to ShellX, and publishes the installer, portable ZIP, `.sig`, `latest.json`, and `CHANGELOG.md` in [ShellX Releases](https://github.com/kaLLabuNNga/ShellX/releases). The release notes show the entries for that version. Local files are in `releases/v<version>/`. If GitHub upload is interrupted after tagging, rerun with the same tag checked out on `main` and the local release files present. Existing assets are verified before any missing files are uploaded.
