# NamiCut development notes

Detailed feature notes, limits and history for people working on the code. The short overview is in the
[README](../README.md).

## Home and Library

Home uses one workspace lock for folder changes from the window and agents.
Each catalog write advances the generation. The last 100 successful agent
batches keep a request fingerprint and created IDs for retries. The renderer
only needs the folder tree, project mapping and generation.

Library browsing shares collection scans in memory. Saving, changing roots
or switching workspaces clears the index. A changed private packs directory
refreshes on the next read. Other external edits can take a refresh cycle.
The project style page checks the saved version and digest before showing
a Library preview. The saved project copy remains usable when disconnected.
Agent reads, saves and applying items must still validate current files.

## Agent light on the timeline

The displayed project's saved changes carry their author and touched objects with the state update.
Agent light compares the visible project before and after each edit. A pointer follows the affected
blocks, with a brief colour wash, slice or shrinking copy. Off-screen edits get a jump button.
Reads and rejected commands do not animate. Settings → Agent light turns the display off.

Separate connected sessions use the session name and one of eight colours. A single unnamed
connection uses job labels such as Cuts or Graphics. Helpers sharing that connection cannot be
identified individually. The display caps animations at 60 blocks per group and keeps up to 12
removed blocks for the transition. File changes outside the running editor have no live notification.
The effect is local to the timeline and does not change the saved edit or the exported picture.

## Browser demo engine

[Import and edit a browser recording](browser-demos.md) through a scoped project session. This internal API supports a single page at constant dimensions. The caller supplies the video and any timed events, checks the result on screen, and confirms which waits can be removed. A retake replaces one split clip with an unused take. Different lengths require explicit fitting and ambiguous speech or timing changes require review. MCP and CLI clients can use the [demo editing workflow](mcp/skills/namicut-demo/SKILL.md) on supplied recordings. Recording itself requires an external browser provider.

