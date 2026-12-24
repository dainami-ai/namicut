# Editing a browser recording

Internal project engine API. The caller supplies the browser and checks the active project grant. These functions provide no browser control, account access, screen capture permission or public tool registration.

## Import

Call `ProjectSession.importBrowserTake` within the caller's operation scope with projectId, revision, a stable requestId, approved file, optional insert (default true) and optional interactions (inline JSON string). Reuse an ID and identical inputs only to recover the same registration. A replay returns the original revision and currentRevision. Read current state before editing. A failed validation makes no timeline change. Correct the payload or explicitly choose video-only import, which supports manual point zooms.

Supply one constant-size page per take. Example structure, with a placeholder digest to replace before use

```json
{
  "version": 1, "clock": "media-us", "width": 1920, "height": 1080,
  "sha256": "<lowercase SHA-256 of the video bytes>",
  "automated": true, "baked": false,
  "events": [
    {"type":"move","t":0,"x":0.3,"y":0.2},
    {"type":"down","t":1300000,"x":0.3,"y":0.2},
    {"type":"up","t":1400000,"x":0.3,"y":0.2},
    {"type":"result","t":3000000,"x":0.7,"y":0.5}
  ]
}
```

- Align zero to the first decoded picture. Use increasing or equal integer microseconds before the end, normalized picture coordinates and decoded dimensions. Split on page or geometry changes. A scroll marker uses the same fields.
- Set automated only for measured automation. Set baked when the pointer is already visible. Supply actual pointer positions. Limit input to 8 MB, 100,000 events and 4,096 combined downs, scrolls and results. Omit keys, selectors, page text, URLs and browser state.
- A result marks a visually verified outcome. Never convert a click into an assumed success. Verify downloads using the actual file.

## Make and revise a cut

Use the pure helpers in `packages/project-core/browser-demo.ts`. Inspect plans before committing each command against the returned revision. Replan after edits.

1. Page through `demoActions` with offset and limit. A marker index belongs to an asset. Select a clip ID when repeated. Check both source and timeline times.
2. Call `demoFocus` with an index and optionally a later resultIndex. Apply only the returned range-scoped command. If absent, inspect the reason. Shared source zooms require an isolated take. For a short outcome keep context or record a longer hold. Review manual overrides and deliberate omissions in preview.
3. Pass reviewed source intervals to `planDemoPace`. Explicitly protect loading, reading and final confirmation. A quiet pointer alone proves nothing. Overlapping media, captions and audible embedded sound block automatic cuts.
4. For a correction import a fresh recording with insert false. Split the old clip at the step boundaries. Inspect `planDemoStep` for duration difference, overlapping clips and captions. Request fit explicitly only when the new speed is acceptable. Otherwise recapture. Separate speech and review source-timed effects first. Check the join, final action, new cursor and graphics in decoded output. Undo and redo are ordinary project history operations.
5. Supply copied values from an authorized screen look or choose local values. Apply the two `demoLookCommands` edits in order, using the new revision for the second. They are separate undo steps. Zoom defaults affect future proposals. Update individual existing blocks only where intended.

For a tutorial try steady follow, 1.4×, a 40 px cursor, a ring and 2.5 seconds to read the result. For a launch cut use the same take with snappy follow, 1.8× detail shots, a 32 px cursor and shorter confirmed idle gaps. Widen for controls and results far apart. Preserve shot overrides. Check text readability at delivery size.
