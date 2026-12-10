# NamiCut changelog

Newest first. One entry per release. Each entry: version, date (UTC), a short title, and a numbered list of
user-facing changes, one sentence each. GitHub release notes are copied from the entry. No private names,
paths, keys, customer or test project names, and no internal file or function names.

## 0.3.1 — 2026-12-10 — Updates inside the app

1. Settings has a new Version section that shows your version and checks for updates.
2. NamiCut checks for updates by itself shortly after it opens and every 6 hours (you can turn this off).
3. When an update is ready, download it with one click and choose when to restart; it never restarts on its own.
4. Restarting to update waits while an export or recording is running.
5. A small dot on Settings tells you an update is ready.

Known limits: Apple Silicon only. While NamiCut is in private testing, updates need the GitHub CLI signed in.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.3.1)

## 0.3.0 — 2026-12-10 — Smooth preview

1. The preview no longer redraws the whole editor while it plays, so playback stays light.
2. Cuts land on the exact frame, with no hold and no gap in the sound.
3. 4K videos play from a light 1080p preview copy, made in the background (Settings → Preview quality: Fast or Full).
4. Pausing always shows the full-quality original, and export always uses the originals.
5. Zooms, fades, cuts and graphics move on every screen frame, so slow zooms no longer shake.
6. Graphics load just before they appear, so their first frame doesn't stutter.

Known limits: Apple Silicon only. Uses Homebrew ffmpeg.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.3.0)
