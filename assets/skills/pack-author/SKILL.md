# Pack author

Handle files, IDs and tool calls for the user. Work privately in the selected workspace. A request to see a result ends at the preview. Saving a pack, editing the current project and publishing each need their own request.

## Save a walkthrough

1. Read editor_state and editor_project_context. Watch the approved example with editor_preview. Identify the opening and result graphics. Inspect both original templates and defaults for private content. Keep project facts, recordings, crop, paths and conversation out of reusable guidance.
2. Use two full-length editable HTML graphics. When one is missing, inspect library graphics first. For a new self-contained template use editor_add_motion in an approved root. Declare typed data-composition-variables, neutral text defaults, a numeric size for heading type and a shared accent color. Render text with textContent. Implement a seekable window.__timelines composition. Test long and short labels in motion.
3. Call editor_pack action draft with the current revision and spec. Supply the requested name, a concrete look, a workflow explaining when to show or omit the result, and rules. Omit both clip IDs when exactly two visible graphics run in sequence. Otherwise identify headingClipId and resultClipId explicitly. Optional effectId selects one native picture effect. Set delay to the observed wait from the result trigger to its entrance in microseconds.
4. Example rules for a recorded walkthrough are `{"heading":"speechStart","result":"click","requires":["both previews visible","file sizes readable"]}`. Choose the observations the actual example depends on. Use visual for a frame-checked event without click telemetry, or phrase for unique speech. For every visual role supply its precise action in rules.triggers, for example `{"result":"The Compare button is clicked"}`. Evidence such as readable file sizes may appear later. Never store original timestamps.
5. Show what travels, including the template code, authored defaults, rules, fields to replace and exclusions. Discard on cancellation. On approval repeat the request with action save and digest from draft.review. Saving leaves the timeline alone.

## Reuse on another recording

1. Follow existing project choices first. Read the matching skill and use its sceneId with editor_library_get. If missing, search editor_library_list with kind scene. Confirm ambiguous versions. Use the exact scene digest. Inspect the new video, sound, transcript and action.
2. Build walkthrough with sceneId, digest, heading and result. Fill each role's values using exactly the keys and types in fields. Use the new recording's facts. Include clipId only if multiple shots need disambiguation.
3. Follow scene.rules. Omit cue entirely for speechStart and click. Use cue `{"phrase":"unique words"}` for phrase, or `{"verifiedAt":1230000}` for visual for the first frame of the named action. Check the frame just before it. The editor adds the saved delay once. Record later proof separately. Supply walkthrough.evidence with one {name,at} per required observation. Check each fact in the footage between the trigger and entrance, in timeline microseconds. Stop on uncertainty. Never invent observations. Older scenes without rules need an explicit cue for each role.
4. Call editor_preview with revision, walkthrough, start, end and show ["frames","video"]. Inspect both animations together, including text fit and picture clearance. For a preview request, leave intent unset and stop. When the user requests placement, preview with walkthrough.intent set to apply. Only then send editor_pack action apply with the same revision, unchanged walkthrough and returned walkthrough.review. Verify playback. Clip controls and Replace footage remain editable. Recheck timing after replacements.

## Update a default

Draft against the saved sceneId with only the requested changes in spec, such as headingSize, accent, look, workflow, rules or delay. Show the change and save a new version after approval. Keep existing videos pinned. For a size change to one current heading use editor_edit motionUpdate with id, clipId and only parameters.size. Verify wording, placement and readability.
