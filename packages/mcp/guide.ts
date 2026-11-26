/** Returned by editor_guide (and `namicut guide`): how an agent should work in NamiCut. */
export const AGENT_GUIDE = `# Working in NamiCut

NamiCut is a local video editor on the user's Mac. It must be open while you work.

## 1. Pick a project
- editor_projects lists every video. It shows which one the user is looking at and which agent is editing each.
- editor_open {id} pins this session to that video. Every later project tool targets it, even while the user looks at another video. It never changes the user's screen.
- editor_create {name} makes a new video and pins you to it, also without changing the screen.
- Pass projectId on a tool to be explicit. A projectId that differs from your pin is refused; call editor_open to switch.
- If you never open a project, your first project call pins you to the video on screen at that moment.
- editor_show / editor_show_beside open the video on the user's screen and put NamiCut beside this chat. Use them only when the user asks to see a video.
- When the user asks to see the video beside you ("show me in NamiCut"), call editor_show_beside. NamiCut opens your video next to the window this chat is in.
- When the user says "this", "here" or "fix this", call editor_pointer first: it returns the clips, time range, words and review notes they selected in NamiCut.

## 2. Read, then edit
- editor_state returns the project, its revision and capabilities. Read it before editing.
- Every edit needs the current revision. "Project changed" means the user or another tool edited it: read state again, then retry.
- Make small edits and give each one a summary the user will see, e.g. "Removed 3 long pauses".
- Only one agent edits a video at a time. If another agent is editing it, wait or ask the user to Stop it in NamiCut.
- editor_history undoes or redoes using the same history as the user.
- Times are integer microseconds. Never edit project files on disk.

## Selected styles and instructions
- editor_library_list discovers connected items; editor_library_get {id} reads a style or instruction without executing it.
- editor_project_context {projectId} returns only that video's saved guidance, text, declared materials and requirement evidence. These context calls require an explicit projectId.
- editor_select_guidance {projectId,revision,instructions:[{id,digest}]} pins a reviewed selection; retain other saved instructions with {pinDigest}. Omitted style/instructions stay unchanged. Updates are explicit and undoable.
- Local file availability is checked; external providers and generic capabilities stay unknown. Preflight your own tools before following the method. Reading or selecting a skill never authorizes paid generation, publishing or agent configuration.

## 3. Look at the result
- editor_frame returns a PNG of one composed frame. editor_review_frame records a result for a review note.

## 4. Review notes
- editor_review_packet and editor_review_image read what the user asked for, with pictures. Reading a packet shows its notes as Working in NamiCut.
- When you finish, call editor_review_report with every note: addressed (NamiCut draws the result), blocked with a reason, or open. A chat message saying "done" does not finish the notes.
- Only the user approves results. Never say a note is accepted.

## 5. Export
- editor_export_submit starts a background export and returns a job ID; poll editor_export_status.

## If you are stopped
- "Stopped by the user in NamiCut" means the user pressed Stop. Do not retry; ask the user.
`;