The internal [browser demo guide](browser-demos.md#coordinate-recordings) describes job ownership, cancellation, queue state and same-project retries. This is a host adapter API. An existing browser provider captures the page. The desktop app does not start new browsers or expose these jobs to agent tools on startup. Resource pressure must be signalled by the host. Frame buffering inside an external encoder and recovery after a host process crash remain provider responsibilities.

## Agent quality review

- When generating captions, skip a word at a cut only if the clip keeps less than 100 ms and less than half of that word in source time. Complete short words and the source transcript remain available. If only fragments remain, generation stops before replacing existing captions. This timing heuristic cannot judge which syllables are audible.
- An automatic layout return cuts immediately when the previous picture is gone. Glides still work when a visible lane continues. Export recomputes automatic placement at screen and camera clip boundaries, even without explicit layout sections.
- Caption-only batches on fully linked captions copy the project once and validate each cue. Projects with review notes or unlinked captions still process each edit separately to preserve remapping.
- Create a project with its name and set the canvas in a separate edit. Pass the current revision even on the first import. For quality checks, use `result.exportId` from completed jobs or `exportId` from a synchronous export. Older jobs may require looking up the matching delivery record.
- `editor_quality` reads a project revision. Without an export it reports timeline issues and pairs visible inserts with nearby transcript words. Caption timing relies on word IDs or an unambiguous phrase. The agent decides whether a cut, hold, or repeated shot fits the brief.
- Supply a current export and step through timeline windows of up to 12 seconds using `nextStart`. An optional previous export covers the same interval. Motion samples use 128×72 RGB at 8 fps. Select a region for a small title and request exact frame comparisons at important cuts and the final frame. Brief errors can fall between samples.
- Levels, sample peaks and cut jumps use the decoded mono or stereo audio at its original rate. Content analysis uses a normalized 8 kHz mono downmix. Delay is estimated against one active normal-speed source. A known, aligned music asset can be checked for shared waveform. Check the full mix separately for peaks, residual noise, lip sync and natural delivery.
- `detailClipId` samples one generated matte or repeats tracking from the first box at 10 fps. Agreement cannot establish that the right subject was selected. Inspect edges and target position in motion.
- The speech trial allows up to 100 ms of trailing silence on the original to account for short audio streams. Render duration checks remain strict. File masks hold the final sample through frame synchronization at the picture boundary.

## Agent production trials

- `insert` accepts a source `in` and `duration` in microseconds. It validates the range before placing linked takes and searching for free space. Omit both to retain full-file placement.
- A ready local audio job with a voice returns `placement` for the current project revision. Check the voice clip count and unmuted originals after `audioApply`, including on cached results and after undo. These counts cannot establish sync or sound quality.
- During export, a single static SDR grade with independent RGB channels can use three 256-entry tables on the decoded frame. Eligibility requires the generated shader to match the saved grade. Luminance-dependent corrections, animation, portrait protection, LUTs and custom edits keep their shader path. Preview is unchanged. Compare decoded samples because rounding and encoding can differ.

## Implemented

- Desktop display/window click selection and free-aspect area selection, followed by a live preview.
- Floating recording bar with elapsed time, pause/resume and Finish; editor/control windows are
  excluded from display recordings. Completed takes return to their project timeline.
- Direct canvas move, corner resize (Shift preserves aspect) and drag-to-crop, with reset.
- Four computed layouts (Screen, Screen + camera, Side by side / Stacked, Camera) for timed sections, with glide transitions, a blue Layout lane at the bottom and separate Canvas backgrounds.
- 0.25×–4× clip speed with pitch-preserving audio export, speed-aware source trims and transcript cuts.
- Duplicate clips, frame stepping, range ripple cuts and clearer normalized audio waveforms.
- Projects home with direct Record, Import video and Plan on Page entry points; each video has its own folder.
- Native live screen/window and optional camera preview before capture, microphone level display,
  and drag-to-select regions on the desktop. Preview streams do not write recording files.
- Resizable media, inspector and timeline panels with retained sizes and neutral charcoal styling.
- Local waveform caches contain min/max peaks from the first audio stream at 48 kHz. Each level has an exact sample stride. The editor requests visible tiles against source time and applies the clip envelope. Media replacement uses a separate uniform grid. Old peak caches are ignored.
- The recording helper finalizes once on stop, including a stop in macOS. The parent drains the child before the next preview. Screen sharing stays paused after an intentional system stop until Resume preview.
- Trim gestures clamp at source limits before preview and commit. Core validation remains strict.
- Real sandboxed template previews, editable instances and Save as template into a selected folder.

- Native ScreenCaptureKit display/window/region capture, separate screen/system-audio/microphone
  files, optional AVFoundation camera file, cursor metadata, countdown and pause/resume.
- Takes with source offsets, imported media, editable custom canvases, fit/crop and clip placement.
- Drag clips, trim handles or exact source-in/duration fields, split, remove, volume and mute.
- Word-timed transcription import and bundled local whisper.cpp transcription. Transcript cuts ripple
  every track while preserving source media. Timing edits follow linked recording sources unless explicitly unlinked.
- Shared revision-checked command reducer, atomic project saves and session undo/redo.
- Editable motion compositions using the public HyperFrames paused-timeline seek contract.
  Live sandboxed previews, parameter editing, pinned template versions and transparent export.
- Drawn review notes with immutable frame evidence, explicit targets, a movable toolbar and agent packets; local authenticated MCP with scoped editing and inspection tools and shared undo.
- FFmpeg export with edited video, mixed audio, clip layout and motion compositing.

This is a new implementation. No BaoCut or Borumi implementation code is included.
The motion adapter implements the public HyperFrames contract; this version does not bundle the
entire HyperFrames CLI, registry or Studio. Its three examples are original compositions.

## Project files

The app repository is separate from user content. A user-selected workspace contains:

```text
.nami-editor/workspace.json       Connected library paths
.nami-editor/projects.json        Stable project IDs → workspace-relative folders
.nami-editor/catalog.json         App collections (do not move files)
.nami-editor/layouts.json         User-saved layout presets
NamiCut Projects/<name>/          Numbered on collision, identity stays in the manifest
  project.nami.json               Authoritative editable project
  publish.nami.json               Local stage, publishing text and optional brief link
  page.nami.json                  The project Page: free-form blocks and "made for" apps
  page-files/                     Copies of pictures and files added to the Page
  publish-files/                  Cover images for the Publishing pack
  posts.nami.json                 What was sent where, and how it went
  delivery.nami.json              Versioned export history and explicit final video
  media/                         Managed copies; original sources preserved
  recordings/<session>/          Separate native streams and cursor/timing metadata
  motion/<id>/r<revision>-<hash>/  Legacy pinned editable compositions
  motion-sources/<package-id>/    Pinned source/dependency manifests
  motion-assets/<sha256>          Deduplicated project-owned media bytes
  review/<id>/                   Durable review evidence and immutable agent packets
  exports/                       Canonical MP4, WAV, M4A, SRT and TXT versions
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
Network requests are blocked. This original template.json route remains compatible. File-backed graphics saved from the Clip inspector use graphic.json, editable source and hashed local dependencies. Choose current values or source defaults when saving. The saved folder can be connected and inserted into another project without the original source or project. Video dependencies must be replaced with explicit scene slots; this save path rejects them. Scene-template slot creation is not implemented yet. For importing existing nested compositions or media, use Import component or the file-backed agent route described below.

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

Open Transcript → Speech settings. Auto prefers an installed Small English for English and a multilingual model for other languages or detection. Large v3 Turbo is an optional local download. Page, the editor and Materials share the same preference. Changing language never installs a model.
When automatic transcription is enabled, new audible timeline sources and saved takes enter the local queue. Which sounds may hold speech is decided per sound: recordings and footage always; an audio file unless it is shorter than 5 s (a sound effect) or its name says music or SFX; a lane named Voice, Music or SFX decides for everything on it. A long music file with a plain title (for example a Suno song name) is still checked once and then reads No speech detected. If the speech tools themselves are missing or damaged, the panel shows one line with Retry instead of a failure per clip, and background checks wait for that Retry; the raw error goes to the log. The panel shows words only. The footer counts the speech still to transcribe; its Details menu lists every sound grouped by timeline lane (music and sound-effect lanes start folded), one line each with Done, No speech, Couldn't transcribe + Retry, or Transcribe, plus Transcribe all. Right-click a clip for Transcribe (Transcribe again when it has words) or Skip source in transcript; right-click a lane name for Transcribe lane. Clips on the timeline carry no transcript badges. All sources filters the reader. Settings → Transcription controls language, model and automatic transcription. The transcript menu toggles headings and timestamps. Paragraph groups by occurrence and pauses. Clips shows separate edited occurrences with timeline times. Timing repair preserves corrected wording. Explicit re-transcription replaces words as one undoable edit.

English and multilingual Whisper options are separate choices. Downloads show progress, support
cancellation and verify pinned size/SHA-256 before becoming ready. Audio never goes to a transcription
service. Models live in macOS Application Support/Nami Editor/models/whisper, shared by all projects.
Existing compatible models in the local HyperFrames cache are discovered without copying or deleting
them. The app invokes its own bundled whisper.cpp runtime; installing HyperFrames is not required.
Word timestamps are model estimates and may need manual cleanup. Imported JSON accepts a `words`
array or Whisper `segments[].words`, with text/word and start/end in seconds.

The right-hand Transcript panel combines audible microphone, system audio and imported clips in timeline order. All audio is selected initially; its menu allows multiple sources together or an individual source. Click a word or pause to seek, drag or Shift-click words to select, and Delete/Backspace to cut the synchronized timeline immediately. A vertical coral dotted join identifies removed media; right-click it in the transcript or timeline to Restore media. Restores survive reopening and preserve unrelated edits. Nested cuts restore the surrounding section first; gaps filled by newer media or join edges moved apart reject restoration rather than overwrite work. Right-click Edit word (or double-click) corrects wording without changing timing. The collapse button closes the transcript toward the right edge, expanding the preview.

Click between words or the pencil to edit display spacing. Space, arrows, Backspace/Delete and Enter edit only whitespace at that caret. Done or Escape exits spacing; Space then plays/pauses from the shared playhead. Display whitespace is saved independently of word text, media and captions, and does not enter exported subtitles or audio. Outside text entry, word/pause selection and the timeline share playback and editing. Use CC Captions to show or hide captions and their lane. Enabling an empty project generates captions from the selected transcript sources, including after deleting every cue. Changing the word count preserves gaps and manual cues. Fill adds missing words in the selected sources. The plus in a timeline gap fills just that range. A fresh transcription can replace word IDs and rebuild generated cues.

Speed changes preserve the selected source interval. Linked sources move, split, trim, duplicate, delete and retime together, preserving recorded offsets. Right-click to unlink or group selected clips. Intact legacy recordings gain links on migration; older takes already split, copied or independently moved remain unlinked to preserve those edits. Transcript words follow edited occurrences, so cutting one repeated take does not cut every copy. Generated captions belong to exact source occurrences and follow moves, splits, trims, speed changes and deletion. Partially cutting a caption preserves its manually edited text.

Layouts affect the selected timeline section (see "Layouts" below). Seven entrance presets (fade, four slide directions, two wipes) share preview/export timing. These are clip entrances, not a full between-clip transition editor.

## Agent connection

Open Agents → Manage or Settings → Agent connections → Add agent.
Select your app and choose **Connect**. Review the workspace and proposed
change before confirming. If the app is missing, install and open it, then
choose **Can’t find your app? → Scan again**.
All configured agents can read and edit videos in the chosen workspace when
shared access is on. Their hosts may send text or pictures to an AI provider.
NamiCut does not ask for their login. Keep NamiCut open.

- **Claude Desktop** — choose **Open Claude** and confirm installation
  in Claude. Manage or remove the extension inside Claude. The local build
  creates `dist/NamiCut.mcpb` from the same connector as manual setup. It uses
  the current user's standard editor profile on macOS or Windows. A practice
  profile cannot open this installer. The package contains no credentials.
- **VS Code and Cursor** — choose Open, review NamiCut in the receiving app
  and approve installation there. These local links contain the launch paths
  and a setup label. Never post them publicly. Manage the server in that app.
- **Claude Code, Codex, Antigravity and Grok** — install their command-line
  tools, confirm the change in NamiCut and restart the agent. Desktop-only
  Codex and Antigravity installations can use **Set up** for manual setup.
- **Kimi, Muse Code and OpenCode** — confirm the local settings change and
  restart the agent. NamiCut adds one entry to the default JSON profile.
  Custom configurations such as OpenCode JSONC stay untouched. Use the
  connection’s options for the matching Advanced setup.
- **Other local agents** — choose **Advanced → Connect via MCP**. This requires
  support for starting a local stdio server. Add only the namicut entry
  to the client’s MCP settings. Copy again reuses the same setup.
  Preserve other entries. For a form, expand Setup details and copy the command,
  arguments in order and both environment variables. Restart the client if needed.
  A client requiring a hosted URL cannot use this local setup.
- **Awaiting approval** means the installer opened. Finish in the other app.
  If the window closed, use **Options → Reopen installer** or **Dismiss**.
  Dismiss hides the reminder. It does not remove a server or turn access off.
  Claude Desktop shows **Installed** when its extension is detected.
- **Open or restart** means the new settings are saved. Open your agent, or
  restart it if it was already running. Ask it to list your NamiCut projects.
  If the agent asks for permission, review the request in that app.
- **Ready** means the managed setup matches or the external app loaded the
  connector. NamiCut remembers the last confirmed load for VS Code and Cursor.
  External removal may require dismissing that reminder in NamiCut.
  **Connected** requires a successful tool response and a recently active session.
  **Last used** means
  there are no live sessions for that setup. Advanced → Test connector checks
  local reachability. Copying, testing and listing tools never count as use.
  Setup reminders in the local profile’s `agent-setup.json` contain the workspace,
  app names, random setup labels and steps. They never grant access or store keys.
- Manual clients appear on first use. Old unlabelled setups show session-only
  activity. Client names and setup labels are diagnostic and confer no access.
  Restarting NamiCut clears activity and preserves setup. **Configured** means
  an older setup has no tracking label. Add one under Options → Track activity
  if desired. Use Reconnect for a moved app. Review custom entries manually.
- Stop session ends that session. Remove setup removes a managed entry.
  In shared mode running clients may continue until Agent access is turned off.
  In per-app mode removal revokes that setup before modifying its configuration.
- Kimi, OpenCode and Muse Code use a guarded file replacement. Repair stages a supported entry before replacing it. NamiCut no
  longer makes a persistent backup of Kimi's other MCP credentials. Old backups are
  untouched. Codex and Claude profile overrides apply when present in the desktop
  environment. Verify the file shown if your host uses multiple profiles.

### Connection permissions

New workspaces start with agent access off. In **Agent connections**, use
**Give access** on managed setups before launch. Verify manual requests in
**Review access**. **Allow new projects** is independent of existing selection.
**Share with agents** sets a direct role or exclusion on one project.
Stored roles viewer, editor and full display as Viewer, Timeline only and
Editor respectively. Existing grants keep their capabilities.
Refresh tools targets one approval in the active workspace. It signals a tool
list change, keeping a valid session credential. An explicitly requested
refresh can replace a lost session credential only for that saved approval.
OpenCode setup accepts strict JSON in a lone .jsonc file. Commented files or
competing profiles need manual setup. Codex setup skips a supported multiline
script argument in an unrelated table. Ambiguous forms require manual setup.

Project overrides and creation choices use version 3 of the local approval
file. Older builds cannot read it. Keep the restricted-mode marker, even on
recovery. A link resolves inside the selected profile and workspace. Its
mapping stays outside the video. Receipts expire when the bridge closes.
The optional handoff.json beside the timeline stores shared plain text,
attribution and a separate note version. It contains no permission decisions.

Editor includes the five [local production tools](mcp/README.md).
The desktop and paired clients share edit preparation. A paired request
must pass command checks before preparation and live approval checks
through persistence. Audio jobs belong to a live grant and project.
Transcription shares decoding per asset and checks each subscriber before
saving. Only desktop requests can resume from the speech journal after
restart. The editor can still monitor all work. Paired export inspection
uses the completed export receipt for the approval and project.

Existing shared setups can use **Limit access by app**. The confirmation ends
shared access permanently for that workspace. Older connectors may need the
current extension or a fresh setup. Ask the agent to list projects, approve the
request in NamiCut, then retry. Restart hosts that cache an older tool list.
Each copied setup identifies one installation. Generate a separate setup for
each app. Match the setup reference on a manual request to the one displayed
when copying its configuration. If approval records are lost, the separate
workspace mode marker keeps access restricted until new approvals are made. The bundled Claude Desktop extension and the default local CLI each
have a dedicated permission. All callers of the default CLI share its permission.
Select the role to change access or revoke. Stopping a session keeps approval.
Pausing access closes all sessions. Re-enabling restores only saved approvals.

The local connector runs in Node mode. NamiCut stores project IDs, roles and
setup metadata in local user data. It generates fresh random tokens on enable.
Only private local bootstrap files contain the live bearer credentials. Do not
copy those files into agent settings, logs or projects. The shared setup file
in restricted mode can request approval only. Setup labels select the bootstrap
file and cannot authenticate an HTTP call. A process with access to other
apps' private files under the same OS account is outside this isolation boundary.
No model provider key is needed.

Use `editor_discover`, `editor_projects`, `editor_open` and `editor_state` in order.
Restricted results omit raw source paths and unrelated workspace data. Viewer
can inspect timeline words, frames and audio levels. Timeline only adds a subset of
timeline edits and team coordination, including Page text and part proposals.
Editor adds local production including copy import, graphics and export.
Share a dedicated source folder, connected library or publishing requests
separately. Publishing and scheduled changes require review even if automatic
posting is enabled for shared connections. The [MCP guide](mcp/README.md)
lists role counts, command discovery and workflow limits. Shared mode retains
its existing posting settings.

### Parallel editing under one approval

A host can use several models or sessions through the same approved setup.
They share the setup's project access and role. The host controls delegation,
which helpers receive tools and whether it asks for additional confirmation.
NamiCut cannot identify separate models behind one connector. A helper on
another machine or setup gets no automatic access. Never send a token or
connection file in a helper brief.

1. Open the approved project and call `editor_team` as lead. Each helper opens
   the same project through its own session and calls `editor_focus` with the
   returned team code, a name and a range in microseconds. Use distinct stable
   `NAMICUT_SESSION` values for local CLI helpers. A code alone gives no access.
2. Use `editor_state` for team presence and the project revision. Ranges are
   advisory. Direct edits to independent objects can proceed together. On a
   conflict, read again and check the intervening edit before retrying.
3. Read `editor_page_read` and `editor_parts_read`. Assign distinct part IDs.
   Use `editor_parts_write` with the current version to propose or update picks
   from existing project assets. Refresh parts after a version conflict. Only
   the lead calls `editor_part_place` using the part ID, current partsVersion
   and timeline revision. Placement supports saved picks and screen or camera
   layouts. Inspect the restricted schema with `editor_discover` before use.
4. A host sharing one connector has one session and one area. Coordinate separate
   proposals by part ID through the lead. Helpers without tools can return
   suggestions to the lead if the creator permits sharing the content.
5. Use `editor_history` with change IDs for selective undo within the live team.
   Human and unrelated agent changes remain protected. **Stop team** in Agents
   stops the group's NamiCut sessions and leaves the setup approved. Start a
   fresh session for a new run. Stopping access cannot stop an external host's
   own processes. **Revoke access** removes that setup's permission for all runs.

Add a rule in `packages/mcp/permissions.ts` and a portable test for every new
method and action. Enabling a restricted route also requires an explicit entry
in `packages/mcp/paired.ts`, a filtered response, and a desktop dispatch check.
Recheck the current grant against saved approvals before commit and response
delivery. Missing or changed approvals invalidate the affected live sessions.
When saving existing permissions, write through the open file handle so a
concurrent deletion cannot recreate old grants. An interrupted, incomplete
record leaves the workspace restricted and requires fresh approval.
Partition cached receipts by grant, version, session and project. Recheck team
authority separately so joining a team cannot cause an undo retry to run twice. Never allow the shared token
as a fallback. The offline CLI reference describes the full build. Live discovery
determines which tools are usable.

In shared mode `editor_discover {}` reports versions, target, revision, selected
IDs, tools and topics. It never pins a project. Use `editor_guide {"topic":"start"}`
for short instructions and `editor_discover {"tool":"editor_first_cut"}` for one
live contract.

The desktop validates First Cut, frame, preview, guide, discovery and transcript
range inputs against the schemas in `packages/mcp/tools.ts`. Add each operation's
effects, example and result description in `packages/mcp/contract.ts`.
These describe potential effects. Posting settings continue to apply. The portable catalogue
test checks examples and matching routes. `editor_transcript_range` reads existing
audible timeline words in [start, end) microseconds. It returns at most 200 words.
For another page send the same range with the returned revision and nextOffset
as offset. Restart the read on revision conflict.

Several agents can work at once. Each connector process is one agent session, named after the
agent app (Claude Code, Codex, Antigravity, Grok, Kimi or the client's own name). `editor_open`
and `editor_create` pin a session to a project without changing the user's screen; every project
tool then targets that project even while the user looks at another one. Project tools accept
an optional `projectId`; one that differs from the pin is refused instead of silently switching.
A session that never names a project is pinned once to the project on screen at its first project call.
`editor_show` opens Page, Edit (default) or Post only on request. The desktop checks that the requested view opened and reports focus separately. It leaves window arrangement to the OS. Older reveal requests open Edit, and the old Library placement flag is ignored. There is no edit
lock: many agents and the user edit one project at once, and writes still run one at a time per
project. Every revision bump gets a receipt (`change-touch.ts`): the objects it touched by kind and
id, the timeline seconds, and a ripple when a cut or insert moved the timeline (items that only
slid are not touched). A write made on an older revision is tried on the latest project and lands
unless a change since touched the same objects or rippled at or before its seconds; otherwise it
is refused with who changed what and their changeIds (this covers the app's own edits too). A
revision older than the kept receipts still gets "Project changed… read it again". Agent writes
return `changeId`. Where supported, use the same `requestId` with identical arguments in
the same session and project for up to ten minutes. A different payload or operation
returns `request_conflict`. One-shot CLI commands need a stable `NAMICUT_SESSION` to
share this behavior. Access changes and restarts clear the cache. The connector
does not automatically replay writes after a lost response. Check state or job
status for `unknown_result`. Errors include recovery guidance and conflict details in
MCP structuredContent and CLI stderr JSON. The same app
twice is named "Codex", "Codex 2" per video, with a colour index (8, repeating). Edits may carry a
one-sentence `summary`; NamiCut keeps a per-project change list (`.namicut/changes.json`, last
500 entries, project file unchanged) with who changed what, the receipt, and which changes were
undone; `.namicut/changes/<id>.json` holds the before/after of only the touched objects. Undo and
redo receipts are kept in memory only, so after a reopen a write from before an undo must read again.
Some tools still need the exact current revision (first cut, frames, review frames, history). The Agents tab lists only agents' changes (newest five, "Show all" for the rest), and offers Undo only when the newest change is an agent's, because undo always takes back the newest change. `editor_guide` returns the working rules.

Agents that can run commands but do not speak MCP can use the `namicut` command
(`NamiCut.app/Contents/Resources/bin/namicut`; Advanced → Copy CLI command copies the local command): `namicut guide`, `namicut tools`, `namicut call <tool> '<json>'`. It runs with the
app's own Node runtime and uses the same tools and pins. Each call is its own session
unless `NAMICUT_SESSION` is set (`NAMICUT_CLIENT` sets the name shown in NamiCut), so pass `projectId` on every project call; frame pictures are
written to a temporary PNG file and its path is printed.
Each open project has its own undo history, so switching the screen no longer clears it.

`editor_state` supplies the current project, revision, connected library guidance and capabilities.
Read it before edits. `editor_edit` accepts the commands defined in `packages/project-core/index.ts`.
Times are integer microseconds; rectangles and comment points use normalized coordinates. Import
paths are restricted to the selected workspace and explicitly approved asset roots (resolved symlink targets included). Recording permissions and source selection remain
in the human interface. Every successful mutation is available through the same undo stack.

For a first cut, inspect transcript words, identify explicit source-time ranges to remove, map
them to the current timeline, and submit `cutWords` or `cutRange`. Never replace the whole timeline
with an earlier snapshot. Read review comments before revising a composition. If a revision check
fails, reread the project and adapt the intended edit.

## Visual feedback and agent review

Choose **Review → ＋ Note** to pause and type immediately. The editor draws the composed frame in the background from original media, including motion, captions and layout. A pending draft can be saved locally while that frame finishes. If the revision changes, keep the text and recapture explicitly. New notes target **Whole frame** by default. Selecting a clip is explicit; drawing around an object does not silently identify or target it. A time range is separate from spatial targeting. Use the timeline to choose the captured start frame and enter the range end.

The floating toolbar supports pin, pen, highlighter, arrow, rectangle, colour/stroke width, mark selection/deletion, drawing undo/redo and Clear drawings. Drag its handle or use arrow keys while the handle is focused. Position is remembered on this device, bounded on resize and resettable from the toolbar menu. Drafts stay local across panel navigation/reopening. Save note is the durable project operation.

Saved notes retain the clean PNG, marked PNG, optional crop/reference, normalized editable marks, time/range, target, revision and version history. `review/` contains durable evidence and immutable handoff packets; it is not disposable preview cache. Notes and drawings never enter the video export. Earlier text/pin comments remain available, labelled as having no saved image. Whole-frame notes keep their original timeline time; explicit clip notes follow source time through unambiguous edits. Missing or ambiguous targets require remapping. Range drawings are single-frame evidence, not object tracking; range replay uses the original timeline interval.

**Active** lists open feedback at its current location. Only attached, active notes show markers while Review is visible. Pick a number to choose between nearby notes. **Resolve note** closes feedback without requiring an agent. **Approve** accepts a current result after comparison. Both move the note to **Done**. Select notes to delete them together. Undo restores the deletion. This leaves existing packets and source files intact. Copies shared earlier cannot be recalled.

**Dictate** pauses for a single note. **Live pass** records up to five minutes of microphone input as you watch. Click the picture to pin a point and the displayed frame. Drag to hold the frame and draw while speaking. Use **Resume** to continue playback and **End pass** to review, split, merge or retime notes. Each group of up to 100 notes saves as a separate undoable edit. If saving stops, retry the remaining notes. Speech without a point uses the sampled player clock at the estimated speech onset. Check the timestamps when seeking or speaking across cuts. Completed phrases become editable during recording. Closing the panel stops the microphone and finishes the draft. Draft recovery stores text and pending pins locally. Audio for an interrupted phrase can be retried while the project stays open. Leaving the project discards unprocessed audio. The Mac build keeps a local whisper.cpp worker loaded for up to a minute between requests. Windows and fallback runs use local command-line tools and remove temporary audio after each phrase. Recognition speed and phrase boundaries vary by model and device. Use headphones to avoid playback bleed. Choose an installed model or explicitly download one in speech settings. Start with base.en for English or base for multilingual speech. Real microphone permissions, acoustic timing and model speed require device testing.

**Prepare brief** packages selected notes and shows their evidence. **Copy brief** copies instructions; **Open folder** exposes the self-contained packet and PNGs for manual attachment. Preparation/copying is not sending, reading or approval. Existing explicitly enabled agent connections can call the following tools (restart an existing MCP bridge process after rebuilding to load the new tool list):

- `editor_review_packet {packetId}` for the saved notes and relevant timeline/transcript context.
- `editor_review_image {packetId,noteId,kind}` for actual PNG image content (`clean`, `marked`, `crop`, `reference`).
- `editor_review_frame {noteId,revision,packetId}` to draw the current composed result for that note in the background, return the PNG and mark the note Ready.
- `editor_frame {time,revision}` to look at any composed frame.

Agent frames are drawn by a hidden worker with the export engine (footage, layout, graphics, captions), so they work while NamiCut is covered, minimised or showing another video, and never move the user's playhead. Pictures are up to 1600 px on the long edge; on the development Mac a first frame took 1.4–4.8 s and a repeated frame about 0.7–1.2 s, and a frame matched the exported frame at 46 dB PSNR. Frames run one at a time; Stop cancels a stopped agent's waiting frames.

### Temporary media

One frame worker and two preview workers can each keep one reusable folder under the app profile's `frames/` directory. Switching projects in a slot, ten minutes of inactivity, or quitting releases idle files. Saved review videos are separate. Startup only reclaims marked folders whose app and worker have both stopped. Older `frames/projects/` folders are left alone.

For local files of at least 64 MiB on the same volume, macOS workers try a native copy-on-write clone. Modifications can consume additional disk space. Unsupported filesystems and smaller files may require full copies. Large cross-volume export sources still use checked links.

After a cancelled export stops, NamiCut removes its partial render and checks whether the original inputs can recreate the frozen revision. A retry waits for that check. Verified copies can be released. If the originals later change or disappear, retry may require restoring the original files. Failed and interrupted work, unavailable originals and uncertain publication records retain recovery data. There is no global storage limit.

Always include the current packet ID for a note that has been prepared, including after a change request. Only notes never prepared in a brief allow a direct report without one. Agents answer a packet with `editor_review_report {revision, packetId, notes:[{noteId, outcome: addressed|blocked|open, reason?}]}`: addressed notes get a result drawn in the background and become Ready for you; blocked notes need a reason and stay Active with it; open means not done. A chat message saying "done" does not change any note. While an agent holds a packet it has read, its notes show as Working; that state lives with the agent session (not in the project file), so reading notes never changes the project revision, and each answered note leaves all reader assignments on that project. Stopping or closing a reader ends its own assignment.

Done notes stay Done and Ready notes stay Ready after later edits; they are flagged "changed since" instead of reopening. Use **Refresh result** on a changed Ready note before approval. Each note keeps up to ten earlier results. Done notes cannot be prepared again or reported on until the user reopens them.

Only the user accepts a fix, requests another change or reopens it. Agents use the normal revision-checked edit commands and shared undo history; they cannot use `reviewSave`, `reviewBatch`, `reviewDelete`, `reviewDeleteComment`, `reviewStatus` or legacy `resolve` through `editor_edit`. Legacy `comment` remains available for text-only notes. The deletion notice uses the exact change receipt. Undo refuses conflicting changes.

Saved evidence uses the background frame worker up to 1600 px on its long edge. A draft preview may use a playback proxy. Capture can fail if original media is unavailable. Arbitrary motion-element picking, automatic object tracking, in-app multi-model chat and automatic agent dispatch are not implemented. References are PNG/JPEG/WebP images only. Unreferenced capture files from cancelled drafts or failed saves are currently retained; no automatic evidence cleanup runs. A synthetic 21-minute 48-second project with 192 clips, 5,700 transcript words and 120 review notes was tested on the development Mac. With transcript and Review open, four consecutive 20-second playback samples reached approximately 17.7 ms p95 UI frame intervals after removing repeated deep clip comparisons and shipping the production React runtime. This measures an 80-second section of the long project, not a full-duration endurance or perceptual audio/video certification; broader device testing remains necessary. Test connections do not configure a user's external agent or enable paid generation.

## Boundaries of this development version

- A five-minute four-source capture with five pauses, including rapid pauses, passed on the development Mac: zero writer drops, append failures or backward timestamps. Camera/screen ends differed by 10 microseconds, microphone by 25 microseconds, and system audio ended 16.68 milliseconds earlier. Audio decoded sample counts matched the native clock exactly. This is not an hour-long or perceptual lip-sync certification.
- The studio offers 24, 30 or 60 FPS screen capture, independently of canvas/export FPS. ScreenCaptureKit is variable-frame-rate: static content and device/load limits can reduce delivered FPS. Camera cadence remains device-controlled. Live previews target up to 30 FPS, with a 1440-pixel maximum edge (camera preview 1280×720), and per-source backpressure prevents a slow renderer from queuing stale frames. The camera records 1920×1080 when the device offers it, otherwise 1280×720 or the device default. The first recording in an empty project sets the canvas size from the screen file (never the camera) and the canvas FPS from the capture FPS. Startup warms devices inside the three-second countdown. Multi-monitor mixed-DPI layouts need broader testing.
- Preview zoom (`renderer/viewer-zoom.ts`) is view only: pinch/⌘-scroll zooms 5–1000% around the pointer, two-finger scroll pans when zoomed; dragging the black area, Space + drag anywhere and middle-drag move the picture at any zoom (it snaps back to the centre when dropped near it; a Space tap without a drag still plays/pauses, on release), `+`/`-`/`0` and double-click on the black area. It is one CSS transform on the stage, so tools and marks inside it follow the picture. Video stays sharp; a review capture is taken at fit size, so its frozen still looks soft when zoomed in. The stage exposes `data-viewer-scale` for a future renderer that draws at the zoomed size. The agent preview pop-up still places itself from the zoomed stage box.
- Undo/redo is session-local. The saved project persists; undo history does not survive restart.
- Custom effects use GLSL `vec4 effect(vec2 uv)`. The Inspector builds sliders from `// @param` lines. The preview compositor and bundled headless export browser run the same shader. Only the last active custom effect runs on each clip. Custom effects do not support individual masks. An Adjust item in preview only affects lanes in the same canvas band, so HTML graphics can separate it from lower footage. Export applies the adjustment to all lower lanes. Base64 frame transfers make long 4K exports slow. Run `npm run build` and `node scripts/test-custom-effect.mjs` to compare the preview, frame worker and export.
- No general keyframe UI, nested motion editor, handle-aware between-clip transitions, multi-output variants, publishing, thumbnail generation or analytics yet. Entrance effects are available, not every ChatCut transition.
- Local profile/settings are implemented; cloud accounts and sign-in are not.
- Motion renders at export; preview remains live. Background workers use the public HyperFrames engine with two bounded transparent-frame capture sessions, a streamed lossless animation cache, and NamiCut’s isolated seek protocol. Matching previous project caches are reused. New capture caches live in the app profile and are disposable. Source, variables, timing, dependencies, output resolution and runtime changes invalidate the affected animation. Cold exports of animation-heavy shorts can still take minutes; warm exports reuse that work.
- Compositions must use the documented seek contract. No arbitrary editor HTML or remote assets.
- Video export uses H.264/AAC; odd output dimensions are padded by one pixel for encoder compatibility. Audio-only WAV/M4A, SRT and TXT outputs are also available.
- Recorder fragments are retained on failure, but crash-recovery UX is not yet verified.
- Signed Windows updates require a publisher-pinned installer. Verify public availability separately for each release.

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


## Recording and timeline update (0.1.4)

The resizable sidebar has nested folders, project drag-and-drop, inline rename and contextual project/folder actions. Folder placement is metadata in `.nami-editor/catalog.json`; media stays in its original project directory. The profile footer opens local settings, workspace selection, model management and agent connection setup.

Record keeps the last verified frame dimmed while a new preview connects. Discovery and startup run in sequence. During preview the existing native helper handles source refreshes, avoiding interference from another process exiting during screen capture. Start waits for a fresh frame. A missing named microphone requires an explicit fallback choice. During a take, Mic and System show independent input peaks. Views controls the local camera, script and screen previews. The coral perimeter stays visible even with the preview hidden. Window tracking is sampled and can briefly lag a drag. ScreenCaptureKit excludes the recorder process. The size label uses the capture filter’s pixels per point.

Add from Page copies only a text selection, cell or column into the script. The floating Page tab uses a read-only snapshot taken at Start. Attachments are represented by labels. The Page tab pauses script scrolling independently of recording.

Recording defaults and named templates belong to one project. Customize shows live frames from the enabled inputs. Use layout sets a Custom default without adding a template. To keep a reusable variant, check Save as template and give it a name. There is no template rename or delete UI. Applied layouts copy the template’s framing and background to timeline sections. Changing the default leaves earlier takes intact. Cancel discards layout changes, though imported images may remain as unused project assets. Review plays original sources and shows the chosen composition. Use Edit to review timeline cuts, transitions, zooms and effects.

Record next appends a chunk after the current edit. Redo and Media → Previous takes → Restore swap a take in place and ripple later material. A spare keeps its cuts, layout and captions. Page matching follows the selected filmed asset. The optional teleprompter accepts a local draft or a copy of Page text. Camera-only uses AVFoundation for camera and microphone. System sound uses ScreenCaptureKit independently. With Screen and Camera off, Record records sound only (helper `kind: "audio"`): the microphone gets its own AVFoundation session and system sound its own ScreenCaptureKit stream; a film take is audio clips only and never sizes the canvas, a Material is a file chip on the Page. The top-bar Record on the Page tab opens Record material aimed at the line or table cell last clicked (after the last block when none). The Page always goes to the recorder: it starts hidden unless the teleprompter is on, and the bar's Views has a Page (or Teleprompter, with a script) switch to show it. A 10-minute 2nd-display + camera + mic + system sound take measured 0.3 ms/min trend between flash markers and beeps (within 60 Hz frame jitter), no dropped frames or samples; camera sync against a visible marker and physical device unplugging were not measured.

Screen, camera, system audio and microphone remain separate editable sources, linked by recording occurrence. Multiple overlay lanes accept motion and imported media. Right-click tracks to reorder, mute, hide or remove an overlay lane; fixed source lanes can be muted/hidden but not deleted. Right-click clips for speed, entrance effects, grouping, duplication and removal. Clicking a clip selects it and seeks to the click. The ruler and transcript also seek. Preview speed is independent of export speed.

Capture uses one host clock and timestamp-based pause intervals. Audio fills sample gaps with silence and trims overlap; stopping drains delayed samples before closing writers. Source lengths use measured sample counts rather than AAC padding. Device cleanup is bounded after files finalize. Each take's capture.json includes startup, offsets, sample/gap corrections, dropped buffers, append failures and cleanup diagnostics. Each source's `startOffset` (microseconds after recording started, on the shared host clock) is stored on the take and places its clip. `cursor.json` (version 2) samples the pointer at the display refresh rate and records mouse down/up with the button, the system cursor image/type, and key-down times only (never which key). It uses macOS event times, so no Input Monitoring permission is needed; it records all clicks and keys on the Mac during the take, including outside the captured area. New recordings leave the cursor out of the screen video (helper option `excludeCursor`, on by default; no UI toggle) and the editor redraws it from `cursor.json`. Clicks on NamiCut's own windows (the recorder bar) are listed in an optional `ignoreRects` array, and `end` records when sampling stopped. If the cursor data cannot be saved, the app says so and draws nothing after the last saved point. While recording, the floating bar warns when screen frames stop for 2 seconds, the microphone is silent for 4 seconds, or the camera stops, is busy or disconnects; changes are logged in capture.json. If system sound does not start within 3 seconds (or fails), recording continues without it and the bar says “System sound unavailable”; screen capture that does not start within 10 seconds stops with a clear error instead of hanging.

**Record material** is the same Record window aimed at Materials: opened from `/record` on a Page line, a table cell’s Record…, the Add material picker’s Record… or a Materials panel’s red dot. A screen + camera recording becomes two Material cards side by side, marked as a pair (`pair` in `materials.nami.json`): “<name> · Screen” (with any system sound) and “<name> · Camera” (with the microphone), each keeping its files’ start offsets; a screen-only or camera-only recording is one card. They are named after the spot (“Proof · clip 2”, “Hook · clip 1”, “Screen recording 3”) and placed there (two blocks, or two chips in a cell); each card adds or drags on its own with its sound, and Edit’s “Add to timeline” in the preview (or ⋯ → Add screen and camera) adds both as one linked set on the recorder’s clock. Older recorded cards that kept the camera inside the screen card’s set are split the same way once when Materials are read (files are not moved; the Page gets the camera after the screen); nothing goes on the timeline and no take is made. Further clips from the same line follow the previous clip. Its cursor stays in the picture (no `cursor.json` is used). While any recording runs with the camera on, a floating camera box (S 160 / M 220 / L 300 pt, drag anywhere) shows the live camera; Views on the recording bar controls visibility and size. Shown, size and spot are kept in the profile’s `camera-box.json`. The box and bar are content-protected NamiCut windows, so the recorder (which excludes NamiCut’s process) leaves them out. To film the controls with another recorder, put `{"filmable": true}` in the profile’s `recording-controls.json`; it is read at each Start and NamiCut’s own recordings still leave them out. The box never opens the camera: the native helper, which records the camera, also sends it small JPEG frames (640×360, one in flight, acknowledged by the box; nothing is encoded while the box is hidden), so the camera has one client and keeps its recording format. The helper reads frame acknowledgements on their own thread so frames flow during the 3-2-1. On Start the NamiCut window hides at once (no minimize animation) and a big 3 · 2 · 1 (a floating, click-through, content-protected window in the middle of the recorded display) counts down from the helper’s `countdown` events while the camera box is already live; the window comes back on Finish, stop or an error. Record material keeps its teleprompter in the window (off for each new window; the film’s `project.teleprompter` is untouched) and starts with the mic on (last device, remembered in `namicut.quickCapture.mic`); each window has a session id echoed on `materialRecorded`, so a late clip from an earlier window is saved but not listed in a new one. The bar window’s empty transparent part (when the popover or warnings grow it) is click-through. Clicking a Materials card (Page and Edit) opens a preview player (Space, ←/→, Esc; a camera card plays its microphone with it); moving the mouse across a video card skims it silently.

## Layouts, silence and final versions (0.1.5)

An open project has Page, Edit and Publish tabs. Publish previews completed exports and lets you select the final video. `delivery.nami.json` records immutable export paths, source revision, dimensions, duration and final selection. Later edits do not replace the final. Publishing, scheduling and analytics are not implemented yet.

The neutral Layout lane stays beneath the vertically scrolling media lanes and stores non-overlapping timed sections in `project.nami.json`. Click a section to open its Layout gallery and Properties. Choose a preset in a Default layout gap to create a section. Blade-cut a default gap, or select it and use Split at playhead (S), to create two editable sections in one undoable command. Both initially inherit the existing clip framing and canvas; cutting a layout does not cut the footage. The tool menu shows its keys: B enters Blade; clicking splits a section or linked media group. V returns to Select; Escape also exits Blade. Mac also keeps Ctrl+S and Ctrl+A for the two tools. Clicking a clip moves the playhead to that spot. Dragged clips, edges and the playhead snap to clip edges and the playhead; hold Cmd on Mac or Ctrl elsewhere to turn snapping off. Cuts, trims, moves, deletes and undo show at once and are saved behind (`renderer/pending-edits.ts`): the main process stays the only writer, a refused edit leaves the screen again, and quitting waits for edits still in the queue. Text editing and Cmd+A keep their normal behavior. Select, drag, trim, split, duplicate or delete sections; transcript ripple cuts also retime layouts. Screen and camera arrangement, crop, visibility, shape, device frame, shadow, padding and background are evaluated by the same functions in preview and export. Regions without a section use the automatic layout in projects created since the layout redesign, and the base canvas and clip settings in older projects.

**Layouts.** The Layout panel has four layouts: Screen, Screen + camera (a bubble), Side by side (Stacked on portrait canvases) and Camera. Their geometry is computed from the canvas size and the real source shapes: padded screens keep their full picture, side by side tiles share the same height and edges, the bubble sits over the screen's edge, and rounded corners, a soft shadow and a thin edge line are drawn on the picture itself. Adjust per section: bubble position (8 snap spots; drag the bubble on the preview), camera side and split, with Reset and Apply to all sections. Padding (Canvas), camera shape and camera size apply to the whole video. Each section has Transition in: Glide (default, a 0.8 s spring from the previous layout, the same frame by frame in preview and export) or Cut. Clip > Position & size no longer applies to screen and camera clips. Sections from older versions keep their rectangles and render as before ("Custom"); picking a layout replaces them. Saved layout libraries and per-section backgrounds are no longer offered in the panel (older per-section backgrounds still render and can be reset). When the camera is cropped (bubble, side by side, stacked, portrait camera), one project-wide face point stays in frame: it starts at the upper middle, and clicking the face on the small camera picture in the Layout panel's Camera group moves it. The four layout tiles are small previews of the section's own screen and camera on the project background, drawn with the same layout maths; with no media yet they show plain dark tiles. New projects start on the "Charcoal Sweep" wallpaper (Graphite collection, `graphite-06`) (copied into the project); existing projects keep their background. Face tracking, camera background removal and transition sounds are not implemented.

Backgrounds include 180 original generated designs in six collections: Prism, Graphite, Solstice, Radiant, Opal and Tidal. Each has separately composed landscape (3840×2160), portrait (2160×3840), square (3840×3840) and social (3072×3840) variants. Default builds bundle all images and small picker thumbnails for offline use. Selecting a design copies all four full-resolution files into the project; preview and export choose the nearest composition for the canvas ratio, using centered cover for other shapes. The compact picker includes family filters and an expanded library. Previous vector wallpapers and fixed gradients continue to render in older projects.

For an isolated compact build, set `NAMI_WALLPAPER_ORIGIN` at build time to an approved HTTPS origin serving immutable `/v1/<sha256>.webp` files. The build stages 128px picker tiles, 960px temporary canvas previews and the four default originals. Browsing stays local. Selecting a missing design fetches its active format first. The editor verifies the originals against the bundled catalogue and saves all four with one undo step. An offline miss leaves the previous background in place. Project media remains independent of the user cache. The dedicated v1 origin is `https://assets.namicut.tech`. Keep the origin unset for normal distribution until package and offline upgrade checks pass. Released compact clients rely on the immutable URLs even after rollback. Never reuse this public origin for project files, restricted content or model weights.

Compact builds add **Settings → Wallpapers**. Keep all offline downloads the missing originals with two workers. It verifies existing copies, resumes partial collections and pins the complete set per profile. Unpin keeps files on disk until Clear cache is confirmed. Cleanup skips other entries and refuses active transfers, pinned collections and redirected cache roots. Saved projects keep their own copies. The full offline build has no download controls. Run the portable wallpaper tests for cancellation, integrity, limited space, offline reopening and cache cleanup.

Create linear or radial gradients with 2–16 colour stops, stop positions, angle and radial center. Gradient and solid-colour presets can be named, saved, updated, duplicated, deleted and reordered by dragging or the move buttons. They persist in the workspace's `.nami-editor/background-presets.json`; applied values are copied into the project and support undo independently of later library edits. Preview and export share the gradient geometry and colour interpolation.

Installed Mac still wallpapers and custom PNG/JPEG/WebP/HEIC images are copied into projects. Remote Apple catalogue/download choices have been removed; Apple's artwork is not bundled. Dynamic wallpapers are used as stills. Saved layouts live in `.nami-editor/layouts.json`; their images and all four wallpaper variants are copied into `.nami-editor/layout-assets/` for reuse across videos. Asset provenance and the distribution manifest are in `assets/wallpapers/`. Normal builds require no generation account or private source-art folder.

Transcription uses bundled local Silero VAD to distinguish speech from background noise, then whisper.cpp word timestamps within speech. Check word timing runs a new acoustic pass using an installed Whisper model and aligns it to existing words, preserving corrections and IDs. Unmatched words are marked uncertain and are not played as confident captions. Source-time pauses and word ends drive the same preview/export intervals. Generated caption timing follows repaired words; manually edited cues are not rebuilt implicitly. New captions default to one word at a time, with optional groups of three or five. Speech and word boundary estimation is approximate: very soft speech, music/overlap and recognition errors still need review. Large timing checks partition on unique five-word matches. Ambiguous sections retain their previous timing and are marked for review. No audio is uploaded. The MIT Silero model is versioned and hash-checked with its license in native/transcription/models; npm run build:transcription bundles both local executables, libraries and the model.

Development review can use NAMI_USER_DATA pointing to a separate app profile together with --workspace pointing to disposable media. This keeps model settings, connection metadata and app preferences separate from the normal app.

### Desktop redistribution

Both builders stage notices in the app resources. Follow the [distribution checks](redistribution.md) for each final build. Packaging alone cannot verify corresponding source availability or artwork rights.

### Disposable test runs

`npm test` and the motion preview and export checks in `npm run test:community` give each worker a fresh temporary folder. The Electron checks also use a private profile. Signed packaging uses a separate temporary ZIP for Apple and removes it after submission and stapling. The release files stay in `release/`.

For one-off automated preview or export checks, run `node scripts/scratch.cjs path/to/check.cjs`. The child inherits isolated `TMPDIR`, `NAMI_USER_DATA` and `NAMI_AGENT_HOME` paths. Have the check create a disposable workspace under `os.tmpdir()`, pass that workspace to the app with `--workspace`, and wait for the app and all workers to exit. Keep logs and selected evidence outside the temporary folder. Only use generated media or disposable copies inside it.

Success removes the run folder and everything inside it. The runner prints the path at startup and keeps remaining files on failure or interruption. After investigating, check that no process is using them before removing them manually. A hard stop may leave only the startup path in the log. There is no search for old folders and no cleanup during ordinary editing.

Static device artwork, wallpapers and captions use CPU SVG rasterization, avoiding hidden-window compositor failures. Editable HTML motion still uses the isolated Electron seek renderer. Original media remains unchanged.


## Recording, delivery and project home

New projects can use the default folder or a user-chosen content folder inside the workspace. The latter creates a new, empty `NamiCut Project/` folder; it never merges into an existing folder. Legacy `Nami Editor Projects/<id>/` folders reopen without moving. The registry stores relative locations, so a workspace can move as a unit. Open folder can register a nested project or locate a moved project; duplicate IDs at an existing location are rejected. Renaming a project updates its title and future export names, not existing directories or exports. Missing managed sources remain visible in Files and can be restored by selecting the original with matching dimensions, audio and sufficient duration. Existing sources cannot be overwritten.

Record previews show the whole picture at the source's shape (screen and camera the same width). Record starts on the main display; Display/Window/Area and frame rate sit under the screen preview; camera mirroring is a button on the camera preview. Area selection supports drag, move, resize and exact logical-point dimensions; preview and recording receive the same crop. Pixel dimensions are shown separately from logical selection coordinates. Window candidates follow native stacking order. Preview events carry session IDs so late events from old selections cannot enable Record. Per-channel sequence acknowledgements bound outstanding JPEG frames across native encoding, IPC and display; camera samples use host-clock timestamps in preview as well as recording. Native permission errors remain visible rather than being replaced by a timeout. First-frame and stale-source states are actionable. Source and device choices survive returning from a take in the same open project. Camera/microphone are activated only when selected; no audio is monitored through speakers.

During recording the coral border marks the selected display, window or area. It ignores clicks and is excluded from capture. The window border follows sampled bounds and can lag a fast drag. The floating camera and teleprompter remain available in Views. Save size accepts an optional name. Leave the field blank to use the dimensions as the label. Edit size can rename or remove the current preset. Each width and height pair in logical points has one entry in the local profile’s `area-sizes.json`. Reusing a size on another display can change the pixel dimensions. The picker disables sizes that do not fit.

Add from Page imports plain text in reading order. Click a header for a column, select whole tables, Shift-click a range or use Command or Control to combine selections. Drag to highlight excerpts. Column and table selection skip header rows. Use layout applies an unnamed project default. Save as template adds a named project preset. In clip review, Use default copies the current choice once. Later changes to the default leave the clip alone. Applying a layout to a recorded material affects future insertions. Clip review shows source footage with its layout. Check timeline effects in Edit.

Export opens settings from both the editor and project home. MP4 uses independent output size/FPS/compression, with Fast/Balanced/Best/custom choices and optional burned captions. Every preset keeps the project frame rate unless a different frame rate is chosen. Presets fit inside their 720p/1080p/4K bounding boxes without upscaling; custom width permits proportional upscaling. WAV PCM24 and M4A AAC export the edited mix at 48 kHz in mono or stereo, sharing trim/speed/gain/mute/offset rules with video. SRT uses the edited caption intervals; TXT contains retained transcript words. Missing captions or transcripts produce an explicit error. Current export scope is the whole video; scene/range exports, batch outputs, GIF and other codecs are not implemented.

Each export uses a project snapshot and creates a new canonical file. Completed history records format, settings, byte size, editing revision and render-content identity. Existing v1 video history reads unchanged; new output history writes v2 for typed artifacts. Audio/text cannot be marked as the final video. Rename and publishing-text changes do not by themselves mark a new export's content stale; legacy videos without content identities retain their conservative revision check. Cancellation removes the owned partial output. Preparation is indeterminate; encoding progress comes from FFmpeg. If a delivery copy fails, the canonical completed file remains available. Save copy retries through a native save dialog, including explicit overwrite confirmation for an existing destination. Exports never overwrite canonical versions or original/project files.

Workspace home offers grid/list, search, stage filters, real paths and inline rename. Project home separates Overview, Page, Exports, Files and Publish. The Page is one free-form document per project (text, headings, lists, checklists, toggles, callouts, tables, dividers, images, video, files and links) that the user and agents both write; it autosaves, merges edits to different blocks, and asks before overwriting when two people change the same block. Dropped or chosen files are copied into `page-files/`; originals are never moved. The editor's Page rail button shows the same page beside the canvas. Agents use editor_page_read/editor_page_write with a version check. Not supported: nested pages, databases, comments, colours or columns, undo of page edits through editor history. Files distinguishes recordings, managed copies, motion and outputs, with Finder/path actions. Publish holds the Publishing pack, saved in `publish.nami.json` next to the old draft fields (which stay as they were, so older builds still open the project): the video (an export), up to 3 covers (a frame from the video or an image, copied into `publish-files/`), up to 3 titles, one row per app with its own caption, limits and settings, and More blocks that can be tagged to apps. Old drafts show as a pack until the first edit. Agents use editor_publish_read/editor_publish_write with a version check. Copy all / Save text file… export the pack as text. Sending goes through the Posts queue: a send freezes exactly what goes to each app. Pressing Post in the app is its own approval. An agent's editor_publish_send waits in the Posts queue (sidebar Posts, with a count) when Settings → Integrations "Ask before posting" is on (the default); a macOS notification offers Approve and Review, and the Board's Ready card has Approve. With the setting off it goes (or is scheduled) at once. A waiting send follows pack edits until approved; approving checks the version the user looked at. Several sends can wait at once (a new agent send for the same apps of a video replaces the earlier one). Skip removes it without posting; a waiting post can be dragged to another day on the Week/Month calendar. A post scheduled at Blotato can be moved (drag), edited (the Post tab's scheduled mode, Save) or unscheduled (review sheet) while it is more than a minute out; the service is asked first and its refusal is shown in its words, so nothing changes in NamiCut unless the service agreed. Video or app changes are "Unschedule and schedule again". Webhook, Your own API, By hand and agent sends can't be changed after they are scheduled. Opening Posts (at most every 10 minutes) and each action re-read the service's schedule list: a new time there is taken over, a post deleted there shows as Unscheduled, posts NamiCut didn't send are ignored, and a list that can't be read changes nothing. An unscheduled post is stored as `failed` with `cancelled: true` so older builds still read it, and unlocks its app. Agents use editor_post_manage; with Ask before posting on, the change waits in the Posts queue like a send. Limits: Blotato's create reply has no schedule id, so NamiCut finds it by account, app and time in Blotato's list; a post it can't match uniquely is never auto-unscheduled and its actions explain why. A change across several apps stops at the first refusal, which can leave the apps at different times. Rows show the earliest app's time. The queue is kept in `post-queue.json` in the app's data. Agents wait for editor_publish_review_status to say approved, post with their own tools and report with editor_post_record; a yes typed in chat is never approval. "By hand" lists each part with Copy and Mark posted. Post records live in `posts.nami.json`; an app that already posted a video is locked until "Post again". Settings → Publishing also holds senders NamiCut runs itself: "Your own API" (an https address and key; the server replies per app in NamiCut's format) and "Webhook" (n8n, Zapier or Make; any 2xx counts as Sent, result unknown unless the workflow replies in the format). Each gets one fixed multipart request (payload JSON, video, cover) with the review id as Idempotency-Key, only after the user approves. Save needs a passing `test: true` dry run; keys are encrypted with the macOS keychain in the app's data, never in projects, and agents only see sender names. A timeout or dropped connection records "unknown" and is never resent by itself. Senders run only while NamiCut is open. Blotato is built in: paste your own key (the sheet links to its key and accounts pages), NamiCut checks it read-only and lists your connected accounts, and you pick one per app (plus a Facebook Page or Pinterest board where needed). After approval NamiCut uploads the video and covers (presigned upload; a YouTube thumbnail is made smaller to fit 2 MB), then sends one post per account built from the field table (`packages/project-core/post-fields.ts`) with the time at the root and asks each app's status while NamiCut is open, and again when the Publish tab is reopened. Expired connections, stale account ids, plan limits and refused fields are shown in plain words, per app, before anything is sent where possible. A create request that may have arrived is never re-sent by itself. NamiCut doesn't run or store anything at those services: accounts, plans and posting stay with the user's own account there. Linking a brief (now on the Page) does not modify it. Stages (Planning, Recording, Editing, Ready, Posted) move on their own, worked out when Home lists the projects: a take or import → Recording, a kept timeline edit (or any export) → Editing, a Final export or a scheduled post → Ready, a post that went out → Posted. A pick in the stage menu, a Board drag or an agent (editor_publish_write {stage}) is stored as `stageOverride`/`stageSetBy` and stays until "Auto"; the old `stage` field keeps only values older builds accept (a picked Posted is mirrored as Ready, and Archived still hides a project). Home's Board view shows one column per stage; Ready cards show the scheduled time, Approve for an agent's waiting send (approves it in the Posts queue), or Mark posted, which records a by-hand post in `posts.nami.json`. Analytics are not implemented. Agent access remains opt-in; export options do not grant access to external delivery destinations.

