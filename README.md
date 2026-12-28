<p align="center">
  <img src=".github/readme/hero.png" alt="NamiCut desktop video editor side by side with Claude Code and Codex on one timeline" width="100%">
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="https://namicut.tech/docs">Docs</a> ·
  <a href="https://namicut.tech/agents">Agents & MCP</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://namicut.tech">namicut.tech</a>
</p>

<p align="center">
  <!-- Uncomment once repository is public:
  <a href="https://github.com/dainami-ai/namicut/releases/latest"><img src="https://img.shields.io/github/v/release/dainami-ai/namicut?style=flat&color=ef6461&labelColor=0c0c0d&label=release" alt="Latest release"></a>
  -->
  <a href="https://namicut.tech/docs"><img src="https://img.shields.io/badge/docs-namicut.tech-ef6461?style=flat&labelColor=0c0c0d" alt="NamiCut docs"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-ef6461?style=flat&labelColor=0c0c0d" alt="Apache 2.0 license"></a>
  <a href="#download"><img src="https://img.shields.io/badge/platform-macOS%20%C2%B7%20Windows-222226?style=flat&labelColor=0c0c0d" alt="macOS and Windows"></a>
</p>

NamiCut is a local screen recorder and video editor for macOS and Windows, built for creators and their AI agents to edit the same timeline together.

## Download

[Updating from a private build or a GitHub login prompt](docs/updates.md#moving-from-a-private-build)

- **macOS (Apple Silicon, macOS 15+):** [Get the latest release](https://github.com/dainami-ai/namicut/releases/latest) · updates itself in-app.
- **Windows (x64, Windows 10/11):** [Check Windows installer & early access](https://namicut.tech/download) · cross-platform builds track the same releases.

Free and open source under Apache 2.0. No account needed — bring your own AI agents and subscriptions.

## Why NamiCut

AI video tools trap you in black-box renders. Traditional editors lock AI agents out.

NamiCut puts people and agents on one non-destructive timeline with shared undo/redo, integer microsecond timing, and editable motion graphics. Your original recordings are never modified, and every cut an agent makes stays editable by hand.

## How it works

- **Record in one take** — Capture screen, camera, microphone, and system audio as separate tracks with a built-in Teleprompter and instant retakes.
- **Edit by transcript or timeline** — Transcribe locally, delete words to cut video, and layer B-roll, zooms, layouts, captions, effects, masks, and background removal.
- **Work with one or many AI agents** — Connect **Claude Code**, **Codex**, **Antigravity**, **Grok**, **Kimi**, or any MCP-compatible agent in two clicks. Multiple agents can tighten cuts, place B-roll, animate motion graphics, and sync captions while you watch and undo anything.
- **Start from a Page** — Write your script on Page, drop footage in Materials, and let your agent assemble an editable first cut.
- **Review in place** — Circle details on a frame, type or dictate notes, and hand them straight to your agent to revise.
- **Export & schedule** — Render MP4 video, audio, subtitles, or transcripts in the background, and schedule posts across accounts.

<p align="center">
  <img src=".github/readme/multi-agent.webp" alt="Claude Code and Codex editing the same NamiCut timeline side by side" width="100%">
</p>

<details>
<summary>More views: Page to timeline & frame review</summary>
<br>
<p align="center">
  <img src=".github/readme/page-to-edit.webp" alt="Page script and Materials turned into an editable timeline by an AI agent" width="100%">
</p>
<p align="center">
  <img src=".github/readme/review-loop.webp" alt="Pinned frame review notes applied directly on the timeline by an AI agent" width="100%">
</p>
</details>

Step-by-step interactive guides for macOS and Windows live at [namicut.tech/docs](https://namicut.tech/docs).

## Local first. Cloud optional.

Everything in this repository runs locally on your computer. Your footage, projects, and transcripts stay on your disk, and agent connections use your own local tools and accounts.

**NamiCut Cloud** is planned as an optional hosted companion at [namicut.tech](https://namicut.tech) for heavy cloud renders, shared review links, and team workflows — local editing stays free and open source.

## What's in this repo

- [`apps/desktop/`](apps/desktop/) — Electron and React desktop application, recorder bar, and local MCP bridge.
- [`packages/project-core/`](packages/project-core/) — Renderer-independent timeline model, commands, undo/redo, and persistence.
- [`packages/motion/`](packages/motion/) — Editable HyperFrames-compatible motion graphics engine.
- [`packages/export/`](packages/export/) — Preview and FFmpeg/browser export pipeline.
- [`packages/mcp/`](packages/mcp/) — Local Model Context Protocol server and tool definitions for AI agents.
- [`native/`](native/) — Native macOS capture, window, clone, and local transcription helpers.

## Build from source

Requires Node 22+ and FFmpeg. macOS builds also need Apple Silicon, macOS 15+, and Xcode Command Line Tools.

```sh
npm ci
npm run build:native   # macOS native capture & window helpers
npm run build:transcription
npm start
```

Check and test:

```sh
npm run check
npm run test:portable  # macOS, Windows, Linux shared suite
npm test               # full macOS test suite
```

Package locally:

```sh
npm run pack           # unsigned macOS app in release/mac-arm64/
npm run pack:windows   # Windows x64 installer in release/windows/
```

Architecture notes and current limits: [docs/development-notes.md](docs/development-notes.md).
Interface colour tokens: [docs/design-system.md](docs/design-system.md).
Starter packs and developer examples: [mrdainami/namicut-packs](https://github.com/mrdainami/namicut-packs).

## Security & privacy

- Source recordings are never mutated; edits live as non-destructive timeline commands.
- Local MCP access is opt-in, authenticated locally, and scoped to the workspace folder you choose. Agent configs are edited only after you confirm the exact change.
- Motion graphics HTML runs isolated with no access to the native desktop bridge.

Report security issues privately: see [SECURITY.md](.github/SECURITY.md). Privacy and terms: [namicut.tech/privacy](https://namicut.tech/privacy) · [namicut.tech/terms](https://namicut.tech/terms).

## Contributing & license

Issues and pull requests are welcome. See [CONTRIBUTING.md](.github/CONTRIBUTING.md) before opening a large change.

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for third-party notices.
"NamiCut" and its logo are trademarks of Dainami AI — see [TRADEMARK.md](TRADEMARK.md).
