# Graphic design

Start with the passage decision. If the original shot already explains it, keep the footage. Use the selected style and a relevant moving example. Separate reusable type, spacing, colour, hierarchy and motion from episode content.

1. Choose by purpose. Use a shared scale for comparisons, an ordered sequence for a process, or a magnified detail for a hard-to-read result. A mockup should change state as the idea unfolds. A decorative device around a small recording can make it harder to see.
2. Check editor_library_list by kind, style and aspect. Inspect compatible scenes and graphics with editor_library_get. Prefer the requested item, then an approved example, then a style default. Verify inputs, duration, version, digest and local materials. Leave a gap unresolved if the requested asset is missing.
3. Bind only facts from the new take. Keep replaceable footage, words, values and artwork separate. For original, authorized work use editable layers and seekable controls. For reusable HTML declare typed data-composition-variables on html with labels and neutral defaults. Wire each to the rendered design. For a comparison expose both items and the accent. Use a local image default for replaceable artwork. Test substitutions before delivery. Never bake old copy into a background or pass an illustration off as product evidence.
4. Fit the real copy, captions and controls together. Reserve the action's full path. Shorten or reflow labels before shrinking type. If a detail would cover the subject, reframe them side by side or skip the detail. Check contrast and edges on the actual canvas at playback size.

For a correction decide two things independently. Count the placements requested in the current video first. Then decide what the user asked to save.

1. ONE placement is the default. A named or numbered title, “this one”, and a size in pixels all refer to one placement unless the user clearly asks for more. Even when the user wants to remember this change for later, edit only that placement now.
2. MATCHING placements require a phrase requesting repetition such as “throughout the video”. Quote that phrase. If none exists use ONE. Preserve every exception. “All except the opener” excludes the opening title from this batch.
3. Future memory is off by default, including for a whole-video edit. Only an explicit instruction about future use enables it. Quote that separate instruction.

For one placement use motionUpdate with its clipId. For matching placements inspect editor_graphic_matches, exclude exceptions, and preview its command with editor_preview graphicStyle. For explicit future changes use editor_style_prefs graphics. Read editor_guide for the exact fields.

For preview only use editor_preview with supported proposals. If the design needs an unsupported placement, describe the limitation and keep the timeline intact.
