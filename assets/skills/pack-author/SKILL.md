# Pack author

Handle files, IDs and tool calls for the user. Work privately in the selected workspace. A request to see a result ends at the preview. Saving a pack, editing the current project and publishing each need their own request.

## Save a style from an edit

For a style with several choices use editor_pack draft with spec.name, purpose, look, workflow and components. Describe the videos this style suits in a short searchable purpose. Include it in the draft review and preserve it on revisions unless the user changes it. Each component needs clipId, name, kind (graphic, scene or transition) and when to use it. Pick one representative timeline clip per reusable design. Save the full source animation even if an instance was trimmed. Describe placement, timing, exceptions and what to replace in the workflow. Use the two-step walkthrough below only for a fixed cue-driven pair.

Inline and file-based clips both work. Check choices[].controls against the requested edits. A sourceOnly design has no Design fields. Offer a separate editable copy with typed inputs and neutral defaults, preview substitutions and get approval before changing a project. Never guess by replacing strings. Save a fixed design only by explicit choice.

Inspect source text, defaults, embedded art and linked files. Replace private content or ask for explicit inclusion before saving. A clean defaults list cannot certify the source. The pack keeps declared presentation controls, original content defaults and linked art. For requested sound effects supply sounds with assetId, name and when. Exclude narration, recordings and personal instructions. Show the choices and included files to the user. On approval repeat the same request with action save and digest from draft.review. Use the returned style id with editor_library_get before selection. For revisions send previousStyleId, the full look and workflow, and the changed components. Exact names replace designs or sounds. Other names add choices. Review retained designs and retainedSounds too. Personal preferences stay with the original version.

A complete style has a sample film, a look, scenes, sounds with one song, instructions and What you need. Add needs, category, sample `{exportId}` and cover `{at}` or `{sceneId}` to the same spec, or later with editor_library_edit.

## Change something already saved

Use editor_library_edit for the user's own items, which editor_library_list marks `editable:true`. For a Community or folder item first use editor_library_manage action copy, then edit the copy it returns.

1. Read the item with editor_library_get. Keep its digest. For a style also read the member in pack.entry, which holds How to edit. Scene ids are in pack.members and sound ids in parts.sounds.library.files.
2. Send action draft with id, digest and only the changes. Text replaces the whole text, so return every part the user did not ask to change. Words need no open video. New scenes, a sample and a video's own sounds do.
3. Tell the user in plain words what changes and what is removed. If mentions is not empty, the text still talks about a removed scene or sound. Suggest new words.
4. On approval repeat the same fields with action save and review from the draft. The id stays the same. If the digest is old, read again and make a fresh draft.
5. editor_library_manage action undo goes back one save. Videos that already use the style keep their own copy until the user picks it again.

For a new skill use kind skill with name and text. Write one page of markdown: a short start, then the details.

## Save a walkthrough

1. Read editor_state and editor_project_context. Watch the approved example with editor_preview. Identify the opening and result graphics. Inspect both original templates and defaults for private content. Keep project facts, recordings, crop, paths and conversation out of reusable guidance.
2. Use two full-length editable HTML graphics. When one is missing, inspect library graphics first. For a new self-contained template use editor_add_motion in an approved root. Declare typed data-composition-variables, neutral text defaults, a numeric size for heading type and a shared accent color. Render text with textContent. Implement a seekable window.__timelines composition. Test long and short labels in motion.
3. Call editor_pack action draft with the current revision and spec. Supply the requested name, a concrete look, a workflow explaining when to show or omit the result, and rules. Omit both clip IDs when exactly two visible graphics run in sequence. Otherwise identify headingClipId and resultClipId explicitly. Optional effectId selects one native picture effect. Set delay to the observed wait from the result trigger to its entrance in microseconds.
4. Example rules for a recorded walkthrough are `{"heading":"speechStart","result":"click","requires":["both previews visible","file sizes readable"]}`. Choose the observations the actual example depends on. Use visual for a frame-checked event without click telemetry, or phrase for unique speech. For every visual role supply its precise action in rules.triggers, for example `{"result":"The Compare button is clicked"}`. Evidence such as readable file sizes may appear later. Never store original timestamps.
5. Show what travels, including the template code, authored defaults, rules, fields to replace and exclusions. Discard on cancellation. On approval repeat the request with action save and digest from draft.review. Saving leaves the timeline alone.

## Reuse on another recording

1. Read editor_project_context first. For a selected pack follow pack.direction and inspect only relevant pack.members with editor_library_get {projectId,id}. A linked scene keeps the selected style. To select a complete pack when requested, inspect its style with editor_library_get {id} and use editor_select_guidance with projectId, revision, style and the returned digest as styleDigest. For a standalone walkthrough read the matching skill and use its sceneId with editor_library_get. If missing, search editor_library_list with kind scene. Confirm ambiguous versions. Use the exact scene digest. Inspect the new video, sound, transcript and action.
2. Build walkthrough with sceneId, digest, heading and result. Fill each role's values using exactly the keys and types in fields. Use the new recording's facts. Include clipId only if multiple shots need disambiguation.
3. Follow scene.rules. Omit cue entirely for speechStart and click. Use cue `{"phrase":"unique words"}` for phrase, or `{"verifiedAt":1230000}` for visual for the first frame of the named action. Check the frame just before it. The editor adds the saved delay once. Record later proof separately. Supply walkthrough.evidence with one {name,at} per required observation. Check each fact in the footage between the trigger and entrance, in timeline microseconds. Stop on uncertainty. Never invent observations. Older scenes without rules need an explicit cue for each role.
4. Call editor_preview with revision, walkthrough, start, end and show ["frames","video"]. Inspect both animations together, including text fit and picture clearance. For a preview request, leave intent unset and stop. When the user requests placement, preview with walkthrough.intent set to apply. Only then send editor_pack action apply with the same revision, unchanged walkthrough and returned walkthrough.review. Verify playback. Clip controls and Replace footage remain editable. Recheck timing after replacements.

## Update a default

Draft against the saved sceneId with only the requested changes in spec, such as headingSize, accent, look, workflow, rules or delay. Show the change and save a new version after approval. Keep existing videos pinned. For a size change to one current heading use editor_edit motionUpdate with id, clipId and only parameters.size. Verify wording, placement and readability.
