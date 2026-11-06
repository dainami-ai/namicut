# Nami Editor

A local macOS recording and editing workspace. Development version 0.1.1.

## Run

Requires macOS 15+, Apple Silicon, Node 22+, Xcode command line tools, and FFmpeg/ffprobe.
The development media tools default to `/opt/homebrew/bin`; override with `NAMI_FFMPEG` and `NAMI_FFPROBE` if needed.

```sh
npm ci
npm run build:native
npm start
```

Choose a content workspace, create a project, then record or import media. Capturing a display,
window or region is independent of the final canvas. macOS owns camera, microphone and screen
permissions. The app never bypasses those prompts.

```sh
npm run check
npm test
npm run pack
```

`pack` creates an unsigned local development app in `release/mac-arm64/`. It is not a notarized
consumer release. FFmpeg and the Python transcription environment are development prerequisites,
not bundled redistributable runtimes yet.

## Implemented

- Projects home with record, import and blank-project entry points; each video has its own folder.
- Native live screen/window and optional camera preview before capture, microphone level display,
  and drag-to-select regions in the preview. Preview streams do not write recording files.
- Resizable media, inspector and timeline panels with retained sizes and neutral charcoal styling.
- Measured source-audio waveforms cached locally; visible waveforms follow each clip's source range.
- Trim gestures clamp at source limits before preview and commit. Core validation remains strict.
- Real sandboxed template previews, editable instances and Save as template into a selected folder.

- Native ScreenCaptureKit display/window/region capture, separate screen/system-audio/microphone
  files, optional AVFoundation camera file, cursor metadata, countdown and pause/resume.
- Takes with source offsets, imported media, editable custom canvases, fit/crop and clip placement.
- Drag clips, trim handles or exact source-in/duration fields, split, remove, volume and mute.
- Word-timed transcription import and local faster-whisper transcription. Transcript cuts ripple
  every track while preserving source media. Individual clip edits affect the selected clip.
- Shared revision-checked command reducer, atomic project saves and session undo/redo.
- Editable motion compositions using the public HyperFrames paused-timeline seek contract.
  Live sandboxed previews, parameter editing, pinned template versions and transparent export.
- Timestamp/position review comments, local authenticated MCP with nine tools, shared agent undo.
- FFmpeg export with edited video, mixed audio, clip layout and motion compositing.

This is a new implementation. No BaoCut or Borumi implementation code is included.
The motion adapter implements the public HyperFrames contract; this version does not bundle the
entire HyperFrames CLI, registry or Studio. Its three examples are original compositions.

## Project files

The app repository is separate from user content. A user-selected workspace contains:

```text
.nami-editor/workspace.json       Connected library paths
Nami Editor Projects/<id>/
  project.nami.json               Authoritative editable project
  media/                         Managed imported sources
  recordings/<take>/             Native recordings and cursor/timing metadata
  motion/<id>/r<revision>-<hash>/ Editable composition snapshots
  exports/                       Finished videos
  .cache/                        Disposable render work
```

The JSON project contains stable object IDs, integer microsecond times, source-time transcript
words, takes, independent tracks, editable compositions, comments and a monotonic revision.
Canvas dimensions never replace source dimensions. Source files are not trimmed or overwritten.
Use app/MCP commands for mutations; editing project JSON behind the running app bypasses history.

## Templates and brand material

In Templates, connect a folder. It can contain template packages one level down, or be a package
itself. `brand.md`, `BRAND.md`, `frame.md`, `design.md` and `usage.md` at that folder's root are read
as guidance and made available to connected agents. They are guidance, not guaranteed model rules.

A template package has `template.json`, `index.html`, and optional local scripts, CSS, images or
fonts. Dependencies must stay inside the package. Images/fonts are inlined for isolated playback.
Network requests are blocked. External subcomposition loaders, remote scripts and media inside
motion HTML are not supported yet; place footage on normal project tracks.

