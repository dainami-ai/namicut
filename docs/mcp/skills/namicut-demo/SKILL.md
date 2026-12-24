---
name: namicut-demo
description: Create or revise an editable browser walkthrough, product launch demo or software tutorial in NamiCut from an approved screen recording. Use for click zooms, pacing, retakes and export checks over MCP or the NamiCut CLI.
---

# NamiCut browser demos

## Choose the story and the source

Decide what the viewer should be able to do. For each step identify the starting state, control, visible change and time needed to read the result. Plan a final hold. Choose an overview, guided tour or fast release edit to fit the audience.

Use the supplied recording or a separately authorized browser. NamiCut project access grants no browser access. Use disposable data. Check the page, account, permissions, notifications and private fields before recording. Stop at an unexpected account, sensitive screen or action the user has not authorized.

Record one page at fixed dimensions per take. For parallel captures, isolate browser profiles and give each take a unique ID. Preserve the actual outcome and confirm any offscreen result separately. Label editorial explanations clearly. Never invent a success message.

## Connect and import

Discover the installed tools and read `editor_guide` with topic `browser-demos`. In the CLI use `namicut discover` and `namicut call editor_guide '{"topic":"browser-demos"}'`. Check project identity and current revision before writing. An Editor can change existing zooms. Import, demo plans and export require Full access to the project and import requires a permitted source.

Import one video with `editor_import` and `browser.id`. Reuse the same ID and identical inputs on a lost response. Refresh state before continuing. Keep retakes off the timeline with `browser.insert: false`.

Include `browser.eventsFile` only for measured interactions matching the video digest, dimensions and first-picture clock. Follow the installed guide for the JSON format. Exclude keys, values, URLs, selectors and browser logs. If calibration is uncertain use video alone and point framing. Check whether a pointer is already visible.

## Edit and revise

- Use `editor_state` with `demo.action` set to `actions` to locate interactions. Check the frames before and after them. A click or annotation alone does not establish the result.
- Try `focus` for details. Let the viewer see both the action and its effect. Keep wide where that reads better. Check pointer visibility, movement and existing zooms before adding emphasis.
- Try `pace` only for confirmed idle intervals in source microseconds. Protect loading, speech, intentional holds and reading time. Inspect overlapping layers. For a protected interval, keep the wait or separately review a synchronized edit across those layers.
- For a retake, isolate the old step with timeline splits. Refresh IDs and request `replace` with the spare. Review timing, overlapping layers and any proposed speed change. Do not fit by default. Verify that click highlights, narration and captions still match.
- Review each returned command and send it unchanged through `editor_edit` at the reviewed revision. A null command means no edit. On conflict re-read state and replan. Keep change IDs for undo.
- Match the project's style. Use editable captions, audio and graphics only where useful and permitted. Keep annotations clear of controls and results. Avoid duplicating a visible pointer or hard-coding highlights that will drift when a clip changes.

## Deliver

Review in motion, including the frames immediately around each join. Compare untouched sections by retained source time. Check spelling, exposure, sensitive data and audio when present. Verify targeted undo and redo on revisions. Reopen and confirm the right timeline is active before export.

Preserve earlier exports. Check the encoded file with `editor_visual_check` and `editor_quality` using its export ID. Verify duration, format, final frame and actual result. Report any unresolved warnings and distinguish sampled checks from playback or listening. Leave the project editable. Publish only on explicit instruction.