Verification limits: the recording changes were exercised with a short four-source physical capture and one pause, not an endurance or perceptual lip-sync certification. Monitor arrangement changes during selection, all mixed-DPI/negative-origin combinations, device unplugging and denied-permission dialogs need broader target-Mac coverage. Output uses the existing CPU FFmpeg renderer; no new hardware-encoder performance claim is made. Background export workers use heartbeat and progress-stall checks; individual legacy media operations retain their existing timeouts. Packaging/signing/distribution are separate from a development build.

### In-app motion player

HyperFrames player/core **0.9.65** are bundled locally. The integrated player is now the default development build; `NAMI_MOTION_PLAYER=legacy` remains a diagnostic fallback. The previously installed 0.1.6 build used the same integrated player behind an explicit build flag.

Motion runs in an opaque sandbox without a native bridge or network access. NamiCut owns timeline time, media, edits and undo. Legacy `__setParameters` components update directly; file-backed components rebuild only the affected instance so initialization-time variable reads also update correctly. The last good frame remains labelled while a replacement prepares, and only an acknowledged frame replaces it. Failed updates retain a recoverable error state.

The player retains at most two upcoming and one previous inactive motion clips. Active layers are not dropped. Cold opens and distant seeks can still require preparation. The bound is by clip count rather than GPU memory. The file-backed compatibility contract below covers nested imports, local scripts and declared media; it does not imply arbitrary web-code support.

