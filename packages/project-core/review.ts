import type { Clip, Project } from "./index";

export type ReviewPoint = { x: number; y: number };
export type ReviewMark = {
  id: string;
  tool: "pin" | "pen" | "highlight" | "arrow" | "rectangle";
  colour: string;
  width: number;
  points: ReviewPoint[];
};
export type ReviewTarget =
  { kind: "frame" } | { kind: "clip"; clipId: string; sourceTime: number };
export type ReviewCapture = {
  id: string;
  projectId: string;
  revision: number;
  time: number;
  width: number;
  height: number;
  quality: "preview";
  createdAt: string;
  /** "composed": drawn in the background by the export engine; absent: captured from the editor. */
  renderer?: "editor" | "composed";
};
export type ReviewStatus = "open" | "prepared" | "needs-review" | "accepted" | "resolved";
export const reviewDone = (n: ReviewNote) => n.status === "accepted" || n.status === "resolved";
export type ReviewNote = {
  id: string;
  version: number;
  text: string;
  time: number;
  end?: number;
  target: ReviewTarget;
  marks: ReviewMark[];
  evidence: ReviewCapture;
  reference?: string;
  status: ReviewStatus;
  current: {
    time: number;
    clipId?: string;
    issue?: "target-missing" | "content-changed";
  };
  result?: ReviewCapture;
  /** Earlier results for this note, oldest first; `result` is always the latest. */
  results?: ReviewCapture[];
  /** The video changed after this note's result or approval; it keeps its status until the user acts. */
  stale?: boolean;
  /** The agent's answer for this note: fixed, blocked (with a reason) or still open. */
  report?: ReviewReport;
  versions?: Pick<
    ReviewNote,
    "version" | "text" | "time" | "end" | "target" | "evidence" | "reference"
  >[];
  history: { revision: number; action: string; text?: string }[];
};
/** Reopening changes the instructions without replacing the image or edit version.
 * Match both ways so undoing a request also invalidates a brief containing it. */
export function matchesReviewBrief(sent: ReviewNote, current: ReviewNote) {
  if (sent.id !== current.id || sent.evidence.id !== current.evidence.id || sent.version !== current.version)
    return false;
  const previous = sent.history.findLast(h => h.action === "open");
  const latest = current.history.findLast(h => h.action === "open");
  return previous?.revision === latest?.revision && previous?.text === latest?.text;
}

// Direct reports are still supported for feedback that never had a brief.
// Once handed off, an agent must identify the instructions it is answering.
export function requiresReviewPacket(note: ReviewNote) {
  return note.status === "prepared" || note.history.some(h => h.action === "prepared");
}

