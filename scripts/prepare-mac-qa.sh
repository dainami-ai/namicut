#!/bin/bash
# Run only inside a disposable Apple Silicon GitHub runner.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" = true && "${RUNNER_OS:-}" = macOS && "$(uname -m)" = arm64 ]]
if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then
  HOMEBREW_NO_AUTO_UPDATE=1 brew install ffmpeg
fi
echo "NAMI_FFMPEG=$(command -v ffmpeg)" >> "$GITHUB_ENV"
echo "NAMI_FFPROBE=$(command -v ffprobe)" >> "$GITHUB_ENV"
# Match the pinned browser used by the Windows exporter.
archive="$RUNNER_TEMP/browser.zip"
curl -fsSL --retry 2 --max-time 180 -o "$archive" \
  https://storage.googleapis.com/chrome-for-testing-public/158.0.8127.36/mac-arm64/chrome-headless-shell-mac-arm64.zip
echo "c24d40a3786322ff3a5e3ac6eed162226cbaf07ebe468715407827226b0f8897  $archive" | shasum -a 256 -c -
ditto -x -k "$archive" "$RUNNER_TEMP/browser"
shell="$RUNNER_TEMP/browser/chrome-headless-shell-mac-arm64/chrome-headless-shell"
"$shell" --version
echo "NAMI_EXPORT_CHROME=$shell" >> "$GITHUB_ENV"
npm ci --no-audit --no-fund
npm run build
