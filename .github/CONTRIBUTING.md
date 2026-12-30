# Contributing to NamiCut

Thanks for helping improve NamiCut.

NamiCut is maintained by a small team, and review time is our main bottleneck. Reading these rules before opening a PR saves everyone time.

## What we accept

- **Bug fixes** with clear reproduction steps and verification (crashes, regressions, timeline/export bugs, Windows or macOS fixes).
- **Focused documentation and test improvements.**

## Share a collection directly

[Make a style](../docs/make-your-own-style.md) or [package a graphic or editing skill](../docs/community-collections.md). Try it in a separate workspace and include a preview, a short usage example, attribution and the licenses for everything you share.

Send the `.namicutpack` file to another editor or host it in your own repository. Recipients can import it through **Library → My Library → Connected folders → Add archive**.

The NamiCut team curates **Library → Community**. Public submissions are closed. Please keep listing requests out of issues and pull requests.

For examples of the archive format, see [namicut-packs](https://github.com/mrdainami/namicut-packs).

## Open an issue or discussion first

Please **do not** open an unsolicited pull request for:

- New product features or major workflow changes
- UI or design-system overhauls
- New capture/render engines, providers, or auth methods
- Large refactors or architecture rewrites

Propose those in Issues or Discussions first. Unsolicited feature PRs or unverified AI-generated PRs may be closed without review.

## Rules for every pull request

1. **One problem per PR.** Keep changes small and focused; don't bundle unrelated cleanup.
2. **Show real verification.** Say how you reproduced the issue, what you ran, and what you observed. "Tests pass" alone is not enough — attach before/after screenshots or a short clip for UI, playback, motion, or export changes.
3. **Disclose AI assistance.** Using coding agents is welcome, as long as you understand, review, and manually verify every line you submit.
4. **Protect user data and repo hygiene.** Never commit credentials, private paths, personal recordings, or build output.

## Local setup & checks

Requires Node 22+ and FFmpeg (plus Xcode Command Line Tools on macOS Apple Silicon).

```sh
npm ci
npm run build:native        # macOS only
npm run build:transcription
npm start
```

Run checks before opening your PR:

```sh
npm run check
npm run test:portable       # macOS, Windows, Linux shared suite
npm test                    # full macOS test suite
```

## Architecture guardrails

- Keep shared timeline, schema, and command logic renderer-independent inside `packages/project-core/`.
- Never mutate source media files.
- Keep UI colours inside `apps/desktop/renderer/tokens.css` (see [docs/design-system.md](../docs/design-system.md)).
- Add portable regressions in `tests/portable.test.ts` for shared behaviour.
- Keep known limits honest in [docs/development-notes.md](../docs/development-notes.md).
