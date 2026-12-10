# NamiCut changelog

Newest first. One entry per release. Each entry: version, date (UTC), a short title, and a numbered list of
user-facing changes, one sentence each. GitHub release notes are copied from the entry. No private names,
paths, keys, customer or test project names, and no internal file or function names.

## 0.3.0 — 2026-12-10 — Smooth preview

1. The preview no longer redraws the whole editor while it plays, so playback stays light.
2. Cuts land on the exact frame, with no hold and no gap in the sound.
3. 4K videos play from a light 1080p preview copy, made in the background (Settings → Preview quality: Fast or Full).
4. Pausing always shows the full-quality original, and export always uses the originals.
5. Zooms, fades, cuts and graphics move on every screen frame, so slow zooms no longer shake.
6. Graphics load just before they appear, so their first frame doesn't stutter.

Known limits: Apple Silicon only. Uses Homebrew ffmpeg.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.3.0)
