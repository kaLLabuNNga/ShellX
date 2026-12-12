# ShellX development

## Build a Windows preview

On Windows x64 with pnpm, Rust (MSVC), and the Visual Studio C++ build tools installed, run `pnpm install --frozen-lockfile` and then `pnpm run package:win:preview`. The first installer build needs internet access to fetch the NSIS tools. The unsigned installer and portable ZIP are written to `releases/v<version>/preview/`. The installer installs ShellX for the current Windows user. For the portable build, extract the ZIP and open `ShellX.exe`.

The first preview goes in `releases/v<version>/preview/`. Additional builds go in separate `build-*` directories inside it. The output lists the exact paths. Keep the matching source archive alongside each preview. It includes tracked files and new source modules under the project’s application, native, script, documentation and test directories. Check the archive before sharing local work.

Run the following checks from the project root. Pass the actual executable path for the preview you want to test.

```powershell
node --test tests/*.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
node tests/tauri-smoke.cjs releases/v0.9.7/preview/ShellX.exe
node tests/tauri-performance.cjs releases/v0.9.7/preview/ShellX.exe
```

For a historical comparison only, use `node tests/tauri-performance.cjs releases/v0.9.7/ShellX.exe --baseline`. This reports old tab behavior, hidden decorations and visible end markers without requiring those later fixes. Keep the normal checks enabled for the candidate.

## Publish a Windows release

On the Windows release machine, commit the intended changes and changelog on `main`, then run `pnpm run release:win`. You can preview the version with `pnpm run release:win -Plan` or select one with `pnpm run release:win -Version X.Y.Z`. The default advances the patch version when `Unreleased` has entries, and respects a higher version already set in the project.

The command uses Git, the GitHub CLI, PowerShell 7, and the same Windows build tools as the preview. It can use the existing Git Credential Manager login, or a GitHub CLI login with push access to ShellX. For Tauri signing it uses the local ShellX key and Windows-protected password, or `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when provided.

The command tests the build, pushes the code and tag to ShellX, and publishes the installer, portable ZIP, `.sig`, `latest.json`, and `CHANGELOG.md` in [ShellX Releases](https://github.com/kaLLabuNNga/ShellX/releases). The release notes show the entries for that version. Local files are in `releases/v<version>/`. If GitHub upload is interrupted after tagging, rerun with the same tag checked out on `main` and the local release files present. Existing assets are verified before any missing files are uploaded.

Local packaging refuses to overwrite a tagged version or an existing package. For work on a published version, use the preview command. To verify an extracted release directory, run `node scripts/package-windows.cjs --verify-zip <path-to-zip>` with the matching executable and license files beside the ZIP.

The release script stages the installer, signature, portable files, manifest and changelog under `releases`. It validates them before tagging. If tagging or the final directory move fails, keep the matching `.pending-v<version>-<commit>` directory and rerun from the same clean commit on `main`. The script verifies those files again before continuing. A draft can only be resumed with a matching tag. The local packaging tests use a temporary Git repository, an ephemeral test key and simulated network commands.