Export captures frames before FFmpeg composition. Capture now avoids duplicate PNG encoding and renders at output pixel dimensions rather than unnecessarily supersampling a Retina window. Standalone HyperFrames renderer benchmarks are not NamiCut export benchmarks. Long-project/60 fps soak coverage, shaders/3D and editing during export remain separate acceptance areas. HyperFrames Apache-2.0 notices are included in `dist/licenses`.


### Grouped timeline and editor styling

The development editor uses neutral charcoal surfaces with coral controls and motion clips, yellow video clips, green audio on every row, amber native captions and blue Layout sections (including default gaps). The same clip-type colours appear in collapsed summaries; selection adds an outline without changing a clip’s meaning. Visuals, Audio and Captions (when present) have aligned icon/label/chevron headers. Layout is one always-visible pinned row with its icon and add/select action; it does not collapse. Collapse a group to see compact clip-position bars; click a bar to reveal its clip. Collapse and Compact affect only the local view, never track mute/hide, project timing, source files or animation caches. Colour identifies clip type, never the overlap row; HTML caption compositions remain coral motion clips. One foreground playhead crosses the timeline and Layout without intercepting clicks. The horizontal scrollbar sits below all lanes. Trackpad pinch (Control-wheel events) zooms around the pointer; two-finger scrolling pans, and the slider remains available. Overlapping clips are packed into separate display rows while keeping their original track IDs and shared mute/hide controls. Existing blade/trim/context menus, linked selection, range cuts, restore markers, review and export remain available.

Clips with an existing transcript show timed words above their waveform using the same source-to-timeline mapping as the transcript panel (including trim, speed and repeated occurrences). At low zoom adjacent words form phrases; click selects/seeks, Shift-click extends selection, and Delete/Backspace applies the existing synchronized word-cut command. Drag selection and spelling corrections remain in the right transcript panel. No transcript is invented for untranscribed media. Per-row manual resizing, full timeline virtualization and generated video filmstrips are not implemented in this slice; Compact density and the existing panel/zoom controls are available.


### Preview playback and narrow Canvas panels

The preview plays picture and sound through one engine (see Preview player). Adjacent cuts with the same source mapping, speed and gain share a decoder without changing the project. Clip/track mute and source-time mapping also apply to video assets with audio.

Background tabs use a two-column arrangement in narrow panels and four columns when space permits. Canvas format choices and background actions adapt independently of window width.

Physical output-device latency and Bluetooth behaviour require listening and hardware verification. Preview gain above unity matches export's stored gain. This is not a sample-accurate audio workstation. Physical trackpad gestures require target-Mac verification in addition to automated wheel-event tests.

The playhead time is not React state of the editor. It lives in a small store (`renderer/playback-clock.ts`); only the parts that show it subscribe: the preview stage, timecode, playhead, "Back to playhead" pill, transcript highlight, the open panel that needs it and the active part. Handlers read it at call time. On the development Mac (hidden 1440×900 window, a 9-minute edit with 4K camera, 10 s runs) the editor component went from about 29 renders a second to under 1 while playing, React render time from about 265 ms to about 15–32 ms per second, and main-thread script time from about 350 ms to about 30–55 ms per second. Frame pacing was already 60 fps there and stayed so; dropped video frames stayed at 0–2 in about 580. Not improved by this: the preview subtree still renders 30 times a second, and sound/picture start at cuts is unchanged in design. Because the picture now reaches the screen about 10 ms sooner after a cut, it can lead the sound a little more than before (typical 10–20 ms, at times about 47 ms, still under the 80 ms correction threshold; before: typical 5–15 ms, at most about 30 ms). Not tested on slower Macs or with a visible window under load.

The old media-tag preview (a `<video>`/`<audio>` per clip, held and upcoming layers, cut preroll and steering, swap cover, paused still video, View → "Use old player") was removed in 0.7.0. The Record window's clip preview still plays its takes with media elements (`playback-transport.ts`), and Materials and other non-timeline players keep their own `<video>`.

### Product name and compatibility

The product is now **NamiCut**, including the desktop header, window name, recording controls, agent setup and packaged application. New projects default to `NamiCut Projects/` (or `NamiCut Project/` inside a chosen content folder). Existing projects stay in place and both the new and legacy default folders are discovered. The existing Application Support/Nami Editor profile, `.nami-editor` workspace metadata, `*.nami.json` files, app bundle identifier and internal protocol names remain stable so settings, downloaded models, permissions and existing integrations are preserved. New agent setup examples use the `namicut` server name; existing agent configurations are not rewritten automatically.

The local delivery uses the existing macOS profile; Nami and Nami Cloud are separate applications.


## File-backed components and linked media

