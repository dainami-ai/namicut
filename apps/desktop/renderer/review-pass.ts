import {
  reviewId,
  validateMarks,
  type ReviewMark,
  type ReviewPoint,
} from "../../../packages/project-core/review";

export type SpeechWord = { start: number; end: number; text: string };
export type ClockSample = { seconds: number; time: number };
export type ReviewPin = ClockSample & {
  point: ReviewPoint;
  id?: string;
  until?: number;
  number?: number;
};
export type PassNote = {
  time: number;
  text: string;
  id?: string;
  number?: number;
  marks?: ReviewMark[];
  point?: ReviewPoint;
};

export function wording(words: SpeechWord[]) {
  return words
    .map((w) => w.text.trim())
    .join(" ")
    .replace(/\s+([.,!?。，！？])/gu, "$1")
    .trim();
}

// Use the most recent *displayed* frame. Never interpolate across a seek,
// assume a rate or advance the timeline while playback is stalled.
export function passNotes(
  words: SpeechWord[],
  samples: ClockSample[],
  pins: ReviewPin[],
): PassNote[] {
  if (!samples.length || !words.length) return [];
  let sample = 0,
    pin = 0;
  const groups: (PassNote & { words: SpeechWord[] })[] = [];
  for (const [i, word] of words.entries()) {
    let jumped = false;
    while (samples[sample + 1]?.seconds <= word.start) {
      const here = samples[sample],
        next = samples[++sample];
      const delta = next.time - here.time;
      if (
        delta < -50000 ||
        delta > 250000 + 4000000 * (next.seconds - here.seconds)
      )
        jumped = true;
    }
    const previous = words[i - 1];
    const boundary =
      previous &&
      (jumped ||
        (word.start - previous.end >= 0.35 &&
          /[.!?。！？]$/u.test(previous.text)) ||
        (word.start - previous.end >= 0.75 &&
          (/[，,]$/u.test(previous.text) ||
            (pins[pin] &&
              pins[pin].seconds > previous.end &&
              pins[pin].seconds <= word.end))));
    // A click during a spoken instruction belongs to that phrase. Further
    // clicks begin new notes, even if the speaker didn't pause.
    const group = groups.at(-1);
    const next = pins[pin];
    const take =
      next &&
      (next.seconds <= word.start ||
        (next.seconds <= word.end && (boundary || !group?.point)));
    const anchor = take ? pins[pin++] : undefined;
    if (!group || (anchor && group.point) || boundary) {
      groups.push({
        time: anchor?.time ?? samples[sample].time,
        point: anchor?.point,
        id: anchor?.id,
        text: "",
        words: [word],
      });
    } else {
      if (anchor) {
        group.time = anchor.time;
        group.point = anchor.point;
        group.id = anchor.id;
      }
      group.words.push(word);
    }
  }
  // Include late points so a final click cannot silently disappear.
  const last = groups.at(-1)!;
  if (!last.point && pins[pin]) {
    last.time = pins[pin].time;
    last.id = pins[pin].id;
    last.point = pins[pin++].point;
  }
  return [
    ...groups.map(({ time, point, id, words }) => ({
      time,
      point,
      id,
      text: wording(words),
    })),
    ...pins
      .slice(pin)
      .map(({ time, point, id }) => ({ time, point, id, text: "" })),
  ];
}

// Match on microphone time, never on when the recognizer replies. A held
// frame owns every phrase until playback resumes, even across VAD chunks.
export function liveTranscript(
  words: SpeechWord[],
  samples: ClockSample[],
  pins: ReviewPin[],
  end: number,
) {
  const through = Math.min(end, (words.at(-1)?.end ?? end) + 0.25);
  const due = pins.filter((p) => p.seconds <= through);
  const notes: PassNote[] = [];
  let index = 0;
  let taps: ReviewPin[] = [];
  const unmatched = new Set<ReviewPin>();
  const flush = (stop: number) => {
    // Several taps before the first word are separate visual drafts. Use
    // the last tap as the subject instead of splitting a sentence by word.
    const lead =
      index < stop
        ? taps.findLastIndex((p) => p.seconds <= words[index].start)
        : -1;
    const anchors = lead > 0 ? taps.slice(lead) : taps;
    const routed = passNotes(words.slice(index, stop), samples, anchors);
    // passNotes consumes anchors in order and appends unused pins as empty
    // drafts. A tap near the last word may belong to the next audio chunk.
    if (stop === words.length && !anchors.some((a) => a.until !== undefined)) {
      const used = routed.filter((note) => note.point && note.text).length;
      for (const tap of anchors.slice(used)) unmatched.add(tap);
    }
    for (const note of routed) {
      // The gesture already owns its marks. Late speech must never restore undone ink.
      if (note.text)
        notes.push({ time: note.time, id: note.id, text: note.text });
    }
    index = stop;
    taps = [];
  };
  for (const pin of due) {
    if (pin.until === undefined) {
      taps.push(pin);
      continue;
    }
    let first = index;
    while (first < words.length && words[first].start < pin.seconds) first++;
    if (first > index && words[first - 1].end + 0.25 >= pin.seconds)
      taps.push(pin);
    flush(first);
    let stop = first;
    while (stop < words.length && words[stop].start < pin.until) stop++;
    if (stop > first)
      notes.push({
        time: pin.time,
        id: pin.id,
        text: wording(words.slice(first, stop)),
      });
    index = stop;
  }
  flush(words.length);
  return {
    notes,
    pending: pins.filter(
      (p) =>
        unmatched.has(p) ||
        p.seconds > through ||
        (p.until !== undefined && p.until > end),
    ),
  };
}

