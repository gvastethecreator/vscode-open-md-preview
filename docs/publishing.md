# Publishing open.md Preview

Extension id: `gvastethecreator.open-md-preview`.

Building a VSIX does not authorize a remote repository, tag, release, Marketplace upload, or Open VSX upload.

## Candidate gate

```powershell
pnpm install --frozen-lockfile
pnpm run quality
$env:VSCODE_TEST_VERSION = "1.90.0"
pnpm run test:integration
Remove-Item Env:VSCODE_TEST_VERSION
pnpm run test:integration
pnpm run test:web
pnpm run vsix
pnpm run inspect:vsix
pnpm run test:vsix
```

Freeze package bytes after the final build and media capture. Record the SHA-256 digest. Installation proof must use that unchanged file in a clean profile.

## GitHub Actions

Publish to Marketplace and Open VSX. A push to `main` runs CI. Start **Actions → Release** on `main` for an approved candidate.

| Input | What runs |
| --- | --- |
| `artifact-only` (default) | Build and test the VSIX. Download `open-md-preview-candidate` and check its SHA-256 before approval. |
| `github-release` | After approval, use the candidate for this commit or build if none exists. Create the GitHub release once and sync the stores in the same job. |
| `sync-stores` | Download the existing GitHub release and publish only missing versions. |
| `verify-stores` | Compare each public VSIX with the GitHub download. No uploads. |
| `verify-access` | Verify the same downloads and exchange the GitHub identity with each store. No uploads. |

Publishing a stable GitHub release from a draft also triggers the sync. Attach the original VSIX, its `.sha256` file and `release-artifact.json` before publishing. The `vX.Y.Z` tag must point to the candidate commit on `main`. A draft or prerelease does not publish to stores.

A matching version is a successful no-op. A different checksum, an unknown listing or a registry error fails the job. Resolve the cause before running `sync-stores`. Never move a tag or replace published files.

### Trusted publishing

Register `gvastethecreator` as the GitHub owner, `vscode-open-md-preview` as the repository, `release.yml` as the workflow and `github-release` as the environment in [Marketplace → Trusted Publishing](https://marketplace.visualstudio.com/manage/publishers/gvastethecreator). In [Open VSX → Trusted Publishers](https://open-vsx.org/user-settings/trusted-publishers), select GitHub Actions and use the same fields with namespace `gvastethecreator` and extension `open-md-preview`.

Limit the `github-release` environment to the `main` branch and `v*.*.*` release tags. Run `verify-access` after setup. The workflow uses short-lived OIDC credentials. It needs no personal tokens.

## Rollback

Prefer a forward patch for rollback. Never replace bytes under an existing public version or rewrite a public tag.
