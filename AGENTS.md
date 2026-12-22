# Project instructions

## Changelog

- Update `CHANGELOG.md` in the same change whenever any project file is added, modified, or removed. Summarize related edits together and describe the actual result accurately.
- Write entries in English. Put changes that have not been released under `## Unreleased` at the top, grouped under `### Added`, `### Changed`, `### Fixed`, or `### Removed` as appropriate.
- Reserve `### Added` for new user-facing capabilities, including extensions to existing features. Use `### Changed` for small refinements, tooling, tests and documentation unless a fix or removal fits better.
- Include relevant development, build, and documentation changes as well as user-facing changes. Avoid duplicate entries and do not claim changes were tested or released when they were not.
- Keep previous release sections intact. When preparing a release, move the applicable unreleased entries into a section for that version and date; do not create or publish a release unless requested.

## Testing

- Choose checks for the current change. Group related edits and check the final result once. Reuse passing results while the relevant code, build inputs and environment are unchanged.
- For documentation-only changes, review the diff and check formatting and any changed links or commands. Skip app builds and runtime tests.
- For visual-only changes, build ShellX once and briefly inspect just the affected UI in both Dark and Light themes. Check an interaction only if the styling could affect it. Skip the full suite.
- For smaller behavior changes, run the matching tests or a focused workflow check. Use the full desktop smoke test only when the affected integration needs it. See [check selection](docs/DEVELOPMENT.md#choose-checks) for examples.
- Run the full test suite for substantial functional changes and before a release. The normal release script already builds and tests the release candidate. Avoid a duplicate full run immediately before it.
- Package a local preview only for delivery or packaging work. Reuse the current build. The packager verifies the ZIP internally.
- Keep successful test output to a short summary. On failure, inspect the relevant diagnostics and rerun affected checks after the fix.

## Release location

- Always place every local release and test build delivered to the user in a versioned subfolder of the project-root `releases` directory. Keep this location fixed across tooling and runtime changes.
- Link to the executable or archive in that folder when delivering a build. Use a separate preview subfolder for unreleased changes to an already published version.

## Update command

When the user sends a message consisting only of `update` (case-insensitive), review and commit the intended changes on `main`, preserving unrelated work.

- If all intended changes are documentation-only, push `main` to `origin` and verify the push. Skip `pnpm run release:win`, version bumps, release tags, and publication.
- Otherwise, compare the intended source with the latest published release tag, including earlier commits on `main`. Check that `Unreleased` covers the changes. A new capability warrants a minor increment and resets the patch to zero. Fixes, small improvements and maintenance alone warrant a patch increment. In a mixed release the feature takes precedence.
- Run `pnpm run release:win -Plan` and check its choice against the review before running `pnpm run release:win`. Use `-Version X.Y.Z` on both commands for a user-selected version. Never advance the major version, including the move to `1.0.0`, without an explicit user decision. Flag incompatible changes for that decision.
- The script runs the release checks, pushes the source and version tag, and publishes the Tauri-signed installer, portable ZIP, signature, manifest, and changelog in ShellX. Verify the result and report any blockers. Preserve existing published releases and assets.

## Signed Windows packages

The normal `update` workflow uses the Tauri updater signature. For a Windows Authenticode-signed portable package, build the release executable, then run `node scripts/package-windows.cjs --sign`. Set `SHELLX_SIGNING_THUMBPRINT` to the verified publisher certificate in CurrentUser/My. Set `SHELLX_SIGNTOOL` to the Windows SDK SignTool path if it is outside PATH. A failed signing or verification step aborts packaging; never retry a requested signed release as unsigned.
