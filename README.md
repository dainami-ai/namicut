# Nami Editor

A local macOS recording and editing workspace. Development version 0.1.2.

## Run

Requires macOS 15+, Apple Silicon, Node 22+, Xcode command line tools, and FFmpeg/ffprobe.
The development media tools default to `/opt/homebrew/bin`; override with `NAMI_FFMPEG` and `NAMI_FFPROBE` if needed.

```sh
npm ci
npm run build:native
npm run build:transcription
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
consumer release. FFmpeg remains a development prerequisite. Local whisper.cpp transcription is bundled; the build
script currently packages the developer machine’s Homebrew whisper-cpp and ggml runtimes with their
license notices (whisper.cpp/ggml MIT, OpenMP Apache-2.0 with LLVM exceptions). A clean-machine distribution check and production signing are still required.

## Implemented

- Desktop display/window click selection and free-aspect area selection, followed by a live preview.
- Floating recording bar with elapsed time, pause/resume and Finish; editor/control windows are
  excluded from display recordings. Completed takes return to their project timeline.
- Direct canvas move, corner resize (Shift preserves aspect) and drag-to-crop, with reset.
- Six layout presets, eight solid background themes, custom colour and saved workspace layouts.
- 0.25×–4× clip speed with pitch-preserving audio export, speed-aware source trims and transcript cuts.
- Duplicate clips, frame stepping, range ripple cuts and clearer normalized audio waveforms.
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
- Word-timed transcription import and bundled local whisper.cpp transcription. Transcript cuts ripple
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
.nami-editor/layouts.json         User-saved layout presets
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

In Transcript, select Fast, Balanced or Accurate. Download a model once, then transcribe offline.
English and multilingual Whisper options are separate choices. Downloads show progress, support
cancellation and verify pinned size/SHA-256 before becoming ready. Audio never goes to a transcription
service. Models live in macOS Application Support/Nami Editor/models/whisper, shared by all projects.
Existing compatible models in the local HyperFrames cache are discovered without copying or deleting
them. The app invokes its own bundled whisper.cpp runtime; installing HyperFrames is not required.
Word timestamps are model estimates and may need manual cleanup. Imported JSON accepts a `words`
array or Whisper `segments[].words`, with text/word and start/end in seconds.

Speed changes preserve a clip's selected source interval and alter its timeline duration. For recordings, Apply speed to whole take is enabled by default and retimes the screen, camera
and audio together, including source offsets. It does not move unrelated later clips. Use range
cuts to remove time from synchronized tracks; individual split/trim/delete gestures affect one clip. Layout presets affect screen
and camera clips across the project. Saved layouts retain rectangles and background colour; individual
source crops remain on each clip. Background themes are solid colours in this version.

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
- Region selection works on desktop overlays and in the live preview. The preview refreshes
  at up to roughly 8 fps; recording remains 30 fps. Camera/microphone preview paths are implemented
  but need physical-device acceptance testing. Automatic cursor smoothing/zoom and linked-take
  trim controls are not complete. Rounded camera masks, decorative shadows and animated background
  themes are not implemented. Multi-monitor selection needs broader mixed-DPI/negative-origin testing.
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


## Recording and timeline update (0.1.3)

The resizable project sidebar supports folders and subfolders. Folder placement is metadata
in `.nami-editor/catalog.json`; project media stays in its original project directory.
Rename the open project directly in the title bar.

Recording studio groups takes under named scenes. The first take in a scene goes onto the
timeline. Further takes remain available until **Use take** replaces that scene's current
material; originals remain on disk and replacement is undoable. Use **Add scene** for the
next section. Camera mirroring applies to preview and the recorded camera file. System audio
can capture all applications or one selected application independently of the screen source.
The preview shows real microphone and system-audio levels. It does not route system audio
back to speakers.

Microphone and system audio use separate lanes. Existing projects are upgraded in memory
on open and persisted on their next edit, without changing media or source timing. Add as
many overlay lanes as needed; editable motion is a clip on a lane. Visual clips can change
tracks in the inspector. Clicking a clip seeks to the clicked time; dragging moves it, and
edge handles trim it. Playback follows the transcript and scrolls the timeline when needed.

Use **Add captions from transcript** to create a separate caption track from the edited,
speed-adjusted source. Select a caption to edit its text and timing, or use CC to hide it.
Captions render with the same SVG layout in preview and export. Replacing captions from the
transcript replaces the current caption edits and can be undone. Caption timing follows
ripple cuts and speed changes for cues contained in the affected interval. Agent commands
are described in `editor_state` and `editor_edit`.

Capture uses a shared host clock and timestamp-based pause intervals. JPEG preview encoding
runs off the recording queue. Each recording's `capture.json` contains initial offsets,
dropped buffers, append failures and callback-delay diagnostics. The local acceptance run
exercised a short four-source capture with pause/resume and no writer drops. Long-duration
endurance and perceptual lip-sync checks remain release work.