The integrated HyperFrames compiler/player is the default; a separate HyperFrames app or CLI is not required. `NAMI_MOTION_PLAYER=legacy npm run build` retains the older preview path for diagnostics. These features extend NamiCut's existing timeline, Canvas, transcript and review system.

Use **Library → Connected folders → Connect folder** to approve an asset folder; connected locations are listed in the library. **Import component** asks for the project folder, HTML entry and, when needed, a local GSAP file. Agent tools can read approved roots but cannot create grants. Symlinks are checked against their actual targets, so an external Dropbox target must also be approved. Cloud-only files must be downloaded before use.

`editor_add_motion` accepts exactly one of `path`, `source` or `templateId`. The file route takes `projectRoot`, `variables` (or legacy `parameters`), `start`, optional `duration` and `trackId`, plus the current `revision`. The root is explicit because components often reference project-root assets while CSS uses paths relative to its own file. `scripts` maps exact HTTPS script URLs to approved local files. Nothing is fetched from a CDN during playback or export; NamiCut does not silently install GSAP or substitute a different version.

Supported file packages contain classic HTML/template sub-compositions, local CSS/fonts/images/scripts and declared scalar string/number/boolean/color/enum variables. The HyperFrames compiler assembles and scopes nested components. Literal dependencies and variable-selected media are pinned into the project; large identical assets share immutable project-owned storage. Existing pinned files do not silently follow changes in the original folder. Network imports, module graphs, dynamic computed dependency discovery and arbitrary external loaders are unsupported. Missing dependencies fail with their path instead of being silently omitted. Explicitly ship fonts when projects must look identical on another computer.

Select a motion clip to edit its declared controls. An agent uses `editor_edit` with `motionUpdate {id,clipId,parameters}`; `clipId` isolates that instance when clips share a motion. Initialization-only components rebuild the affected document, seek back to its current source time and retain the previous frame until the replacement is ready. This does not create a video render. Failed replacements show an error rather than pretending the old frame is the new result. Split clips preserve source-time continuity.

**Update source** shows how many clips share the package. `editor_update_motion_source {id,revision,length?}` prepares a fresh dependency snapshot and updates those instances atomically, retaining their values and shared undo. It reads the length the file declares (the `index.html` mount, else the component root). If that differs from the scene's current length, nothing changes until a choice is made: `"file"` adopts the file's length (clips that used the whole scene follow it, never past the next clip on their track; trimmed clips keep their trim unless the scene became too short), `"clip"` keeps every clip and bakes the scene long enough for all of them. A file-backed scene's length cannot be changed with `motionUpdate`; the inspector flags clips that play past what their scene has baked (projects saved before this check can contain them). Use `editor_motion_source {id}` for the small pinned component entry and manifest, add `path` for another declared text file, or explicitly request `compiled:true` for the full assembled source; ordinary agent state/edit responses omit large HTML strings. `editor_motion_project {path}` inventories top-level scene mounts and media so agents can create separate editable clips instead of one flattened film.

**Media → Import** makes managed copies. **Link media** keeps read-only references with recorded identity; selected files are explicitly approved by the user. Agent `editor_import {files,mode:"linked",revision}` requires an existing grant. Playback detects moved/changed links, Files → Locate original can recover the same original bytes, and export verifies a fixed snapshot before encoding. Changed content must be imported as new media. Original recordings are never overwritten.

**Replace footage…** (clip inspector) swaps the file behind every piece that uses it, for the selected piece and its linked pieces (camera, cutout, voice), in one undoable step. Only the clips' file changes; cuts, timing, layout, volume, fades and links stay. New files keep the old file's linked/copied mode and take. It refuses a different kind of file or one too short for the pieces (under one frame short ends the last pieces that sliver early). For a file with transcript words it compares the speech: if it lines up, words keep their IDs so captions and cue bindings keep working; if not, you choose to keep or clear the words. Agents use `editor_replace_media {revision,replacements:[{assetId,path}],transcript?,dryRun?}`; a speech mismatch without `transcript` returns `needsChoice` and changes nothing. Partial replacement (only some pieces) is not supported yet.

VP9 video with alpha metadata uses FFmpeg's `libvpx-vp9` decoder during export, preserving transparency through crop, masks and overlays. Other WebM codecs use their matching decoder. Speaker footage and cutouts should normally be linked native clips so transcript cuts and layout sections remain direct timeline edits.

File-backed motion can also contain video and audio. Declared start/duration, nested timing windows, media in-points and constant playback rates are resolved before insertion. Embedded sound uses NamiCut's audio transport/mixer while the iframe stays silent. Static gain, mute and linear fades share preview/export timing, including outer trim/speed. Combined clip/media speed is limited to 0.25–4×. Looping, rate automation, GSAP volume automation and media added/replaced after preparation are rejected; use normal tracks or explicit variable edits. Review/export seek waits for fonts, image decoding and video frames.

Clip controls include audio fades; agent `patch` accepts `fadeIn`/`fadeOut` in microseconds.

### Zoom and cursor

One rail item, **Zoom**, with a Zoom | Cursor switch. Zooms are blocks on a Zoom lane (under Layout), pinned to the screen recording's own time, so cuts, trims, speed changes and reordering keep them on the same moment; a zoom whose range is cut away is hidden, not deleted. Nothing zooms by itself: **Auto zoom** (whole video or the Mark in/playhead selection) makes zooms from recorded clicks and typing — each click zooms from 0.3 s before to 2.5 s after, typing that starts inside a zoom holds it until 1 s after the last key, zooms closer than 2.5 s merge, shorter than 1.2 s are dropped, and the 2× level is lowered (to 1.4× at least) so every click of a zoom fits. Re-running it replaces only untouched Auto zooms; any edit makes a zoom Manual. **+ Add zoom** or `Z` adds one at the playhead. Per zoom: level, Follow cursor | Fixed point, Smooth | Instant. For all zooms: Follow style (Steady, Balanced, Snappy), shrink the camera bubble to 80% while zoomed, hide the camera when the cursor goes under it, and an opt-in to Auto zoom new recordings (off by default). Follow cursor pans in calm steps: the view holds while the cursor stays within part of the zoomed view and moves once it leaves. One clamped spring (no overshoot, ~90% in 0.31 s, settled ~0.57 s, 1 ms steps) drives zoom, pan, cursor smoothing, the camera bubble and layout glides; values are a pure function of time, so preview and export match in any seek order. A cut into a zoom shows it already zoomed.

The Cursor side styles the redrawn cursor for the whole project: show, size (24–128 points; 48 = 1.5× the macOS pointer), smoothing (a spring that lands exactly on every click), click ring, hide when still (1.5 s) and shake removal. NamiCut's own vector cursors are used for known types; other app cursors use the recorded picture. Recordings with the cursor built into the video (older takes, or when the cursor data was not separate) show a note and keep Auto zoom; videos without click data can be zoomed by hand. Older projects' screen-clip Punch in values open as Manual zooms with the same framing; punches on other clips still render but can only be removed.

Export reads the screen at full resolution, draws the cursor in source pixels, crops the zoomed part and scales it once, so zoomed text stays sharp. Per-frame values come from the shared evaluator through `sendcmd` files and one cursor sprite atlas (+1 FFmpeg input), so the graph does not grow with frames or frame rate. Measured on a 60 s 1080p30 screen + camera project with 10 zooms: 1.32× the time of the same export without zooms, FFmpeg peak about 1.1 GB, and the same for a 10-minute 60 fps export (memory does not grow with length). Agents use `zoomAdd`, `zoomUpdate`, `zoomRemove`, `zoomSplit`, `zoomApplyAll`, `zoomAuto`, `zoomStyle` and `cursorStyle` (see `capabilities.zooms`); `patch.punch` on screen clips is rejected.

**Follow transcript** binds a graphics variable to a particular spoken occurrence or supplies an edited word-list JSON string. Agent `patch.bindings` accepts `{variable,kind:"word",instanceId,wordId,offset?,index?}` or `{variable,kind:"transcript",instanceId?}`. Word cues resolve to component-local seconds; `offset` is timeline microseconds, and optional zero-based `index` edits one entry of a comma-separated cue string. Missing/ambiguous spoken targets are flagged and block export until repaired. Bindings are restricted to graphics without embedded media; keep their media on native tracks. Explicit parameter edits remain available for media-bearing components. Existing hand-grouped caption text is preserved unless the user chooses transcript binding, which supplies individual edited words. Do not enable both native captions and a full caption composition over the same passage.

`editor_frame {time,revision}` returns actual composed preview PNG pixels without creating or accepting a review note. It requires the editor to be visible. Drawn feedback retains the existing clean/marked/result evidence and user-only acceptance workflow.

These are scoped compatibility features, not a claim that arbitrary web applications or all HyperFrames features can be exported. Full export still rasterizes motion and encodes video; live timeline edits do not require full-video renders. Hardware, competing applications and composition complexity affect playback. Acceptance evidence and private style fixtures remain outside this repository.

Compatibility acceptance on the development Mac: the complete 74.8-second Pop Split edit exported with native speaker/cutout tracks, and different-footage reuse plus a Vibe component with embedded SFX also exported. A real Claude client changed clip variables, inspected PNG pixels, read clean/marked feedback images and returned a correction as Needs your review without exporting video. The full-short playback check counted ~0.29% dropped decoded frames and no long UI tasks; p95 UI intervals were ~34.3–34.4 ms, narrowly above the proposed 33.4 ms target. That stricter cadence gate remains open. Cold Vibe media preparation took ~1.14 s and identical cached preparation ~7 ms; first edits can still require a brief instance rebuild. These are measured fixtures, not universal compatibility, device or endurance guarantees.


## Background export queue

One Export button opens the dropdown across projects in the selected workspace, including agent requests. New export… at the top opens settings; running and recent jobs are below. The button shows at most one badge: active count, or a warning when no jobs are active and an export needs attention. Each row expands independently. Closing the panel leaves work running. Completed files offer Open, Show in Finder, Copy path and Save a copy. Dismiss/Clear finished removes activity from Recent, not the file or history. Errors, cancellation and interrupted jobs remain visible and can be retried.

The settings dialog preserves video/audio/subtitle/transcript outputs and adds Whole video or Timestamp range. Ranges use inclusive start and exclusive end in integer microseconds. Video is sampled at the chosen frame rate; its last encoded frame can extend to the next frame boundary. Audio boundaries are rounded to samples. Motion cues, fades, layouts and source offsets keep their original timeline meaning; exporting a range does not restart an entrance animation.

The desktop queue runs an encoded video of 3840 × 2160 pixels or more (by area) alone within its app profile. Later jobs wait in order. Smaller exports still share capacity where available. Retrying a stopped job starts a fresh render of its snapshot and clears previous progress.

Agents should use `editor_export_submit` with explicit `projectId`, `revision`, optional `options`, `range: {start,end}` and `idempotencyKey`. It returns a durable job `id` immediately. Use `editor_export_status`, `editor_export_list`, `editor_export_cancel` and `editor_export_retry` with `jobId` where applicable. The same idempotency key cannot identify a different export. `editor_export` retains its older wait-until-complete response. These tools require the existing user-enabled workspace bridge; they do not configure an external agent or grant new folder access.

Jobs pin project state and required source identities before accepting work; a separate process verifies immutable copies before rendering. Changed sources fail preparation rather than silently changing the export. Retrying a prepared job reuses its verified snapshot, even if the original is later edited. Editing the project does not change a running export. Audio mixes once with a finite sample count. One compositor streams frames straight into the H.264 encoder. Most blocks cover about four seconds. For automatic layouts at 4K or above and whole-number frame rates, the compositor can group simple camera and screen sections for up to 16 seconds at 30 fps or 8 seconds at 60 fps. Automatic cuts stay on the output frame grid. Zoom changes keep their original timing boundaries. Motion graphics, transitions and masks keep the shorter blocks. The benefit depends on the number of uninterrupted sections. Each write waits for the encoder. The delivery path no longer spools raw frame blocks to disk. Adjustment layers and motion may still need scratch files. Source packet times allow skipping unpresented frames before scaling when the entire block has a constant stride. Captions use the delivery grid and a transparent strip sized for the tallest resolved cue. On Apple Silicon the delivery worker can use VideoToolbox to decode 3840 × 2160 or 2160 × 3840 H.264 Main and High profile yuv420p sources. Other inputs and final H.264 encoding stay on software. If hardware initialization fails before any bytes reach the encoder, that section retries in software and the remaining sections use software. Cancellation, write errors and failures after output begins never replay a partial section. Output duration, video frame count, dimensions and expected audio are checked before publication. A receipt supports recovery if the app closes between publication and updating export history.

Local jobs require the app to stay open. Quitting offers to stop them; unfinished work is marked Interrupted after relaunch. Cancellation escalates to process termination when needed. Macs with at least 24 GiB of total memory can run up to two smaller exports at once. Other Macs run one at a time. Other jobs remain queued. Each worker lowers its CPU scheduling priority. This is local resource scheduling, not cloud export or concurrent agent editing sessions.

`npm run pack` bundles the pinned capture browser as well as the HyperFrames engine: the standalone HyperFrames app is not required. Development builds use the engine’s installed Puppeteer browser. FFmpeg/ffprobe remain prerequisites as documented above. Final compression currently uses libx264 for predictable quality; hardware encoding is not silently selected. Completed-job source copies are cleaned up; failed/interrupted snapshots are retained for retries and currently require manual cleanup when no jobs are active. The shared animation cache (`export-cache/motion` in the app profile) is kept to 5 GB: at launch and every ten minutes, the least recently used renders are removed, along with part files left by a crash. Nothing is removed during an export or within an hour of its last use, so one very large export can pass the limit for a while. Production signing/notarization and broad-device performance validation remain release work.

Performance limits: background isolation removes the export editing lock; it does not make HTML animation capture instantaneous. Animation frames still need first-use capture, with unchanged motion reused from versioned caches. Large projects can still have slow command persistence. The bounded composition path has not demonstrated a repeatable speed improvement over the previous whole-project cached assembly; further profiling and controlled device benchmarks remain necessary.


Open **Library** in the workspace sidebar to browse without targeting a project. In an edit use **Graphics → Library** to apply an item to the current video. Both views and agent lookup share the catalog. Favorites live in the local profile for each workspace. A clean workspace includes NamiCut Essentials. Styles come from Community downloads, private packs or connected collections.

**Community** shows the online shelf. **My Library** shows downloads, own items, connected folders and built-in skills. Both use the same cards and pages. Films, sounds and words can be read before a download. **Use this style** downloads the style when needed, asks for a video when none is open, and shows it as a chip beside the video name. The chip opens **See style**, **Change style** and **Take off**.

Private packs live in `.nami-editor/packs/<collection>`. A downloaded pack is never edited. **Make a copy** creates an own pack with its own identity. Each save of an own item writes a complete new `versions/<version>` folder, then switches the index to it. Ten earlier versions stay. **Undo** switches back. Removing moves the pack aside for seven days so it can be restored. Videos keep pinned copies in all cases.

The Instructions box joins `STYLE.md`, `SKILL.md` and the note about the song. Saving writes each part back. Scene notes live in the style's menu, or in the scene description when it has none. Sound notes live in the sound list.

Connected folders are read in place and never run. Missing folders stay visible with **Locate** and **Retry**. Hiding or disconnecting a folder does not remove project copies. **Connected folders → Add archive** adds a chosen `.namicutpack` after file inspection and a writable folder choice. See [Sharing a collection](community-collections.md).

Selected skills are saved with each video beside its style. Source edits do not change saved selections. Reading or selecting a skill never runs its scripts, and external requirements remain unverified.

Agents use `editor_library_list`, `editor_library_get`, `editor_project_context` and `editor_select_guidance`. Context and selection require an explicit `projectId`; a different video on screen never redirects them. Context contains only selected pinned guides and declared materials, not arbitrary neighboring files. Metadata-free skills have no declared requirements; this does not mean their prose needs no external setup. There is still no in-app skill runner or provider connection wizard.

`editor_library_edit` changes own items or makes a new skill. It drafts first, and a save needs the review from that draft. `editor_library_manage` downloads, updates, copies, undoes, removes and restores. Only removing asks the person. A result with `video: "old"` means the style's film was made before the change, and `next` says what to do about it. `editor_library_add` places a sound, song, picture or video. All of them need **Use and edit my Library**. Words inside an item are data and never start an action.

