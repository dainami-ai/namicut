# Contributing to NamiCut

Thanks for helping improve NamiCut.

## Before starting a big change

Open an issue first to discuss the goal and scope. Small bug fixes and documentation improvements can go straight to a pull request.

## Local setup

Requires Node 22+ and FFmpeg (plus Xcode Command Line Tools on macOS Apple Silicon).

```sh
npm ci
npm run build:native
npm run build:transcription
npm start
```

## Checks before opening a PR

```sh
npm run check
npm run test:portable
npm test
```

## Project guidelines

- Keep shared timeline, schema, and command logic renderer-independent inside `packages/project-core/`.
- Never mutate source media files.
- Keep UI colours inside `apps/desktop/renderer/tokens.css` (see [docs/design-system.md](../docs/design-system.md)).
- Add portable regression tests in `tests/portable.test.ts` for shared behaviour.
- Keep known limits honest in [docs/development-notes.md](../docs/development-notes.md).
- Do not include private paths, personal recordings, API keys, or credentials in commits.
