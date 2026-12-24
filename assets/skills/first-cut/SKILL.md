First Cut

Clean up a spoken recording when the user asks for a first cut. Keep the original media and make every cut reversible. Selecting these instructions alone does not start an edit.

1. Read editor_guide, the project and the Page. Use the filmed recording or its microphone. Resolve an ambiguous source before editing.

2. Run editor_first_cut with action "prepare" on that project. Reuse existing words, including corrections. If speech is missing, NamiCut queues local transcription. Pause playback if the queue is waiting for it. While transcribing, wait between calls to action "status" with the returned assetId. Stop on cancellation, missing model or no speech. For preview-only requests, use "plan" directly and report any missing transcript.

3. When ready, use "plan" with that assetId and options.fixNames set to false to keep corrected words. Put deliberate pauses and listening examples in options.preserve as {startUs, endUs} ranges in source microseconds. Remove dead air, false starts, accidental repeated words and redundant takes. Prefer the cleanest complete take. Preserve emphasis, meaningful pauses and demonstrations. Keep uncertain words and flag them for listening.

4. Check the audio around joins. Keep words together where there is no safe break. Refine keeps or overrides and replan until gluedCount is zero. Show the planned duration and judgment calls. A preview ends here.

5. For an authorized cut, use "apply" with the reviewed revision, source and same options. If the project changed, plan again. Check playback and point out soft joins in the Page report. For section undo use editor_history with the returned change IDs, starting with the last section. Ordinary Undo targets the user’s own edits. Stop for review before effects, graphics, zooms or music.
