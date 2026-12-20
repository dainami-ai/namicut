# NamiCut

A local macOS screen recorder and video editor built for people and their AI agents.

- **Record** your screen, camera and microphone.
- **Edit by transcript**: delete words to cut the video. Graphics stay on their words.
- **Add graphics, layouts, zooms and captions**, then export on your Mac.
- **Work with agents**: Claude Code, Codex and others connect over a local MCP server and edit the same project.

Everything stays on your Mac. Version 0.2.0, in development.

## Run

Needs macOS 15+, Apple Silicon, Node 22+, Xcode command line tools and FFmpeg.

```sh
npm ci
npm run build:native
npm run build:transcription
npm start
```

## Update

```sh
git pull
npm ci
npm run build:native
npm start
```

This updates the source. An app installed in `/Applications` changes only when it is packaged and installed again.

## Develop

```sh
npm run check
npm test
npm run pack   # unsigned local app in release/mac-arm64/
```

Feature details, limits and history: [docs/development-notes.md](docs/development-notes.md).
Interface colours: [docs/design-system.md](docs/design-system.md).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party assets and models keep their own licences.

"NamiCut" and its logo are trademarks of Dainami AI. See [TRADEMARK.md](TRADEMARK.md).
