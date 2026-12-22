# Security Policy

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report it privately through GitHub Security Advisories for this repository, or email `security@dainami.ai` with:

- A clear description of the issue and affected version/platform.
- Steps to reproduce or a minimal proof of concept.
- Any suggested fix, if you have one.

We aim to acknowledge reports within 3 business days and coordinate a fix before public disclosure.

## Security model

- **Local files:** NamiCut works inside the workspace folder you choose and never modifies original source recordings.
- **Renderer isolation:** Electron IPC channels are explicitly allowlisted and sender-validated. Motion graphics HTML executes isolated without access to native desktop APIs.
- **Agent access (MCP):** Local MCP connections are opt-in, authenticated locally, and scoped to the active workspace. External agent config files are edited only after explicit confirmation.