```json
{
  "name": "My lower third",
  "engine": "hyperframes/1",
  "version": "1.0.0",
  "entry": "index.html",
  "durationSeconds": 5,
  "parameters": {"title": "Your name", "accent": "#ef6461"}
}
```

Register a paused timeline in `window.__timelines`. It must implement `seek(seconds)` and should
implement `time()`. A composition may implement `window.__setParameters(values)` to apply text,
colours or other controls. Visual state must depend on the supplied time; do not use timers,
network calls, randomness or autonomous animation. Source and parameters are pinned when inserted.

## Transcription

Use an isolated Python environment with `faster-whisper` and a locally downloaded model. Select
its Python executable in Transcript > Configure local Python, or set `NAMI_PYTHON` when launching.
The default cached model is `base.en`; override with `NAMI_WHISPER_MODEL`. The app does not silently
download models or send audio to an external service. Imported JSON accepts a `words` array or
Whisper `segments[].words`, with text/word and start/end in seconds.

## Agent connection

Choose Claude Code, Codex or a generic local MCP client in Agents. Enable access, then use Copy
setup command (CLI clients) or Copy configuration (JSON clients). Run the command yourself or add
the JSON to the client settings. Keep this app open. Hosted chat clients cannot directly use this
local stdio connection. An enabled bridge is not labelled as a connected agent.
The app never edits agent settings. The connector is a standalone bundled Node script, even in
the packaged app. A private connection file contains the random loopback token. Never share it.
Disabling the connection removes it; each app run generates a new token.

`editor_state` supplies the current project, revision, connected library guidance and capabilities.
Read it before edits. `editor_edit` accepts the commands defined in `packages/project-core/index.ts`.
Times are integer microseconds; rectangles and comment points use normalized coordinates. Import
paths are restricted to the selected workspace. Recording permissions and source selection remain
in the human interface. Every successful mutation is available through the same undo stack.

For a first cut, inspect transcript words, identify explicit source-time ranges to remove, map
them to the current timeline, and submit `cutWords` or `cutRange`. Never replace the whole timeline
with an earlier snapshot. Read review comments before revising a composition. If a revision check
fails, reread the project and adapt the intended edit.

## Boundaries of this development version

- Native camera plus multiple audio devices still needs physical-device synchronization testing.
- Region selection is inside the live preview, not a desktop-wide overlay. The preview refreshes
  at up to roughly 8 fps; recording remains 30 fps. Camera/microphone preview paths are implemented
  but need physical-device acceptance testing. Automatic cursor smoothing/zoom and linked-take
  trim controls are not complete.
- Undo/redo is session-local. The saved project persists; undo history does not survive app restart.
- There is no general keyframe UI, motion nesting, transitions, multi-output project variants,
  publishing, thumbnail generation or analytics yet. These fit the project/provider boundaries.
- Motion renders only at export; preview remains live. Export currently renders motion frames
  sequentially and does not retain cross-export caches. Large/long compositions need performance work.
- Compositions must use the documented seek contract. No arbitrary editor HTML or remote assets.
- Export uses H.264/AAC; odd canvas dimensions are padded by one pixel for encoder compatibility.
- Development recorder fragments are retained on failure, but crash-recovery UX is not yet verified.
- No production signing, notarization, installer, update service or Windows capture implementation.

## Code map

`apps/desktop` owns native windows, IPC, the renderer and local workflow orchestration.
`native/capture-macos` owns capture only. `packages/project-core` owns schema, commands and storage.
`packages/motion` owns templates, isolated playback and composition/export adaptation.
`packages/mcp` owns the agent-facing stdio transport. These boundaries keep future motion work
independent of capture and prevent model/provider choices from becoming project-format dependencies.

## References

- [Apple ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit)
- [HyperFrames public composition contract](https://github.com/heygen-com/hyperframes)
- [Electron security](https://www.electronjs.org/docs/latest/tutorial/security)
- [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk)
