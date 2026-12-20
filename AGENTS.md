# NamiCut app

NamiCut is the video editor, formerly named Nami Editor. Nami is a separate AI-agent workspace app; do not conflate the products or edit/install over that app. Use **NamiCut** in product copy, documentation, agent instructions and new integration examples.
The retained `ai.nami.editor` app ID, `Application Support/Nami Editor`, `.nami-editor`, `*.nami.json`, `NAMI_*` environment variables and `nami:*`/`nami-media`/`nami-motion` bridge identifiers are compatibility contracts, not current product names. Preserve them unless implementing an explicit, tested migration. Do not rename checkout/worktree directories while agents are working in them.

Self-contained product repository. Private specs/art/research/test recordings stay outside this repo.
No code from the BaoCut experiment or Borumi. New implementation and permissive dependencies only.
Core schema and commands are renderer independent. Timeline time is integer microseconds.
Never mutate source media. Commands must validate, revision-check, persist atomically, then notify.
Keep motion editable; cache is disposable. Preview and export share timing/layout interpretation.
All renderer IPC is allowlisted and sender-validated. Motion HTML runs isolated with no native bridge.
Use npm run check, npm test, npm run build:native and npm run build before delivery.
Keep limitations honest in docs/development-notes.md (README.md stays short). Do not enable publishing, paid generation or agent configuration silently.
Interface colours come only from apps/desktop/renderer/tokens.css; read docs/design-system.md before changing UI colours.
