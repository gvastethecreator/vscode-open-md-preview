# Changelog

## [0.2.0] - 2026-12-29

- When automatic preview is paused for the session, click the pause indicator in the status bar to resume.
- Updated the extension icon to match the Color My Workspaces palette.

## [0.1.3] - 2026-12-25

- Lowered minimum VS Code compatibility (`engines.vscode` and `@types/vscode`) from `^1.134.0` to `^1.90.0` so open.md Preview installs on older VS Code releases and VS Code-based editors (Cursor, Windsurf, VSCodium).
- Matched owned preview tabs by webview view type, label, and column in addition to object reference so manual-close suppression works reliably on VS Code 1.90+.

## [0.1.2] - 2026-12-25

- Changed Marketplace categories from `Other` to `Programming Languages` and `Visualization`, updated `SECURITY.md` with the GitHub security advisory link, and removed a local development path from `THIRD_PARTY_NOTICES.md`.
- Patched vulnerable development dependencies (`@azure/msal-node`, `koa`, `minimatch`, `parse5`, `semver`, `ws`) and updated GitHub Actions workflows; packaged extension runtime code is unchanged.

## [0.1.1] - 2026-10-26

- Refreshed README screenshots from the packaged extension running in stable VS Code.
- Fixed: edits, saves, and autosave no longer reopen a visible preview or move focus; all selections are kept.
- Pause and Resume show in the Command Palette only when they apply.
- Pause Auto Preview for This Session cancels pending openings without changing saved settings or closing existing previews. Resume uses the current source and keeps per-file suppression after manual closure. Generation and cancellation checks prevent stale openings from claiming ownership or emitting late warnings. Focus restoration requires the actual active preview tab; a newer user editor choice wins. Ownership uses the specific tab/input identity, never only a column and view type. Visual styles remain a separate evaluation.

## 0.1.0 — Local candidate

- Open the native Markdown preview beside eligible saved Markdown documents.
- Preserve source focus and reuse VS Code's unlocked dynamic preview.
- Respect manual closure, locked previews, virtual workspaces, and Restricted Mode.
- Add a resource-scoped automatic-preview toggle.
- Add open.md-inspired reading styles, progress, exact code copy, and back to top.
- Ship separate Node, web, and preview-client bundles.
