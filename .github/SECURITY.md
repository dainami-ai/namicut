# Security Policy

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Report privately through [GitHub's private vulnerability reporting](https://github.com/dainami-ai/namicut/security/advisories/new) or email [security@dainami.ai](mailto:security@dainami.ai) with:

- The affected NamiCut version and OS.
- Clear reproduction steps or a minimal proof of concept.
- Potential impact and any suggested mitigation.

We aim to acknowledge reports within **72 hours**, coordinate a fix before public disclosure, and credit researchers in release notes unless you prefer to remain anonymous. Good-faith security research that avoids accessing or harming other users' data is welcome.

## Supported versions

Security fixes ship on the latest release of NamiCut (`main`). The macOS app updates itself in-app.

## Scope

- Desktop app, IPC preload bridge, and native helpers (`apps/desktop/`, `native/`)
- Timeline, motion, and export packages (`packages/project-core/`, `packages/motion/`, `packages/export/`)
- Local MCP server and workspace scoping (`packages/mcp/`)

## Security model

- **Local files:** NamiCut operates inside the workspace folder you select and never modifies original source recordings.
- **Renderer & motion isolation:** Electron IPC channels are explicitly allowlisted and sender-validated. Motion graphics HTML executes isolated without access to the native desktop bridge.
- **Agent access (MCP):** Local MCP connections are opt-in, authenticated locally, and scoped to the active workspace. External agent config files are edited only after explicit user confirmation.
