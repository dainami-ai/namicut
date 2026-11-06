# Nami Editor app
Self-contained product repository. Private specs/art/research/test recordings stay outside this repo.
No code from the BaoCut experiment or Borumi. New implementation and permissive dependencies only.
Core schema and commands are renderer independent. Timeline time is integer microseconds.
Never mutate source media. Commands must validate, revision-check, persist atomically, then notify.
Keep motion editable; cache is disposable. Preview and export share timing/layout interpretation.
All renderer IPC is allowlisted and sender-validated. Motion HTML runs isolated with no native bridge.
Use npm run check, npm test, npm run build:native and npm run build before delivery.
Keep limitations honest in README.md. Do not enable publishing, paid generation or agent configuration silently.