export function mergePassNotes(previous: PassNote[], updates: PassNote[]) {
  const notes = previous.slice();
  for (const update of updates) {
    const index = update.id ? notes.findIndex((n) => n.id === update.id) : -1;
    if (index === -1) {
      if (update.text || update.marks?.length) notes.push(update);
      continue;
    }
    const current = notes[index];
    const next = {
      ...current,
      ...update,
      text: [current.text, update.text].filter(Boolean).join(" "),
    };
    if (!next.marks?.length && !next.text.trim()) notes.splice(index, 1);
    else notes[index] = next;
  }
  return notes;
}

export type Pass = { revision: number; notes: PassNote[] };

// Keep the original bytes before the first write if any part failed to load.
// If storage is full the copy throws before the original can be overwritten.
export function reviewBackup<T>(
  key: string,
  read: (data: unknown) => { value: T | null; damaged?: boolean },
  storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem"> = () => localStorage,
) {
  let value: T | null = null;
  let damaged = false;
  try {
    const raw = storage().getItem(key);
    if (raw !== null) {
      const result = read(JSON.parse(raw));
      value = result.value;
      damaged = !!result.damaged;
    }
  } catch {
    damaged = true;
  }
  let preserve = damaged;
  return {
    value,
    damaged,
    write(next: T | null) {
      if (preserve) {
        const raw = storage().getItem(key);
        if (raw !== null) storage().setItem(key + "-recovery-" + crypto.randomUUID(), raw);
        preserve = false;
      }
      if (next) storage().setItem(key, JSON.stringify(next));
      else storage().removeItem(key);
    },
  };
}

export function restoreReviewPass(data: unknown, saved: { id: string }[]) {
  const pass = data as Pass;
  if (!Array.isArray(pass?.notes) || !Number.isSafeInteger(pass.revision) || pass.revision < 0)
    return { value: null, damaged: true };
  const notes = pass.notes.filter((n) => {
    try {
      if (n.marks !== undefined) validateMarks(n.marks);
      if (n.point !== undefined &&
          ![n.point.x, n.point.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return false;
      return Number.isSafeInteger(n.time) && n.time >= 0 && typeof n.text === "string" &&
        (n.id === undefined || reviewId(n.id));
    } catch {
      return false;
    }
  });
  return {
    value: unsavedPass({ revision: pass.revision, notes }, saved),
    damaged: notes.length !== pass.notes.length,
  };
}

// Capture and local transcription finish independently. A save request is
// fulfilled only once both have completed and the final text is usable.
export function queuedDraftReady(
  draft: {
    queued?: boolean;
    pending?: boolean;
    failure?: string;
    text: string;
  } | null,
  voiceBusy: boolean,
) {
  return (
    !!draft?.queued &&
    !voiceBusy &&
    !draft.pending &&
    !draft.failure &&
    !!draft.text.trim() &&
    draft.text.length <= 10000
  );
}

// If the window closed between committing a batch and updating its backup,
// the project is authoritative for which note IDs are already saved.
export function unsavedPass(pass: Pass, saved: { id: string }[]): Pass | null {
  const ids = new Set(saved.map((n) => n.id));
  const notes = pass.notes.filter((n) => !n.id || !ids.has(n.id));
  return notes.length ? { ...pass, notes } : null;
}

export const passStorageError =
  "Cannot back up this pass. Keep the editor open, free up storage and try again.";

export async function savePassBatches(
  pass: Pass,
  makeId: () => string,
  commit: (
    notes: (PassNote & { id: string })[],
    revision: number,
    offset: number,
  ) => Promise<number>,
  checkpoint: (pass: Pass | null) => boolean,
) {
  const notes = pass.notes.map((note) => ({
    ...note,
    id: note.id ?? makeId(),
  }));
  let revision = pass.revision;
  // A crash after commit can only be reconciled if the backup has the same IDs.
  if (!checkpoint({ revision, notes })) throw Error(passStorageError);
  for (let offset = 0; offset < notes.length; offset += 100) {
    const batch = notes.slice(offset, offset + 100);
    const next = await commit(batch, revision, offset);
    const remaining = notes.slice(offset + batch.length);
    // Each reviewBatch is one project command. Don't implicitly accept any
    // unrelated edits between batches.
    revision++;
    const backedUp = checkpoint(remaining.length ? { revision, notes: remaining } : null);
    if (remaining.length && !backedUp) throw Error(passStorageError);
    if (remaining.length && next !== revision)
      throw Error("Project changed. Check the remaining note times.");
  }
}

export function retimePassNote(
  notes: PassNote[],
  index: number,
  time: number,
  max: number,
) {
  if (!notes[index] || !Number.isSafeInteger(time) || time < 0 || time > max)
    return null;
  return notes.map((note, i) => (i === index ? { ...note, time } : note));
}