export type ReviewReport = {
  outcome: "addressed" | "blocked" | "open";
  reason?: string;
  by?: string;
  at: string;
  revision: number;
};
export type ReviewCommand =
  | { type: "reviewDeleteComment"; id:string }
  | { type: "reviewBatch"; notes: ReviewNote[] }
  | { type: "reviewDelete"; notes: { id: string; version: number }[] }
  | { type: "reviewSave"; note: ReviewNote }
  | {
      type: "reviewStatus";
      ids: string[];
      status: ReviewStatus;
      text?: string;
      result?: ReviewCapture;
      report?: Omit<ReviewReport, "revision">;
    };
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
const time = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) >= 0;
export const reviewId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
export function validateCapture(c: ReviewCapture) {
  check(
    c &&
      reviewId(c.id) &&
      reviewId(c.projectId) &&
      time(c.revision) &&
      time(c.time),
    "Invalid review capture",
  );
  check(
    Number.isInteger(c.width) &&
      Number.isInteger(c.height) &&
      c.width > 0 &&
      c.height > 0 &&
      c.width <= 16384 &&
      c.height <= 16384 &&
      c.quality === "preview" &&
      typeof c.createdAt === "string",
    "Invalid review image dimensions",
  );
}
function validateReport(r: Omit<ReviewReport, "revision"> & { revision?: number }) {
  check(
    ["addressed", "blocked", "open"].includes(r.outcome) &&
      (r.reason === undefined || (typeof r.reason === "string" && r.reason.length <= 500)) &&
      (r.by === undefined || (typeof r.by === "string" && r.by.length <= 80)) &&
      typeof r.at === "string" &&
      (r.revision === undefined || Number.isSafeInteger(r.revision)),
    "Invalid review report",
  );
  check(r.outcome !== "blocked" || !!r.reason?.trim(), "Say why a note is blocked");
}
export function validateMarks(marks: ReviewMark[]) {
  check(Array.isArray(marks) && marks.length <= 500, "Too many drawing marks");
  check(
    new Set(marks.map((m) => m.id)).size === marks.length,
    "Duplicate drawing mark",
  );
  let count = 0;
  for (const m of marks) {
    check(
      reviewId(m.id) &&
        ["pin", "pen", "highlight", "arrow", "rectangle"].includes(m.tool),
      "Invalid drawing tool",
    );
    check(
      /^#[0-9a-fA-F]{6}$/.test(m.colour) &&
        Number.isFinite(m.width) &&
        m.width >= 1 &&
        m.width <= 30,
      "Invalid drawing style",
    );
    check(
      Array.isArray(m.points) &&
        m.points.length >= 1 &&
        m.points.length <= 10000,
      "Invalid stroke",
    );
    count += m.points.length;
    check(count <= 50000, "Drawing is too large");
    check(
      m.points.every(
        (p) =>
          p && [p.x, p.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
      ),
      "Drawing must stay inside the picture",
    );
  }
}
export function validateReview(note: ReviewNote, p: Project) {
  check(
    note &&
      reviewId(note.id) &&
      Number.isSafeInteger(note.version) &&
      note.version > 0,
    "Invalid review note",
  );
  check(
    typeof note.text === "string" &&
      !!note.text.trim() &&
      note.text.length <= 10000,
    "Enter feedback (up to 10,000 characters)",
  );
  check(
    time(note.time) &&
      (note.end === undefined || (time(note.end) && note.end > note.time)),
    "Invalid feedback time range",
  );
  validateCapture(note.evidence);
  check(
    note.evidence.projectId === p.id && note.evidence.time === note.time,
    "Review evidence belongs to another frame or project",
  );
  check(
    note.target?.kind === "frame" ||
      (note.target?.kind === "clip" &&
        reviewId(note.target.clipId) &&
        time(note.target.sourceTime)),
    "Invalid review target",
  );
  check(
    note.reference === undefined || reviewId(note.reference),
    "Invalid reference",
  );
  validateMarks(note.marks);
  check(
    ["open", "prepared", "needs-review", "accepted", "resolved"].includes(note.status),
    "Invalid review status",
  );
  check(
    note.current &&
      time(note.current.time) &&
      (note.current.clipId === undefined || reviewId(note.current.clipId)) &&
      [undefined, "target-missing", "content-changed"].includes(
        note.current.issue,
      ),
    "Invalid current review location",
  );
  check(
    Array.isArray(note.history) &&
      note.history.length <= 1000 &&
      note.history.every(
        (h) =>
          time(h.revision) &&
          typeof h.action === "string" &&
          h.action.length < 100 &&
          (h.text === undefined ||
            (typeof h.text === "string" && h.text.length <= 10000)),
      ),
    "Invalid review history",
  );
  if (note.versions) {
    check(
      Array.isArray(note.versions) && note.versions.length <= 500,
      "Too many feedback versions",
    );
    for (const v of note.versions) {
      validateCapture(v.evidence);
      check(
        Number.isSafeInteger(v.version) &&
          v.version > 0 &&
          v.version < note.version &&
          v.evidence.projectId === p.id &&
          time(v.time) &&
          typeof v.text === "string" &&
          v.text.length <= 10000,
        "Invalid earlier feedback version",
      );
    }
  }
  for (const r of note.results ?? []) {
    validateCapture(r);
    check(r.projectId === p.id, "Result belongs to another project");
  }
  check(note.stale === undefined || typeof note.stale === "boolean", "Invalid review change flag");
  if (note.report) validateReport(note.report);
  if (note.result) {
    validateCapture(note.result);
    check(note.result.projectId === p.id, "Result belongs to another project");
  }
}
export function applyReview(p: Project, command: ReviewCommand) {
  p.reviews ??= [];
  if (command.type === "reviewDeleteComment") {
    check(p.comments.some(c => c.id === command.id), "Earlier note not found");
    p.comments = p.comments.filter(c => c.id !== command.id);
    return;
  }
  if (command.type === "reviewBatch") {
    const { notes } = command;
    check(Array.isArray(notes) && notes.length > 0 && notes.length <= 100 &&
      new Set(notes.map(n => n.id)).size === notes.length, "Save up to 100 distinct notes");
    for (const note of notes) {
      check(note.version === 1 && note.evidence.revision === p.revision, "Refresh the review pass first");
      applyReview(p, {type:"reviewSave", note});
    }
    return;
  }
  if (command.type === "reviewDelete") {
    const { notes } = command;
    check(Array.isArray(notes) && notes.length > 0 && notes.length <= 100, "Select up to 100 notes");
    const ids = new Set(notes.map(n => n.id));
    check(ids.size === notes.length, "Select each note once");
    for (const { id, version } of notes)
      check(reviewId(id) && Number.isSafeInteger(version) && p.reviews.some(n => n.id === id && n.version === version),
        "Feedback changed. Reload the notes before deleting.");
    // Keep evidence on disk. Undo and immutable handoff packets still refer to it.
    p.reviews = p.reviews.filter(n => !ids.has(n.id));
    return;
  }
  if (command.type === "reviewSave") {
    const next = structuredClone(command.note);
    const old = p.reviews.find((n) => n.id === next.id);
    check(
      next.version === (old?.version ?? 0) + 1,
      "Feedback changed. Reload the note before saving.",
    );
    check(
      next.evidence.revision <= p.revision,
      "Evidence is from a future revision",
    );
    if (
      next.target.kind === "clip" &&
      !(
        old?.current.issue === "target-missing" &&
        JSON.stringify(old.target) === JSON.stringify(next.target) &&
        JSON.stringify(old.current) === JSON.stringify(next.current)
      )
    ) {
      const target = next.target,
        clip = p.clips.find(
          (c) => c.id === (next.current.clipId || target.clipId),
        );
      check(
        clip &&
          target.sourceTime >= clip.in &&
          target.sourceTime <
            clip.in + Math.round(clip.duration * (clip.speed ?? 1)),
        "Choose an existing clip at this source time",
      );
      check(
        next.current.time ===
          clip.start +
            Math.round((target.sourceTime - clip.in) / (clip.speed ?? 1)),
        "Review target time does not match the clip",
      );
    }
    next.versions = [
      ...(old?.versions ?? []),
      ...(old
        ? [
            {
              version: old.version,
              text: old.text,
              time: old.time,
              end: old.end,
              target: old.target,
              evidence: old.evidence,
              reference: old.reference,
            },
          ]
        : []),
    ];
    delete next.result;
    delete next.stale;
    delete next.report;
    next.status = "open";
    next.history = [
      ...(old?.history ?? []),
      { revision: p.revision + 1, action: old ? "updated" : "created" },
    ];
    // Evidence replacement is a new version; existing prepared packets stay immutable.
    validateReview(next, p);
    if (old) p.reviews[p.reviews.indexOf(old)] = next;
    else p.reviews.push(next);
  } else {
    check(
      Array.isArray(command.ids) &&
        command.ids.length > 0 &&
        command.ids.length <= 100 && new Set(command.ids).size === command.ids.length,
      "Select feedback notes",
    );
    check(
      ["open", "prepared", "needs-review", "accepted", "resolved"].includes(command.status),
      "Invalid review status",
    );
    if (command.report) validateReport(command.report);
    for (const id of new Set(command.ids)) {
      const n = p.reviews.find((n) => n.id === id);
      check(n, "Review note not found");
      if (reviewDone(n)) check(command.status === "open" && !command.report, "Reopen a done note first");
      if (command.status === "accepted")
        check(
          n.status === "needs-review" && n.result && !n.stale && !n.current.issue && n.result.time === n.current.time,
          "Compare a current result before accepting",
        );
      if (command.status === "needs-review") {
        check(
          command.result &&
            command.result.revision === p.revision &&
            command.result.time === n.current.time &&
            n.current.issue !== "target-missing",
          "Capture the matching current result first",
        );
        if (n.result) n.results = [...(n.results ?? []), n.result].slice(-10);
        n.result = command.result;
        n.current.issue = undefined;
        delete n.stale;
      }
      if (command.status === "open" || command.status === "resolved") delete n.stale;
      if (command.status === "open" && !command.report) delete n.report;
      if (command.report) n.report = { ...command.report, revision: p.revision + 1 };
      n.status = command.status;
      n.history.push({
        revision: p.revision + 1,
        action: command.status,
        ...(command.text ? { text: command.text } : {}),
      });
    }
  }
}
// Compare the composition over the *current* anchor range. Global settings and
// timing curves with influence outside a single clip are conservative.
const globalLook = (p: Project) => JSON.stringify([
  p.canvas, p.layoutStyle, p.zoomStyle, p.zooms, p.cursorStyle, p.captionsEnabled,
  p.transcript, p.scenes, p.takes, p.layouts, p.assets,
]);
function localLook(p: Project, start: number, end: number) {
  const overlaps = (item: {start:number;duration:number}) =>
    item.start < end && item.start + item.duration > start;
  const clips = p.clips.filter(overlaps);
  const tracks = new Set(clips.map(c => c.trackId));
  const motions = new Set(clips.map(c => c.motionId));
  return JSON.stringify([clips, p.tracks.filter(t => tracks.has(t.id)), p.captions?.filter(overlaps),
    p.motions.filter(m=>motions.has(m.id)).map(m=>[m.id,m.revision,m.duration,m.parameters])]);
}
export function remapReviews(
  before: Project,
  after: Project,
  lineage: Map<string, string[]>,
  command: string,
) {
  // No review work on ordinary projects; never stringify embedded HTML for every edit.
  if (
    !after.reviews?.length ||
    command === "reviewDeleteComment" ||
    command === "reviewBatch" ||
    command === "reviewDelete" ||
    command === "reviewSave" ||
    command === "reviewStatus"
  )
    return;
  const globalChange = globalLook(before) !== globalLook(after) ||
    before.motions.some(m => {
      const next = after.motions.find(n => n.id === m.id);
      return next && next.revision === m.revision && m.source !== next.source;
    });
  for (const note of after.reviews ?? []) {
    const start = note.current.time;
    const end = start + (note.end === undefined ? 1 : note.end - note.time);
    if (!globalChange && localLook(before, start, end) === localLook(after, start, end)) continue;
    note.current.issue = "content-changed";
    if (note.target.kind === "clip") {
      const target = note.target;
      const old = before.clips.find(
        (c) => c.id === (note.current.clipId || target.clipId),
      );
      const contains = (c: Clip) =>
        target.sourceTime >= c.in &&
        target.sourceTime < c.in + Math.round(c.duration * (c.speed ?? 1));
      let choices = after.clips.filter(
        (c) => c.id === (note.current.clipId || target.clipId) && contains(c),
      );
      if (
        !choices.length &&
        old &&
        ["split", "cutRange", "cutWords", "join"].includes(command)
      ) {
        const ids = lineage.get(old.id);
        choices = after.clips.filter(
          (c) =>
            (ids
              ? ids.includes(c.id)
              : !before.clips.some((b) => b.id === c.id)) &&
            c.assetId === old.assetId &&
            c.motionId === old.motionId &&
            c.trackId === old.trackId &&
            c.instanceId === old.instanceId &&
            contains(c),
        );
      }
      if (choices.length === 1) {
        const c = choices[0];
        note.current.clipId = c.id;
        note.current.time =
          c.start + Math.round((target.sourceTime - c.in) / (c.speed ?? 1));
      } else note.current.issue = "target-missing";
    } else if (
      note.current.time >=
      Math.max(0, ...after.clips.map((c) => c.start + c.duration))
    )
      note.current.issue = "target-missing";
    // Ready and Done notes keep their status; only the user reopens them.
    if (note.status === "needs-review" || note.status === "accepted") note.stale = true;
  }
}

/** The same SVG geometry drives interactive drawing and persisted marked images. */
export function marksSVG(marks: ReviewMark[], width: number, height: number) {
  validateMarks(marks);
  return marks
    .map((m) => {
      const pts = m.points.map((p) => ({ x: p.x * width, y: p.y * height }));
      const a = pts[0],
        b = pts.at(-1)!;
      const stroke = (m.width * Math.min(width, height)) / 600;
      const style = `stroke="${m.colour}" stroke-width="${stroke}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
      if (m.tool === "pin")
        return `<circle cx="${a.x}" cy="${a.y}" r="${Math.max(5, stroke * 2)}" fill="${m.colour}" stroke="#171717" stroke-width="2"/>`;
      if (m.tool === "rectangle")
        return `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(a.x - b.x)}" height="${Math.abs(a.y - b.y)}" ${style}/>`;
      const line = `<polyline points="${pts.map((p) => `${p.x},${p.y}`).join(" ")}" ${style} ${m.tool === "highlight" ? 'opacity="0.35"' : ""}/>`;
      if (m.tool !== "arrow") return line;
      const theta = Math.atan2(b.y - a.y, b.x - a.x),
        len = Math.max(stroke * 4, 10);
      return (
        line +
        `<path d="M ${b.x - len * Math.cos(theta - 0.5)} ${b.y - len * Math.sin(theta - 0.5)} L ${b.x} ${b.y} L ${b.x - len * Math.cos(theta + 0.5)} ${b.y - len * Math.sin(theta + 0.5)}" ${style}/>`
      );
    })
    .join("");
}
