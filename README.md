<p align="center">
  <img src=".github/readme/hero.png" alt="NamiCut desktop video editor side by side with Claude Code and Codex on one timeline" width="100%">
</p>

Record your screen, edit videos, and create motion graphics with AI agents like Claude Code and Codex. Every edit stays on your timeline, ready for you to refine.

<a name="download"></a>
<p align="center">
  <a href="https://namicut.tech/download?os=mac"><b>Download for Mac</b></a> ·
  <a href="https://namicut.tech/download?os=win"><b>Download for Windows</b></a> ·
  <a href="https://namicut.tech/docs">Documentation</a> ·
  <a href="https://namicut.tech/agents">Connect an agent</a>
</p>

<p align="center">
  <a href="https://github.com/dainami-ai/namicut/releases/latest"><img src="https://img.shields.io/github/v/release/dainami-ai/namicut?style=flat&color=ef6461&labelColor=0c0c0d&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-ef6461?style=flat&labelColor=0c0c0d" alt="Apache 2.0 license"></a>
</p>

**Free and open source.** No NamiCut account required. Runs on Apple Silicon Macs with macOS 15 or later and on Windows 10 or 11 (x64).

Created by [Calvin Hia](https://github.com/mrdainami), founder of [Dainami AI](https://github.com/dainami-ai).

## Try your first edit

1. Record your screen or import a video. You can capture your camera, microphone, and system audio on separate tracks.
2. Transcribe the recording locally. Delete a sentence in the transcript to cut that part of the video.
3. Fine-tune the cut on the timeline, add captions, and export an MP4. Your original recording stays intact.

## Explore the Community Library

Open **Library → Community** to browse styles, assets and editing skills curated by the NamiCut team. Try **Big Cursor** for a screen recording. Choose **Use this style**, select your video and ask your connected agent to edit it in that style. Find your downloads in **My Library**.

You can [share your own collections](docs/community-collections.md) directly with other editors. The Community Library is currently closed to public submissions.

[Watch how to use a style](https://namicut.tech/library) · [Make your own style](docs/make-your-own-style.md)

## Edit with an AI agent

Connect [an MCP-compatible agent](https://namicut.tech/agents) to a workspace you choose. Try asking it to trim a pause, add B-roll, or animate a title. You can adjust or undo its changes on the same timeline.

<p align="center">
  <img src=".github/readme/multi-agent.webp" alt="Claude Code and Codex editing the same NamiCut timeline side by side" width="100%">
</p>

<details>
<summary>See how to turn a script into a timeline and review individual frames</summary>
<br>
<p align="center">
  <img src=".github/readme/page-to-edit.webp" alt="Page script and Materials turned into an editable timeline by an AI agent" width="100%">
</p>
<p align="center">
  <img src=".github/readme/review-loop.webp" alt="Pinned frame review notes applied directly on the timeline by an AI agent" width="100%">
</p>
</details>

Start with a script in **Page** and add footage to **Materials** for a first cut. To request a revision, circle a detail on a frame and type or dictate a note for your agent.

[Explore the guides](https://namicut.tech/docs) · [See what’s new](CHANGELOG.md) · [Get help with updates](docs/updates.md)

## What stays on your computer

NamiCut stores your projects and recordings locally. You can edit and export offline. When you connect an agent or publish to a service, the tools you choose may send data to their providers. Those services may require their own accounts or subscriptions.

## Inside the repository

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
[Collection format](docs/community-collections.md) · [Developer examples](https://github.com/mrdainami/namicut-packs)

## Security & privacy

- NamiCut saves edits as timeline commands and keeps your original recordings intact.
- Local MCP access is opt-in, authenticated locally, and scoped to the workspace folder you choose. Agent configs are edited only after you confirm the exact change.
- Motion graphics HTML runs isolated with no access to the native desktop bridge.

Report security issues privately using [SECURITY.md](.github/SECURITY.md). Privacy and terms: [namicut.tech/privacy](https://namicut.tech/privacy) · [namicut.tech/terms](https://namicut.tech/terms).

## Contributing & license

Issues and pull requests are welcome. See [CONTRIBUTING.md](.github/CONTRIBUTING.md) before opening a large change.

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for third-party notices.
"NamiCut" and its logo are trademarks of Dainami AI — see [TRADEMARK.md](TRADEMARK.md).
