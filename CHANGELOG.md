# NamiCut changelog

Newest first. One entry per release. Each entry: version, date (UTC), a short title, and a numbered list of
user-facing changes, one sentence each. GitHub release notes are copied from the entry. No private names,
paths, keys, customer or test project names, and no internal file or function names.

## 0.7.0 — 2026-12-14 — Smooth preview player

1. Play your edit smoothly in the preview: a new player draws every frame on time, so cuts, crops, zooms and layout moves look like the export.
2. Land every cut on the exact first frame of the next clip, with no freeze or black flash, in 1080p, 4K, ProRes and screen recordings.
3. Hear sound in step with the picture, with no gaps or clicks at cuts, and keep voices at their normal pitch at 1.5×.
4. Jump to the exact frame right away when you click the timeline while paused, and keep the picture on screen while you edit.
5. Pinch the preview to zoom in and out, scroll to move around, and drag the dark area or hold Space and drag to move the picture; Fit brings it back.
6. Fix exports that showed the frame before at some cuts, and shapes with only their top corners rounded that got a shadow over their bottom corners.
7. Fix agent frame captures and review notes that could show a frame or two away from the playhead.
8. See why in the preview if the new player can't start, and switch back with View → Use old player for this release.

Known limits: Apple Silicon only. Private updates require a signed-in GitHub CLI. At 1.5× a few frames can still be skipped on a 60 Hz display.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.7.0)

## 0.6.0 — 2026-12-13 — Film and Materials

1. Find every file in a project sorted into Film and Materials, and free up space with Clean up for replaced files and old graphic renders.
2. Add Materials to the Page with /material and /record, a table cell's menu, or drag and drop, and drag any Material onto a timeline lane.
3. Record a Material in the same Record window you use for filming; screen and camera are saved as two paired cards with their sound, placed where you started.
4. Skim any Materials card by moving the mouse across it, and click it to play it with sound in a preview player, with Add to timeline in Edit.
5. See your face in a movable camera box while you record, and hide it or change its size from the recorder bar.
6. Start recording smoothly: the window hides at once and a big 3·2·1 counts down on the screen you are recording.
7. Fix film recordings that failed with "Invalid removed media fragments" and added nothing to the timeline.
8. Keep the Record window clear of the window buttons on small screens, and keep the beside-a-chat menu next to Review so it never covers Page, Edit and Publish.
9. Stop adding a new sound file each time a style sound is placed, and dismiss unavailable projects on Home with undo.

Known limits: Apple Silicon only. Private updates require a signed-in GitHub CLI. With two displays, the recorder bar and the camera box can start on different screens.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.6.0)

## 0.5.0 — 2026-12-11 — Multi-agent editing

1. Let several agents edit different parts of a video at once, with a clear explanation when two edits conflict.
2. Follow each agent’s colored cursor and see the exact clip it changed, even as you scroll or zoom the timeline.
3. Give teammates sections to work on, undo an individual agent change, or take over another agent’s edits with your approval.
4. Review an agent’s frame sheet or video preview without moving your playhead, and render at the project frame rate when you need a closer look.
5. Plan a video with an aligned Page layout and open its Details drawer on smaller windows.
6. Mirror your camera in Record, close an unused recording without leaving an empty draft, and manage projects with Archive and Trash from Home.

Known limits: Apple Silicon only. Private updates require a signed-in GitHub CLI.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.5.0)

## 0.4.0 — 2026-12-11 — From recording to editing

1. Start from Home with New recording, Import video, or Plan on Page, and rename your untitled video as soon as you start.
2. Move between Page, Edit, and Publish in the same project and return to your last tab when you reopen it during a session.
3. Preview recorded takes from a row of thumbnails on the Record screen and redo a single take while keeping the others.
4. Record your camera and microphone on Mac even when Screen Recording permission is off.
5. Find recordings, imported files, and project materials together in the Media panel.
6. Read spoken words above their waveform on the timeline, and separate audio to move the words with the sound while the video shows preview frames.
7. Split picture and sound together, then use Join clips to reconnect matching pieces.
8. Keep editing while a local model transcribes one clip or all clips that still need a transcript.
9. Zoom further into the timeline for precise cuts, drag editor panels into place, and open the video preview full screen.

Known limits: Apple Silicon only. While NamiCut is in private testing, updates need the GitHub CLI signed in.

[Full release on GitHub](https://github.com/mrdainami/namicut/releases/tag/v0.4.0)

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
