<!--
Please read .github/CONTRIBUTING.md before opening a pull request.
Keep each PR focused on one problem. For features, UI overhauls, or new providers,
open an issue or discussion first.
-->

## Problem

<!-- What bug or gap does this solve? Link the issue if there is one. -->

## Change

<!-- Summarize what changed and why. -->

## Affected surfaces

<!-- Mark what this PR touches and note any platform left untested. -->

- [ ] macOS desktop (`apps/desktop/`, `native/`)
- [ ] Windows desktop (`apps/desktop/`, `scripts/stage-windows.mjs`)
- [ ] Shared timeline/core (`packages/project-core/`, `packages/motion/`, `packages/export/`)
- [ ] Agent tools (`packages/mcp/`)
- [ ] Docs / repo files only

## Verification

<!-- "Tests pass" alone is not enough — say what you ran and what you observed.
For UI, motion, playback, or export changes, attach before/after screenshots or a short clip. -->

- [ ] `npm run check`
- [ ] `npm run test:portable`
- [ ] `npm test` (macOS) / `npm run test:desktop` (Windows)
- [ ] No secrets, private paths, personal recordings, or build output included.

<!-- If an AI coding agent helped write this PR, note the model/tool and what you verified yourself. -->
