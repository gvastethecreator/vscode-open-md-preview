# Security

open.md Preview is local-first. It does not make network requests, collect telemetry, scan the workspace, read files outside VS Code's active-editor APIs, or log document contents.

The extension uses VS Code's native Markdown preview. It does not replace or weaken the configured Markdown preview security level, rewrite resource URLs, or evaluate document content itself.

Report vulnerabilities through a [private GitHub security advisory](https://github.com/gvastethecreator/vscode-open-md-preview/security/advisories/new). Do not open a public issue with exploit details.