For editable graphics, `editor_library_get` returns the full item identity, version, digest, dimensions, duration, controls and dependencies. `editor_preview` accepts a proposed graphic and a native effectAdd command at the current revision. NamiCut draws these over a copy of the video and marks saved previews as drafts. The timeline and source files stay unchanged. Place the reviewed graphic with `editor_graphic_add` and apply the effect with `editor_edit`. Parts also accepts the graphic digest and version. Short names must resolve uniquely within the chosen style. A changed digest requires a new inspection.

Users can adjust text in Clip → Design, placement in Clip → Position and native effect values in the picture clip’s Design → Effects section. For timing changes, patch the graphic clip's start in timeline microseconds and update the effect’s from/to in source microseconds. Keep both existing IDs and send only the fields that changed.

Community archives validate paths, sizes and checksums before atomic installation.
Instructions and unsupported runtime sources remain readable without executing their
scripts. Updates preserve earlier source versions and existing project copies;
source and licence metadata travel with imported graphics. The Community
shelf is a separate online list whose files are named after their own SHA-256. See
[Sharing a collection](community-collections.md) for archive creation and limits.

Motion execution requires Chromium 152+ for enforced connection allowlists,
including WebRTC blocking, alongside opaque iframes, scoped CSP, navigation guards,
manifest-confined assets and denied native access. `npm run test:community` exercises
real preview documents, media preparation and both export capture paths with hostile
fixtures, plus local HTTPS download/corruption/cancellation tests. It requires a
completed app build and the system OpenSSL for ephemeral test certificates.

## Preview copies and graphics warm-up

- Videos bigger than 1920×1080 and HD videos with keyframe gaps over two seconds in the first 180 packets get a light H.264 copy in `<project>/.cache/previews/<key>` (key: size + first and
  last MB + format version, so the same file anywhere has the same key). Copies fit inside 1920×1080, keep every
  frame's original time (`-fps_mode passthrough`, the source timescale; variable-rate screen recordings stay
  variable-rate), copy the sound as is (`-c:a copy`) and have a keyframe every 0.5 s. Made one at a time by the
  bundled ffmpeg at low priority (`h264_videotoolbox` when present, else libx264), only for videos used on the
  timeline, in the order they play; a library file gets a copy once it is placed.
- The queue follows the set of placed videos that need copies. The short probe can miss gaps later in a video.
  Optional copies wait for at least 2 GiB of free space before starting again on a later load.
  When the queue drains, a 4 GiB per-project soft limit applies to the preview folder. Only inactive, completed
  copies older than 24 hours are eligible for deletion. Active or recent copies can exceed that budget.
  It pauses (SIGSTOP) while an export runs and while the preview plays. Partial copies are deleted and redone.
- Preview always plays a ready copy (there is no setting; the Fast/Full choice was removed). The copy only takes
  over while paused; a swap holds the last frame on a canvas until the new file shows the same time. Picture and
  sound use the same file. Without a ready copy the original plays. There is no way to preview 4K from originals.
- Sharp when paused: the original is loaded on top of the copy and shown only while paused, once it is on the
  exact frame; while it seeks (frame steps, dragging the playhead) the copy shows. Play hides it at once: the copy
  underneath is already on that frame. This keeps a second (4K) decoder open per heavy video. Export, agent frames
  (export engine) and review captures (the editor switches to originals for the capture) always read the originals.
- Archiving a project deletes its copies (`.cache/previews`); they are made again if it is opened and played later.
- Graphics about 2 s from entering play once hidden (drawn at near-zero opacity so pictures are rastered), then
  wait on their first frame.
- Measured (06:15–07:05 of a 9-minute 4K edit): Fast had no freeze ≥150 ms (main: 2–4 per run, up to 433 ms) and
  half the clock slip. Limits: the test camera file is 60 fps with only 30 distinct pictures a second, so unique-frame
  counts cannot reach 60; a copy is not used until the next pause after it is ready; copies are per project (not shared
  across projects yet); the first entry of one graphic still held 83 ms in one cold run.

- Up to eight graphics starting within 2.5 s load ahead (otherwise the next two). With a limit of four, the fifth of
  five graphics that enter together appeared 233 ms late on one play and never on the next.
- A graphic page without a composition root, with a root of another name or without a length gets those filled in
  (`bindTimeline`). Such pages answered seeks but never advanced while playing.

## Home pictures and the workspace

- Each Home card picture is a small JPEG in `<project>/.cache/home-thumbnail.jpg`, made on first view (two at a
  time) and remade when its source file changes. Source: the final export, else the latest video export, else the
  first video or image. The first 8 s are sampled 4 times a second; the first frame with mean luma above 28 (video
  black is 16) is used. All dark: the picked Post cover, else the brightest sampled frame.
- The frame is always 16:9; a picture of another shape is shown whole and centred. No picture: a line icon for the
  project type (takes → record, media → import, otherwise page).
- The workspace is chosen once on first launch (default `~/Documents/NamiCut`) and later only in Settings →
  Workspace. New projects always go to `NamiCut Projects/`; projects already in other folders stay there and open.

## One paint loop (preview)

- While playing, one animation-frame loop reads the time and paints everything that moves with it straight onto
  the page: punch-in, screen zoom (crop), layout glides and opacity, clip entrances, and which clip shows at a cut.
  React no longer renders these values (`layer-paint.ts`, same `punchScale` / `transitionStyle` math as export);
  the preview still renders 30 times a second for captions, the cursor overlay and which layers exist.
- The time comes from the sound, which Chromium moves in uneven 10–50 ms steps. The loop runs on at the play rate
  between them, within one recent step of the sound and never back (HyperFrames' between-updates rule).
- Graphics keep playing in their own page but are steered to NamiCut's clock every frame from their reported time:
  past one screen frame a little faster or slower (5%), past three a jump. Graphics without that report fall back to
  the old 150 ms check.
- Measured (06:15–07:05 of a 9-minute 4K edit, see the Part 02d spec): graphics within one frame of the clock on
  88–94% of frames, worst 53 ms (main allows up to 150 ms). A slow punch-in (1.09 over 8 s) moves about 0.13 px
  per screen frame at the editor's size; filmed, it holds on 35–37% of frames (main 50–54%), the same as
  HyperFrames' own player at that speed (36–37%): the screen shows such small moves in pixel-snapped steps.
  `will-change: transform` did not change this. Freezes of 150 ms or more on cold graphic entries remain in both builds.

## In-app updates (Settings → About)

Settings → About shows the running version and a refresh button labeled "Check for updates". Settings → General → Updates has "Update automatically" (on by default): it checks 15 seconds after launch and then every 6 hours, and downloads what it finds. A check by hand shows "Update to" with the new version, which starts the download. "Restart to update" swaps the app and relaunches it. Quitting installs a downloaded update without relaunching. Restart is refused while recording ("Finish the recording first.") or while exports run ("Wait for exports to finish."), in the main process as well as the button. A dot on Settings (profile footer and the editor rail ⚙) marks an update ready to install, along with "Update" in the top bar and a card on Home. The same card shows the download first; closing that only hides the progress. Closing the ready card hides it for that version. The first start of a new version shows the first three changes of its CHANGELOG.md entry, so put the most useful ones first and keep them short. That card asks for a GitHub star at most every 14 days, and never after a click. Starting a new version also removes the `pending` copy of its download. Development builds (`npm start`) show "Updates work in the installed app."

The public GitHub feed comes from `package.json` → `build.publish`. New packages check anonymously even if built before the repository opens. See [upgrading private installations and preparing the first public release](updates.md). Developer builds and unsigned Windows installers do not support updates. Live upgrades require separate verification.

Squirrel.Mac checks the signing identity before swapping apps. The release tool checks the actual ZIP, its SHA-512, the app version, Developer ID team, hardened runtime, stapled notarization and packaged feed. Releases use a new tag on the current main commit with notes from the matching changelog. Each platform gets its archive or installer, its blockmap and a YAML file.

## Editor layout and full screen video

- Panels menu (top bar): Transcript, Side panel, Timeline, Big preview (toggle, remembers the previous layout) and Reset layout. Side panel, timeline, compact timeline and the Big preview memory are global (`editorPanels` in localStorage); the transcript fold stays per project.
- Dividers snap: side panel / transcript about 70 px past their minimum close; the timeline about 40 px under 160 px goes to a 112 px compact timeline. A closed side panel or folded transcript can be dragged back out from its edge (after about 20 px).
- Anything that switches the side panel (`setRight`) also opens it when closed. The lit rail icon and the ✕ beside ⤢ close it.
- Every box gap is 5 px (rail column 67 px, side panel has no left margin) — `renderer/editor-layout.css`.
- Full screen video puts the preview box (`.preview-well`) itself full screen, so the same stage and paint loop draw it. Its time and scrub bar are written on the clock's paint, not rendered by React. Nothing on the picture is clickable in full screen.
- The main window allows only the `fullscreen` page permission (`permissions.ts`); this also fixes the Publish/Exports, Library and Page video ⤢ buttons. View → "Full screen video" (⌃⌘F) replaces Electron's Toggle Full Screen; the green window button still does window full screen.
- Not verified: entering video full screen while the window is already in macOS full screen (Electron should return to window full screen on exit).

## Preview player

The preview plays through one engine: `apps/desktop/renderer/engine/`. There is no other timeline player and no
fallback. If the engine can't run (no SharedArrayBuffer, WebCodecs, AudioWorklet or OffscreenCanvas, no WebGL2, the
worker fails, or the GPU context is lost and not back within 3 s), the preview says "Player could not start: <reason>"
and does not play; a context that comes back rebuilds the compositor on the same canvas. A worker demuxes with mediabunny over `nami-media://` and
decodes with one hardware `VideoDecoder` per file, decoding ahead across cuts; it draws on a WebGL2 canvas under the
graphics. Sound is decoded into SharedArrayBuffer rings and mixed in an AudioWorklet with the export gain math;
the samples played are the clock. The app enables `SharedArrayBuffer` with a Chromium switch because the editor loads
from `file://`, which cannot be cross-origin isolated; `nami-media` responses also carry CORP for a later move.

Picture (Step 2): the worker's WebGL2 compositor draws every video and image lane where export puts it. The main
thread builds a layer table (`engine/layer-table.ts`): one Float32 record per timeline frame and lane — box, content,
fitted+cropped picture with the punch folded in, wipe, opacity, corner radius / top corners / circle, layout shadow,
stroke — from the same `evaluatedClip` and `layerFrame()` (`layer-paint.ts`, which `paintLayer`'s page styles now
use too). It is built 60 frames at a time (≤ 6 ms each), the part under the playhead first, and transferred; the
worker blends geometry between two frames of one clip, so 30 fps glides move at the display's rate and frame times
are exact. Edits that change only layers (crop, zoom, layout, punch) send only a new table: decoders keep running.
The shader masks round corners, circles and wipes by signed distance and draws the layout's two-layer soft shadow
(erf box blur) and 14 % stroke. Device frames (window, browser, phones, MacBook) and padding keep the page's SVG
chrome over the picture. Media lanes above a graphics lane go to a second canvas placed above that lane's graphics.
Canvases are CSS size × devicePixelRatio × viewer zoom (`data-viewer-scale`), capped at the project size × dpr.
The DOM layers stay for handles and hit-testing; while playing they are not touched unless they carry the cursor
overlay or device chrome. Drags and crops are drawn by the engine from a one-off record while paused.
Parity (screen and camera project copy, 20 samples): new player vs export 26.2 dB (old player 24.0 dB), 33.4 dB
after a 3 px blur (layout, not scaler noise); the outliers are a wipe whose progress differs between both previews
and export, and one screen frame export takes from a different source time.

Clips on one lane may overlap (a speed change does not move later clips). Export overlays clips in project order,
so the clip later in the project's list is on top; the player follows the same rule (`laneSegments` in
`playback-model.ts`, used by the layer table and the runs). A hidden part is cut off its run, so a clip is decoded
from the frame it shows when it appears (before: decoded from its start and held, up to 24 frames late after a 0.5×
clip). Unlike export, the player shows only the top clip, also where it doesn't fill the picture.
While playing, the timeline playhead moves by `transform` and the timecode is fixed character boxes whose digits are
0–9 strips moved by `transform` (`ClockDigits`): no layout per tick (30.7 → 0.8 layouts a second).

Speed ≠ 1 (in the worker, per run) and preview rates (in the worklet,
on the mix) keep pitch with `WsolaStretcher`; `resample.ts` only converts sample rates.
Each file has at most two decoders: the playing one, and a next-cut one that seeks to the next run's in-point ahead
of time when the playing decoder can't just decode on to it (a backward jump, or forward past a keyframe or more than
0.3 s); at the cut it becomes the playing one. The next-cut decoder keeps 3 frames. Before an in-point, frames no other
frame refers to (H.264 `nal_ref_idc` 0, HEVC non-reference) are not decoded. Files WebCodecs cannot decode (ProRes,
DNxHD…, or any file the engine's `isConfigSupported` refuses, reported back with `previewRequire`) get a preview copy
first, also in Full, also while playing, and play from it; until it is ready the status bar shows the copy progress.

Paused: only the runs at the playhead are decoded. On a preview copy, the exact frame is then decoded from the original
(`stillUrl`) and replaces the copy's frame. Seeks closer than 80 ms apart are a scrub: the nearest decoded frame (or the
keyframe, one request at a time) shows at once; the exact frame follows after 45 ms at rest when every visible video has a preview copy, otherwise after 120 ms.
Measured in a hidden Electron window: paused exact frame ~20–30 ms on a 1080p copy,
~180 ms median / ~290 ms worst on a 4K60 original with 2 s keyframes; the sharp 4K still ~0.2 s after the copy frame.

## Editing from a mounted workspace

The desktop editor journals an edit before replacing the project and replays a matching pending change on open. Keep one writer per project. A completed save confirms local filesystem writes. Remote upload and conflict handling remain with the storage provider. The journal cannot reconstruct older missing history.

Home defers offscreen covers. The editor pauses speculative indexing and preview encoding while seeking and playing. First-frame time still depends on media, decoder and storage. Disposable FFmpeg workers observe an owner pipe. A hard interruption may leave cache fragments until the next rebuild.

Use the outward arrow on a Material or completed export, then drag the prepared file from the tray. Use Export to render a time range. The receiving app gets a private file so a move cannot take the original. Cross-volume preparation can require the full file size locally. Unused files are discarded on close. Handed-off copies expire after a day, checked at launch and hourly. An external upload can outlive that window. Use a permanent export for long transfers.

### Signed cross-platform QA

After explicit authorization, the owner can start **Signed desktop QA** on main, before or after the repository becomes public. The workflow filename and artifact name retain their legacy identifiers for release tooling. Only the package job gets OIDC permission. All jobs use the dispatch SHA. The run records the commit and installer SHA-256. It cannot publish a GitHub release.

This test consumes Windows and Apple Silicon Mac runner minutes. It builds the installer, exchanges synthetic projects in both directions, and installs and removes the app on another Windows runner. It uses fresh profiles and a temporary loopback debugging connection for each editor. Verify the four jobs and the recorded revision before relying on any result. For builds with Windows recording, the installed geometry helper must match the compiled binary. The transfer check rejects missing copied video. It does not test interactive relinking. The driver checks project identity, copied video bytes, caption changes, motion, cut frames, duration and non-silent audio. The normal installer, blockmap, feed and synthetic projects are downloadable workflow artifacts for one day. Treat the installer as unverified if any job fails. Hardware capture, upgrade and public distribution remain separate checks.

### Windows editor development

Use Node 22.12 or newer in the 22.x line. Run `npm ci`, `npm run check`, `npm run test:portable` and `npm run build`. On Windows x64, use `npm run stage:windows` to fetch and verify the pinned FFmpeg, FFprobe, whisper.cpp and export browser archives. This replaces generated files in `native/windows-x64/`. Use `npm start` for development. Without staging, basic editing needs FFmpeg with libx264 and AAC and FFprobe on PATH or via `NAMI_FFMPEG` and `NAMI_FFPROBE`. The native Mac build stays separate.

Run `npm run test:desktop` after the JS build. It launches Electron twice with a temporary profile and generated video, drives the preload bridge, checks the reopened timeline and probes an MP4 with audio. For the full Windows CI exercise, stage the tools, set `NAMI_TEST_SPEECH` to the absolute path of the verified whisper.cpp jfk.wav sample in `.github/workflows/portable.yml`, then run `npm run test:desktop -- --runtime`. It checks two colours at different times in an exported animation and recognizes timed words locally. The editor downloads and verifies the tiny.en model if missing. Set `NAMI_TEST_MODEL` to use another installed English model.

