# Project instructions

## Changelog

- Update `CHANGELOG.md` in the same change whenever any project file is added, modified, or removed. Summarize related edits together and describe the actual result accurately.
- Write entries in English. Put changes that have not been released under `## Unreleased` at the top, grouped under `### Added`, `### Changed`, `### Fixed`, or `### Removed` as appropriate.
- Include relevant development, build, and documentation changes as well as user-facing changes. Avoid duplicate entries and do not claim changes were tested or released when they were not.
- Keep previous release sections intact. When preparing a release, move the applicable unreleased entries into a section for that version and date; do not create or publish a release unless requested.

## Testing

- For visual-only changes, build NodeBox and briefly inspect the affected UI in both Dark and Light themes. Skip the full test suite for these changes.
- For smaller behavior changes, run targeted checks for the affected workflow.
- Run the full test suite before a release or when making substantial functional changes.

## Release location

- Always place every local release and test build delivered to the user in a versioned subfolder of the project-root `releases` directory. In the maintainer checkout this is `C:\Users\tinok\Documents\GitHub\nodebox\releases`. Keep this location fixed across tooling and runtime changes.
- Link to the executable or archive in that folder when delivering a build. Use a separate preview subfolder for unreleased changes to an already published version.

## Update command

When the user sends a message consisting only of `update` (case-insensitive), treat it as a request to synchronize this repository with GitHub and publish the current version as a GitHub release. Follow the changelog instructions above, inspect the local and remote state, choose an appropriate new version if needed, build and test the release, commit and push the intended changes, and upload the release and its Windows download. Verify the result and report any blockers. Preserve unrelated work and do not overwrite existing release assets.

## Signed Windows packages

For a signed release, build the release executable, then run `node scripts/package-windows.cjs --sign`. Set `NODEBOX_SIGNING_THUMBPRINT` to the verified publisher certificate in CurrentUser/My. Set `NODEBOX_SIGNTOOL` to the Windows SDK SignTool path if it is outside PATH. A failed signing or verification step aborts packaging; never retry a requested signed release as unsigned.
