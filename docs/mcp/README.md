# Using NamiCut from an agent

Start NamiCut and turn on **Agent connections** in the intended workspace.
Connect the local MCP client, ask it to list projects and review its request
in NamiCut. Match the setup reference for a manual connection. Pick existing
projects or create one. **Create project** selects only the new project.
**All current and future projects** also includes videos created later.

## Browser demos

Use the [demo editing skill](skills/namicut-demo/SKILL.md) with the installed
`editor_guide` topic `browser-demos`. Full access can import a recording and
optional measured events from an approved folder, plan focus, pace and retakes,
then apply a reviewed command. An Editor can revise existing zooms. The agent
needs separate permission and a browser provider to record a page.

## Choose access once

- **Viewer** has 9 tools to inspect a project, its words, frames and sound.
- **Editor** has 16 tools including timeline edits, captions, teams, Page
  reads, Part proposals and undo of its own or its current team's work.
- **Full access** has 52 tools on selected projects. It adds imports, source
  search, graphics, Page writes, review, local drafts and exports. Giving this
  role access to all projects adds project creation. Sharing connected styles
  and instructions adds seven tools. Allowing publishing requests adds five.
  With all three options the catalogue contains 65 tools.

Existing Full approvals gain local transcription, dialogue processing,
reference analysis, visual checks and quality review within the approved
projects. They also gain editable grades, voice replacement, tracking,
picture corrections, transitions and speed ramps. Library, source folder
and publishing choices stay independent. File LUT imports and copying a
grade across projects are unavailable in paired sessions.

For example, ask `editor_state` for the revision. Pass `detail` with
`{"revision":7,"clipIds":["clip-id"],"gradeOffset":0,"captionOffset":0}`
to inspect up to eight clips and page through grades or captions, 50 per
page. Read `next` until it is null. Use a fresh revision for every edit.
Use `editor_discover` to see which commands can be batched. Check a
completed export with `editor_quality` using the returned `exportId`
or the queued job's `result.exportId`. Only the initiating approval can
inspect that export through production checks.

**Sources and permissions** can share one source folder outside the workspace
and app profile. Share only material the agent may read. Use a dedicated folder.
Imports copy media. Exports stay in the project's exports folder. The registered
setup owns its export jobs. Changing access invalidates the old approval and
can stop unfinished exports. Removing access ends the approval. Stopping a
session keeps it. Switching off agent access pauses the workspace.

Showing the video, taking over another session, changing shared preferences and
running cut-out can require a separate decision. Publishing requests always wait
for a human to review the destinations and content. Local production needs no
provider key. Paid generation is outside these roles. The host may send project
content to its model provider and may have separate file or network access.

## Start a session

1. Call `editor_discover` or use `namicut discover`. Check the role, inputs,
   commands and available tools. For one schema and example use
   `editor_discover` with a `tool` name or `namicut tools editor_import`.
2. Call `editor_projects`, then `editor_open` with an approved ID. Read
   `editor_state` before editing. Times are integer microseconds except for
   imported transcript word times, which are in seconds.
3. Use the latest revision or Page version. A copy import from an explicitly
   shared source folder can use `source/clip.mp4`. Specify `start` to place
   the clip. Project file aliases are `media/`, `page-files/` and `exports/`.
4. For a retry keep the same session, request ID and arguments. After a
   conflict or reconnect, refresh state before deciding what still applies.
   Refresh discovery after access changes. Reconnect a host with a cached list.
5. For parallel work the lead calls `editor_team`. Each helper opens that
   video through the same approved setup and joins using `editor_focus`.
   Use a distinct session per helper. A shared connector has a single identity.
   Send proposals to its lead. Only the lead places parts. The host starts
   models. A team code or skill cannot grant access.

## Reference and maintenance

The [generated catalogue](tools.md) covers the available local tools.
The live connection decides what it can use. Shared workspaces keep their
existing behaviour until the owner chooses the one-way switch to per-app
permissions. See [connection permissions](../development-notes.md#connection-permissions).

For a new tool update the schema and method in `packages/mcp/tools.ts`, its
contract in `contract.ts`, access in `roles.ts`, argument rules in
`permissions.ts`, scoped discovery in `paired.ts` and the checked desktop
handler. Add allowed and denied cases, verify the scoped response, then run
`npm run docs:mcp`, `npm run test:portable` and `npm run test:desktop`.