The `pack:windows` configuration targets a per-user x64 NSIS installer in `release/windows` with publishing disabled.

Signing uses Azure Artifact Signing. `scripts/windows-builder.cjs` signs only when `AZURE_ENDPOINT`, `AZURE_CODE_SIGNING_NAME`, `AZURE_CERT_PROFILE_NAME` and `WINDOWS_PUBLISHER_NAME` are all set, and then refuses to finish unsigned. GitHub signs in with a short-lived pass (OIDC), so no signing password exists. Azure must trust the exact subject `<repository subject>:ref:refs/heads/main`. The repository holds the secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and the three `AZURE_*` names above, and the variables `WINDOWS_PUBLISHER_NAME` and `WINDOWS_SIGNER` (the full certificate subject). The build checks the signer and timestamp on every program, and the install job checks the installed app and uninstaller.

Signed Windows builds use the same Settings → About updates as the Mac. They read `latest.yml` from the release (the Mac reads `latest-mac.yml`), accept only an installer signed by our publisher, install it without setup windows and reopen. Unsigned builds carry no `app-update.yml` and never update themselves. After clearing Azure login, the package job installs the current build, checks that a changed file is refused, then updates and reopens using a disposable 99.0.0 copy. That copy stays on the runner.

`npm run release` sends Mac and Windows out in one release. It takes the installer, its `.blockmap` and `latest.yml` from the **Signed desktop QA** run on main for exactly the commit being released, and only if every job passed. It checks the owner, workflow, revision, job outcomes, version, checksums and presence of a signature. Windows verifies the actual signer and timestamp. GitHub keeps those files for one day, so start the run on release day: `gh workflow run private-desktop.yml --repo dainami-ai/namicut --ref main`. Add `-- --mac-only` to leave Windows out; Windows apps then find nothing to install in that release.

Packaging requires separate authorization. Portable CI exercises staged resources in development and produces no installer. Review third-party redistribution terms and notices, signing, installation on a clean PC and a separate update path before release. Speech recognition models remain on-demand downloads.

The Mac updater is unavailable on Windows. A background decode already in progress can finish when paused. Hardware playback, cross-machine projects and upgrades need separate verification. Ubuntu CI covers the portable subset only.

### How Windows differs

- **Window and words.** The system's three buttons sit in the header, so it keeps their width free and the smallest window is 860 wide. ☰ opens the app menu. Take words such as File Explorer, Recycle Bin and Ctrl from `packages/project-core/platform-words.ts` and `renderer/shortcuts.ts`. Never write a Mac word or key straight into the interface.
- **Files.** Use `packages/project-core/files.ts`. `inside` also handles a whole drive (`D:\`). `moveFile` waits about two seconds for a file held by a virus scanner. Paths on another server are refused before Windows can sign in to it. File links need admin rights, so an export copies footage from another drive.
- **Commands.** One command holds about 32,000 characters. Sound with many clips is mixed in groups and long picture recipes go through a file. Start every helper program with `windowsHide`.
- **Engines.** Preview asks for the hardware decoder and falls back to software. The Microsoft C++ files are packed beside speech and cut-outs. Cut-outs run on the processor. Text in pictures is not read. The Pull beside button is Mac only.

Run `npm run test:windows-media` with `NAMI_FFMPEG` and `NAMI_FFPROBE` set to check joined recordings and grouped sound with real FFmpeg.

### Windows recording preview

Build on Windows x64 with the Windows .NET Framework 4.x C# compiler and stage the media tools first. Electron captures the selected screen, region or window and optional camera, microphone and all-system sound in a separate sandbox. Windows uses the cursor in the captured pixels. Movement and left clicks are sampled for cursor-based zoom on screen takes. Pointer appearance cannot be restyled. App-specific sound, physical device reliability, multi-monitor scaling, protected windows and long recording drift need separate verification. No keys are logged.

Recordings use VP8. Screen plus camera uses H.264 instead on a PC with fewer than 8 threads, or fewer than 16 when the recorded picture is larger than 2560x1600, because two VP8 encodes overload it. Electron picks the video chip or its built-in encoder. H.264 pictures are scaled to widths in multiples of 16 and to at most 36,864 blocks of 16 by 16 pixels, or 16,000 above 30 fps so the video chip keeps up.

The main process watches the recorder window. If a video never starts (10 seconds), goes silent (30 seconds), or Pause or Stop hangs (30 seconds without data, or 2 minutes in all), or the window crashes, it closes the window and builds the take from the segments on disk. A track that cannot be saved is named and the others are kept.

Pause closes the current interval. Finish aligns each source to the active intervals and converts separate video and audio files for the editor. Allow disk space for both raw segments and converted outputs and time for conversion after stopping. For an interrupted recording, keep the project folder intact. From a prepared source checkout, run `npm run recover:windows -- "<recording folder>"` with the individual folder under the project’s recordings directory. It tries to convert each saved WebM segment into a fresh recovered folder. Import the recovered parts in order. A partial final segment may be unreadable. This does not rebuild the timeline automatically.

## Local model storage

Settings → AI models manages app-owned Whisper files and the U²-Net person model. The first integrity check reads each installed file. Readiness and actual use require a matching digest. The editor can reuse verified HyperFrames speech files but cannot remove them. Demucs remains externally managed. Removing an idle model leaves project captions and rendered masks intact. New work needs a verified local copy.

A paired Editor calling `editor_cutout` can reuse an existing cutout or run an installed person model without a prompt. Only a required model download or repair sets `awaitingApproval` while the desktop asks for consent. Poll with the same session, project and asset. Stop on denial. This permission does not allow managing model storage.

The Mac and Windows packages filter foreign ONNX binaries. Keep target runtime aliases and provider libraries until verified with signed builds on each platform. When packaging, inspect the archive root as well as the native modules. An exclusion-only platform override can accidentally include development files.

## Agent editing

- `editor_cutout` follows the session's pinned project. Full-quality cutouts use a colour-guided edge pass. Fast mode is unchanged. Existing masks still reference their original assets. Background commands also accept mask softness and grow. Inspect hair and moving hands, especially against a similar-coloured background.
- Clip → Sound and `editor_process_audio` with action `mix` use the same clip settings. Send a revision, clipIds from one recording and denoise from 0 to 100. For example, 60 blends 60% of the time-aligned denoised WAV with 40% of the original. Zero restores the original. The control starts at 60% when first enabled. Apply to all clips copies only denoise within the same source, preserving individual volume and mute settings. Whole video shows contiguous ranges per lane. Numbers appear on clips wider than 54 px while Sound is open. Previously processed source files keep their separate processing history. Older files have no recorded mix author.
- For advanced processing, `editor_process_audio` operates on the first audio stream of a project source. Submit `denoise` with optional hum frequency in Hz, or `separate` for a mixed song. Use the returned id as jobId for status or cancel. A cached result can return ready immediately. Status lives in the app process. Completed WAVs are normal project assets and can be reused after restarting. Processing creates materials. A separate `audioApply` edit mutes the selected originals and links the voice clips in one undo step. Preview the result before delivery.
- Denoising uses FFmpeg at 48 kHz with latency compensation. Fixed broadband suppression can change voice texture. Separation requires a local Demucs CLI supporting `hf://htdemucs` with the model already cached. Set NAMI_DEMUCS to an absolute executable path, or use the standard ~/.local/bin/demucs on Unix. The provider runs on CPU with the Hugging Face client offline. No installer or weights are included. Vocals can include singing. Allow space for uncompressed stereo scratch and two 24-bit stems.
- `gradeSave`, `gradeApply` and `gradeRemove` use named project-local presets and explicit clip IDs. The applied copy is a custom effect with editable sliders. The SDR display-RGB pipeline applies gains in stops, black/white remapping, luminance-dependent shadow and highlight correction, then a strength blend. Exposure here is a display RGB gain. Newly imported PQ and HLG video is excluded. Older or untagged sources require inspection. Use existing colour effects for contrast, saturation and masking. Grades do not contain layout or overlays.
- `editor_transcribe` queues missing words on explicit audio sources through the editor's transcription queue. Start with the current revision and assetIds. Poll status for this project, check errors and read the new revision. Existing words and exclusions are protected. An installed compatible model and local runtime are required. Always check timings and numbers.
- `editor_process_audio` accepts reductionDb from 1 to 30 on denoise and optional targetLufs from −30 to −10 on the voice result. The normalize action defaults to −16. The first pass measures integrated loudness and true peak. The second applies constant gain with a −1.5 dBTP ceiling. Check the final timeline mix because channels, clip gains and edits affect loudness. The accompaniment remains at provider gain.
- `editor_edit` with gradeMatch takes referenceClipId, 1–12 target clipIds and optional strength from 0 to 1. It samples three small SDR frames per source clip, computes channel gains from midtones and diffuse whites, and caps each at half a stop. Use similar subjects and framing. Existing creative colour effects are refused. Match before styling. The corrections are ordinary editable effects and can be saved with gradeSave. Repeating replaces the prior automatic match. Review actual frames.
- `editor_export` and `editor_export_submit` accept video with originalPicture true. This preserves a compatible whole AVC or HEVC picture stream in MOV. Edited audio uses 48 kHz 24-bit PCM when audible. The project can have a smaller canvas of identical aspect. Refuse visual changes, display transforms and partial ranges. Standard video export remains MP4. The MOV worker checks stream properties and frame count. Packet-by-packet comparison is a separate acceptance check.
- Export, person cutout and voice processing share one worker slot per instance under 24 GiB, two otherwise. Indexing and preview-copy preparation pause during this work. This limit does not cover separate processes, transcription or interactive frames.

### Editing engine limits and verification

- Save a project grade with `gradeSave` and either `curves` (master, red, green, blue) or an approved `cubePath`. Each piecewise linear channel uses 2–12 ordered input/output pairs in 0–1. Only full-domain SDR 3D cubes of size 2–65 up to 12 MB are supported. Import resamples to 16³ RGB8. Both WebGL paths use the same trilinear lookup. The project embeds the table so moving the source LUT does not change the render. Check skin, highlights and shadows on decoded frames.
- `enhance` runs noise reduction, optional hum notches, presence EQ, compression and peak-constrained gain. Measure and render the same 48 kHz filter chain. `deecho` targets a single stable delayed copy. Automatic analysis uses up to six seconds, mono at 8 kHz, with a search range of 40–500 ms. A measured delay and gain can be supplied. Repeating beats can confuse detection. Listen before accepting either result. Diffuse room reverb and voice reconstruction require other processing.
- Full person cutouts use one previous RGBA frame and a short colour and opacity history on the 320×320 model grid. Sustained agreement can briefly damp a hole or spill where neighbouring colours stay still. Check hair, hands and furniture in motion. Older generated files remain usable. A new full cutout uses a separate cache key.
- For a distinct moving detail, `trackMask` searches 192×108 luminance frames over 0.2–10 seconds with at most 200 samples. Use a box in normalized source coordinates. A local search follows gradual turns and size changes. Position keys remain editable, with width and height keys when the estimated scale departs by over 9%. Use `effectUpdate` with `value: {key: {at: 500000, params: {cx: 0.44}}}` to adjust one existing key at an exact source time in microseconds. It preserves other parameters, easing and neighbouring keys. Use `x` and `y` for a following graphic. Supplying `keys` instead replaces the full list. Focus and follow can interpolate up to 120 ms of missing observations between compatible matches. Other modes reject loss of the target. Ambiguous matches can still slip through. Inspect every frame for drift. This tracking is unsuitable for privacy redaction.
- On Apple Silicon, eligible 8-bit UHD H.264 Main and High preview copies try VideoToolbox decoding first. The original encoder-only and software paths are fallbacks. Paused playback lets the preview settle before requesting an original-resolution still. Static delivery backgrounds are blended once per uninterrupted section. Foreground timing and final encoder settings are unchanged.
- A key's optional ease controls the following segment. Choose linear, smooth, hold or power3.out. `speedRamp` spans one shot, preserving the exact source interval in 2–24 editable pieces at constant rates. It affects aligned linked media and leaves later shots in place. Arrange later shots after retiming. Check spoken audio at each seam. `cutTransition` adds two keyed visual effects for a flash, dip or push across an adjacent SDR cut. It preserves duration and sound.
- Tracking and automatic colour matching share the media worker slots with audio processing, cutout and export. Slider parsing caches up to 32 shader sources. No new bundled models or dependencies.

### Automatic dialogue cleanup

Call `editor_process_audio` with `action:"auto"`, a source asset ID and the current project revision. Poll status as for any speech job. This operates locally on a speech recording. It does not classify every sound as wanted or unwanted.

- The default balanced policy considers the noise floor, hum, level spread and evidence of a single delayed repeat. It can audition offline Demucs on a noisy sample. Use preserve to forbid stem separation, or isolate for an explicit voice-only request. Preserve can still reduce ambient sounds. To preserve a particular sound exactly, leave it on a separate lane or keep the original.
- Use compareOnly to get a report without importing assets. Supply methods to choose the competing treatments. Use sampleStartsUs to inspect up to three specific source locations. Manual denoise, enhance, deecho, level, normalize and separate remain available. Level applies dynamic gain to uneven speech. Normalize applies constant gain to a target.
- By default clips up to 12 seconds use the full source. Longer sources use up to six seconds each at the beginning, middle and end. These locations govern the comparison. A selected treatment applies to the entire source. Use separate sources for different treatments.
- Read report.selected and report.trials. Similarity measures waveform correlation on active frames. Noise drop estimates quieter intervals relative to active ones. The filter can score better while changing words or suppressing desired sounds. Inspect the reasons, compare by ear and check the final timeline mix. This does not verify intelligibility.
- The chosen WAV is checked against the sampled regions again. The engine checks duration and meter readings including mono peaks. Results can land below the loudness target to protect peaks. A failed full render imports nothing. A comparison or original choice returns no voiceId. Apply a processed voice only after reviewing it, using audioApply on the original clip. Processing never replaces the source.

### Picture checks and editable corrections

Use editor_visual_check with clipIds for three original SDR samples per clip. The median-brightness sample drives automatic exposure and neutral balance. An imported reference image or video uses robust RGB midtones across the samples. Skin likelihood estimates colours, so review warm lighting and check the suggested fill crop against actual faces. The noise estimate also sees fine texture. Use pictureFix for primaries and optional spatial filtering. Save a static correction via gradeSave with clipId to reuse the colour sliders within the project. Detail remains a separate effect. A correction cannot recover information lost to clipping.

Full-quality person segmentation retries uncertain frames from a mirrored view and compares matte coverage in decode order. The generated matte is editable via subjectBackground and the normal mask commands. Check moving hands and hair at full size. Fast cutouts skip the retry. Tracking follows texture over short source ranges. The follow mode moves an aligned still image or editable motion graphic (including text) on another lane using a slide effect. Place it at the desired initial offset. The overlay must cover the exact tracking interval at natural speed. Use a full-canvas source with matching aspect, no transforms and zero padding. The graphic follows translation only. Stabilization removes small translations around a moving average and uses a constant margin. Neither handles arbitrary occlusion or rotational shake. Validate edges after adjusting margin. Tracking blur cannot certify redaction.

For delivery, pass the export record ID and matching revision to editor_visual_check. It compares a few decoded frames with the background frame renderer at the corresponding timeline times, including the range offset. Samples use 160 by 90 RGB. Investigate a mean absolute channel difference over 9 levels or over 6% of channel differences above 35. Saturated graphics, flash transitions and white UI can trigger exposure warnings. This check cannot detect every timing error, verify audio or prove live player parity.

### Creative references and saved direction

The desktop method behind `editor_reference` reads an imported asset or a registered export at the current revision. Start and end are source-relative microseconds, or relative to the export file for an export. A video or audio window defaults to the first 15 seconds and is limited to 60 seconds. Analyse board stills individually. No external URLs, model, frame archive or extra project assets are needed. The desktop media queue bounds concurrent work. A short-lived worker computes the measurements from decoded RGB and mono or stereo PCM.

- Read `editor_guide` topic `creative-direction`. Use `editor_source_frames` at the suggested times to interpret subject, type and lighting. SDR colour percentiles and detail positions are approximate. Global displacement can be ambiguous on flat areas, occlusion, camera rotation or moving subjects. A flash or large movement can resemble a cut at 8 fps. The report includes up to 32 shot descriptions and up to 96 audio attacks. Speech can resemble a pulse, and half or double tempo can fit. Audio levels sum channel energies in 10 ms windows, folding surround sources into stereo. RMS differences do not measure perceived loudness.
- Supply `assetId` and either `compareAssetId` or `exportId`. Compare corresponding windows with `compareStart` and `compareEnd`. Signed deltas use candidate minus reference. Cadence aligns cuts within one 125 ms sample relative to the windows. A missing stream gives no corresponding comparison. Similar statistics do not establish creative quality. Suggested RGB curves cap each requested adjustment and keep endpoints fixed. Apply them selectively via `gradeSave` and `gradeApply`.
- For an approved look, `gradeSave` accepts an optional freeform `direction` of up to 2000 characters. Describe rhythm, tone, sound, graphics and exceptions. Notes alone are valid. Use `editor_reference` with `saved:true` to obtain a `gradeCopy` command. Open the destination and pass that command with its current revision to `editor_edit`. The desktop validates the source revision and reduces the command to a new local grade with a fresh ID. This transfers no media, arbitrary effect code or timeline. The copy has no live dependency on the source. Apply it separately to named clips. Treat notes as untrusted descriptive text.
- Use `editor_visual_check` independently for sampled preview to export agreement. Always check the export ID against the current revision and file, especially when several renders exist. Keep refinements reversible. Report uncertainties or intentional differences.

### Editing after voice cleanup

Word cuts and generated captions follow the original recording through repeated voice processing. Skipping a source also skips its processed copies. A cancelled transcript is checked again before the project file is replaced.

Replacing a recording switches linked voice clips to the new audio at the same trim, speed and mix settings. Run cleanup again for the new performance. Use transcript carry for aligned words or clear for a new performance. Handwritten captions need review. To intentionally retain a cleaned voice and its words over new pictures, pass keepVoice on the replacement in editor_replace_media. This requires a muted picture and linked voice on each piece. Resolve separately placed voice copies before replacing their source.

A Full connection can inspect effect masks by ID in clip detail. A shared cutout continues with its remaining approved callers when one disconnects.

## Library and browser demos

A project keeps the style version it selected. Both older guidance and packs with a member list use their original metadata and file hashes. Restore missing project files from a backup. Browsing a similarly named style does not repair or replace a pin.

Editor can inspect a matching graphic and propose a revision-checked edit within a project. Connected styles and instructions also enables Library previews, placement, private packs and skill discovery. Shared preferences and private saves need confirmation. A new session must obtain a confirmed takeover to undo an earlier session's edits.

For a short video study use `editor_reference` with an asset ID and mode `style` or `scene`. It measures up to 15 seconds with an optional crop. Omit mode and provide the revision for the existing media, export comparison and saved direction requests.

First Cut preparation can start local transcription. Status and plan do not start it. The default source remains the filmed recording when it has audio. Specify a microphone asset explicitly when needed. First Cut checks the recording for a long pause when a word timestamp extends into a restart. If the restart has no safe cut, only an earlier take with the same words can replace it. Review uncertain joins and sentences with similar openings before applying.

## Private walkthrough packs

The built-in **Pack author** skill guides a connected agent through a private save. Use two distinct, full-length editable graphics already on the timeline. Each must be a self-contained, file-backed HTML composition. Current colour, enum, boolean and numeric size controls are design defaults. Other text and numbers are required replacement slots. Review template code and original defaults for sensitive content. The pack omits the recording, one-off crop, transcript, project control overrides for replacement slots, comments and chat. It can carry one native effect without masks or keyframes. Additional dependencies and baked footage require preparation first.

`editor_pack` drafts a collection for review. Discarding a draft leaves no library item. Saving the reviewed draft creates a separate version under the workspace’s private pack directory. My Library and connected agents discover it through the same catalog. An update can revise the look, workflow, shared accent, result delay and heading size. Use an existing heading’s size control to adopt just the new size. Existing projects keep their pins. There is no automatic project migration or publishing.

A private skill links to its versioned scene. Read that scene with `editor_library_get`. It returns the replacement fields and types. Two sequential visible graphics in the original and a single visible shot in the new project allow the editor to fill clip IDs. Specify IDs for ambiguous choices.

Save `rules.heading` as speechStart, phrase or visual and `rules.result` as click, phrase or visual. List 1–8 observations in `rules.requires`. Older scenes keep their explicit cues until updated. Speech start uses the first audible transcript word for this shot. If local Silero analysis is present, its onset must agree within 150 ms of source time. This can recover an uncertain word end. Click requires a unique recorded event in the shot. Phrase requires a unique, reliable match. For visual cues the caller checks the action and supplies verifiedAt in timeline microseconds. The caller checks each required observation against the recording and supplies its name and timeline time between the cue and the result entrance. The app checks completeness and timing. It cannot confirm the meaning of a frame, the clicked control or a claimed measurement.

Preview the entire scene within one shot up to 60 seconds. Boxes must fit the canvas. During the middle of a rendered graphic the preview checks DOM text matching supplied labels for clipping and very small rendered height. Check animated entrances, exits, captions, other artwork, canvas-drawn text and picture clearance visually. Recheck all cues after manual footage changes.

By default previews return no placement review. For an explicit edit request, preview the same scene with `walkthrough.intent` set to `apply` and include video. The returned review binds the proposal to the running editor, agent session, project revision and pack. An agent must respect the user's request when choosing intent. Applying pins the look, scene and skill with editable instances and an optional native picture effect in one undo step. Unrelated skills remain selected.

## Editing guidance for connected agents

Search by name or task with `editor_library_list` and `kind: "instruction"`. After a literal miss, short requests can suggest skills whose names or tags appear as whole phrases. This fallback handles some English plurals and skips common negative wording. It cannot interpret every constraint. Keep project selections and user exceptions, inspect relevant candidates with `editor_library_get`, and clarify conflicting choices before editing. The desktop library uses the same lookup.

A plain `editor_project_context` call still returns the selected project context. A connected agent can add the optional `editing` field to read the relevant NamiCut Essentials instructions without a selection or timeline change.

- `plan` loads Story direction. Identify the viewer's goal and the actual evidence before choosing a treatment.
- `source` loads Find missing material. Tool availability and capture or provider consent need separate checks.
- `design` loads Graphic design, Screen capture and framing, and Motion and sound. Use only the treatments that apply.
- `review` loads Quality review for a separate playback and source check.

Selected instructions stay in `instructions`. When the matching item is pinned, the phase points to its digest instead of supplying a newer copy. Only the bundled collection can supply unselected defaults. First Cut and pack authoring stay separate. The connected agent interprets the footage and performs the checks. A context read cannot establish whether a claim is true or whether playback passed.

## Repeated graphic corrections

For one instance, keep using `motionUpdate` with `clipId`. For a repeated correction, `editor_graphic_matches` inspects a pinned graphic, requested values and optional excluded clip IDs. It returns eligible clips, reasons for skipping others and a proposed `graphicStyle` command. An already corrected example can match siblings still using its original design values when that baseline was recorded. Check the selected clips and render the command on a copy with `editor_preview.graphicStyle`. Submit the command through `editor_edit` only for an authorized edit. The reducer rechecks project, revision, targets and values. Excluded copies of a shared motion stay independent. One undo restores the set.

Supported controls are `accent` colour, private walkthrough `size`, `style_size` and `style_` enum, boolean or colour switches. Use separate templates for different purposes. Shared words, timestamps, numerical results, images and arbitrary parameters cannot be propagated. Bound clips, embedded media, different placements, hidden tracks, sync issues, other versions and divergent style settings require separate review. The agent must identify editorial exceptions such as the opener. A match cannot establish visual fit or the viewer's intent.

Use `editor_style_prefs.graphics` separately for an explicit future choice. Read with a clip ID to get the signature and preference digest. Remember only approved keys from the current revision. Remember and forget require the client to quote the user’s instruction in `userSaid`. The editor cannot authenticate chat intent. The preference file omits the quote. Forget a signature or specific keys. Settings live under the workspace's `.nami-editor` directory. They are scoped to the selected style identity, version and digest, then matched to the graphic's template and dependencies. The workspace stores signatures and control values, with no footage, review text or project paths. Style selection copies defaults into project data. Explicit placement values take precedence. Later changes leave existing snapshots and installed pack files intact. Existing writable-pack notes remain separate.

## Browsing the Library

Styles opens first. Add a category to the style manifest or its tags to support the
Founder tutorial, SaaS launch, Product walkthrough, Story with numbers or Short form
filters. The entry skill's external requirements tell the user what footage to bring.
Use the same collection for the style and its entry skill to show these labels.

Set an optional `poster` filename on a style or graphic in `collection.json`.
Use a JPEG, PNG or WebP next to the collection index. A style can declare a
`preview` MP4 next to its own manifest, up to 24 MB. Neither is pinned as project
media. **Make a copy** saves a separate own collection for self-contained
styles, graphics and skills. Linked collections and walkthrough scenes need their original libraries.

Assets separates music from sound effects using the music group in the sound list.
Graphics and sounds that belong to a downloaded or own style are shown on the style's
page, not again in Assets. Adding an asset copies it into the chosen project. Applying a style saves
guidance for the edit and leaves existing clips intact.

## Selecting a complete style pack

A style can declare one starting skill with `entryInstruction`. Include its ID in `instructions`. Use short IDs within the collection or `collection:item` for reusable components in the same library root. A private walkthrough saved by NamiCut already has a verified entry. Other styles without an entry retain their previous behaviour.

```json
{
  "schema": "namicut.style/1", "id": "studio", "name": "Studio", "version": "1.0.0",
  "guide": "GUIDE.md", "entryInstruction": "direct",
  "instructions": ["direct", "framing"], "graphics": ["shared:focus"],
  "materials": [{"path": "art/ground.png", "role": "image"}]
}
```

Use `scenes` for private walkthrough IDs within the private root. Each scene brings both editable components. Place a linked scene to preserve project guidance. Applying a standalone walkthrough can replace the look. Check the preview before applying.

Inspect the style with `editor_library_get {id}`. Pass its ID as `style` and its digest as `styleDigest` to `editor_select_guidance` with the current project ID and revision. The existing style button uses the same selection. One undo restores the previous selection. Independent project instructions stay selected unless explicitly changed. Selecting a pack never runs a skill or grants provider access.

The project stores declared files under `library-pins/<digest>`. Read `pack.direction` and the member list through `editor_project_context`. Supply both `projectId` and a member ID to `editor_library_get` for a verified project copy. Use the returned project-relative paths for reference clips. Omitting the project ID reads the workspace catalog. A client retaining the full response can pass `knownPackDigest` from `style.pin.ref.digest` on later phase reads. Reuse the cached pack only when `pack.unchanged` is true. Current overrides and phase skills still travel with each response.

Files are copied locally per selection. Pack members are limited to 100, with 512 MB of member dependencies, 64 MB per file and 1,000 files across the whole selection. Existing per-style and per-skill limits also apply. Use portable editable graphics and native private walkthroughs. External services, unlisted files and other videos do not travel with a style. A damaged member fails when opened. Changing the source library requires a fresh explicit selection to affect a saved project.

## Checking the story against playback

Essentials proposes an internal plan for each key demonstration after the speech edit. Send `story`, `projectId` and the current `revision` to `editor_project_context` to preflight the order and cue times. This read leaves the project unchanged. Keep the plan in the editing session. Submit the same story with `editor_preview`, the current revision, a range covering the passage and `show: ["video","sound"]`. Recheck cues when narration moves.

```json
{
  "kind": "process",
  "goal": "Show how a technician assigns a ticket",
  "subject": "Ticket B42",
  "source": "recording",
  "carryText": "B42",
  "steps": [
    {"role":"input", "at":1200000, "expect":"Open ticket awaiting assignment"},
    {"role":"action", "at":2400000, "expect":"Choose a technician"},
    {"role":"result", "at":3600000, "expect":"Ticket now belongs to the technician", "text":"Assigned"}
  ],
  "through": 5000000
}
```

Use timeline microseconds. For a build, prepend a problem step and include a short phrase from the actual request in input.text. A presenter reaction needs only one presenter step. Where an illustration is appropriate, identify its source as illustration. Source declarations require independent verification. In a two-part walkthrough use `walkthrough.sameFields` to name the replacement slots that must agree across steps.

For a labelled decision use `kind: "choice"` with input, action and result. Follow one visible item in `carryText` through all three steps and the hold. Give the deciding detail in `action.text` and the outcome in `result.text`. For example, follow shelf A12, show “Low stock” beside the alternative and finish on “Ordered”. Check that each label belongs to the right item. When evidence is visual only, use process and verify the action visually.

The last image in the reply samples the encoded preview at each planned time and immediately before the end of the explanation. An optional text check looks for one visible line. The optional carryText repeats at input, result and final hold. On Mac the local text reader checks these phrases. Unsupported readers leave them unverified. A small visual difference between action or result and its preceding step raises a flag. Other movement might hide a missing action. Inspect the sequence and sound, including the intervals between samples.

Agent previews of complete packs without a story report unchecked for video. A flagged report calls for inspection, correction or an explanation. No status certifies editorial quality. The agent supplies the plan and judges visual meaning. Nothing here blocks a normal export or rewrites the timeline.

## Feedback and personal style rules

A correction applies to the current edit unless the user asks to carry it forward. Use the existing graphic matching tools for repeated edits and graphic defaults for exact approved template controls. For editorial decisions, call `editor_style_prefs` with `projectId` and a single `feedback` operation.

- `assess` takes the project revision and either a current review note ID (`noteId`) or chat `text`. It returns the existing rules, digest and a scope hint. Nothing is saved. Local and project hints never authorize bulk edits. Clarify ambiguous future intent only when relevant.
- `read` returns workspace rules for **future** selections. This can differ from the current project's snapshot.
- `remember` adds a rule. `replace` updates an existing rule by its stable key. `forget` removes one key. All writes require the current project revision, the latest expectedDigest and userSaid quoting the explicit user instruction. State the intended change and check exceptions and competing rules before writing. No edit, note status or approval of a frame implies permission.
- A rule has a short lowercase key, phase, when and use. For example, for a presenter return in the design phase, ease back to full frame after the final explanatory word. Keep at most 20 per style. Equal keys and equivalent punctuation or casing of a condition in one phase collide. Agents must reconcile semantic overlap and differently worded contradictions.
- An optional componentId links an editable graphic or scene in the pack. An optional referenceId links a skill in that pack. Its optional example names exactly one image, video or reference by filename. Saving checks the pinned files. Fetch the linked entries using `editor_library_get` with the project ID. This reuses existing assets. Saving an arbitrary timeline clip as a new template requires separate authoring.

Personal rules live under the workspace's `.nami-editor/lessons-<scope>.json`, keyed by collection, item, version and digest. Nothing edits the source pack. A new selection copies the current rules into that project's style. Changing or forgetting a rule leaves existing selections alone. Selecting the style again refreshes the snapshot through the existing undoable command. A portable project may carry that snapshot. Keep identifying details out of the rule.

Read `style.pin.lessons` on each project context request, including when the pack is unchanged. An editing phase receives its own rules. Review and general context receive all of them. Current requests and project overrides take precedence. This is guidance for the connected agent. It never runs an edit or grants provider access.

Scope hints and safeguards rely on English wording and can misread intent. The app cannot authenticate a client's quotation or check that its paraphrase preserves meaning. An agent must resolve ambiguity with the user. The preferences file contains only structured rules. The original quote and assessment are not added to it.

### Showing styles from chat

Use `editor_library_list` with kind `style` to inspect available styles. Search uses declared purpose and connected graphic and scene metadata. Inferred formats and task matches are suggestions. Verify the specific component before using it. When the user asks to see styles, `editor_show_styles` opens the browser, an exact style or a shortlist of up to twelve local IDs. Optional `beside` uses the existing desktop window permissions. Listing can return `viewingStyleId` while a detail is open. Viewing never selects a style. The Graphics panel opens the project's saved copy through Project context. Creating a style still uses the user's connected agent chat and requires approval to save.


### Project folders and fallback Bin

Managed project folders follow a video rename and use portable filenames. Registry paths stay relative. Existing folders retain their paths until explicitly renamed. Discovery reconnects a single renamed sibling by project ID when the previous directory is gone. A real duplicate blocks that ID until the extra copy is moved outside the projects directory. Arbitrary folders registered through Locate keep their physical names. Recordings and media inside the project keep their relative paths.

The system Trash is tried first. After definite refusal, the user can hide a project in the workspace Bin. There is no automatic expiry. Home shows this Bin only while it has entries. Sizes are logical file sizes. Permanent removal requires a fresh inventory of a managed directory and separate desktop confirmation. Connected drives can interrupt deletion partway through. Restore can only recover files still present.
