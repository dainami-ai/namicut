import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { atomic, confined, type ProjectStore } from "./store";
import { uid, duration, type Project } from "./index";
import {
  marksSVG,
  matchesReviewBrief,
  requiresReviewPacket,
  reviewId,
  validateReview,
  type ReviewCapture,
  type ReviewNote,
} from "./review";

export async function reviewDirectory(
  root: string,
  id: string,
  create = false,
) {
  if (!reviewId(id)) throw new Error("Invalid review ID");
  const base = path.join(root, "review");
  if (create) await fs.mkdir(base, { recursive: true });
  await confined(root, base);
  const dir = path.join(base, id);
  if (create) await fs.mkdir(dir, { recursive: true });
  return confined(root, dir);
}
export async function writeCapture(
  root: string,
  p: Project,
  time: number,
  png: Buffer,
  renderer?: ReviewCapture["renderer"],
): Promise<ReviewCapture> {
  const meta = await sharp(png, { limitInputPixels: 40_000_000 }).metadata();
  const capture: ReviewCapture = {
    id: uid(),
    projectId: p.id,
    revision: p.revision,
    time,
    width: meta.width!,
    height: meta.height!,
    quality: "preview",
    createdAt: new Date().toISOString(),
    ...(renderer ? { renderer } : {}),
  };
  const dir = await reviewDirectory(root, capture.id, true);
  await fs.writeFile(path.join(dir, "clean.png"), png, { flag: "wx" });
  await atomic(path.join(dir, "capture.json"), capture);
  return capture;
}
export async function readCapture(
  root: string,
  id: string,
): Promise<ReviewCapture> {
  const dir = await reviewDirectory(root, id);
  return JSON.parse(
    await fs.readFile(
      await confined(dir, path.join(dir, "capture.json")),
      "utf8",
    ),
  );
}
export async function evidenceImage(
  root: string,
  id: string,
  kind: string,
): Promise<Buffer> {
  if (!["clean", "marked", "crop", "reference"].includes(kind))
    throw new Error("Unknown review image");
  const dir = await reviewDirectory(root, id);
  const file = await confined(dir, path.join(dir, kind + ".png"));
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 25_000_000)
    throw new Error("Review image exceeds the size limit");
  return fs.readFile(file);
}
export async function saveReview(store: ProjectStore, note: ReviewNote, revision: number) {
  const p = store.snapshot(), directory = store.directory;
  if (!p) throw Error("Open a project first");
  const saved = await prepareNote(p, directory, note, revision);
  return store.commit({type:"reviewSave", note:saved}, revision, {projectId:p.id, directory});
}

export async function saveReviewBatch(store: ProjectStore, notes: ReviewNote[], revision: number) {
  const p = store.snapshot(), directory = store.directory;
  if (!p || p.revision !== revision) throw Error("Project changed. Review the timestamps again.");
  if (!Array.isArray(notes) || !notes.length || notes.length > 100) throw Error("Choose up to 100 notes");
  const saved: ReviewNote[] = [];
  for (const n of notes) saved.push(await prepareNote(p, directory, n, revision));
  return store.commit({type:"reviewBatch", notes:saved}, revision, {projectId:p.id, directory});
}

async function prepareNote(p: Project, root: string, note: ReviewNote, revision: number) {
  if (!p || p.revision !== revision)
    throw new Error(
      "Project changed. Keep this draft and capture the current frame again.",
    );
  const old = p.reviews?.find((n) => n.id === note.id);
  validateReview(note, p);
  if (
    p.clips.length &&
    old?.evidence.id !== note.evidence.id &&
    (note.time >= duration(p) ||
      (note.end !== undefined && note.end > duration(p)))
  )
    throw new Error("Choose a feedback frame and range inside the timeline");
  const capture = await readCapture(root, note.evidence.id);
  if (JSON.stringify(capture) !== JSON.stringify(note.evidence))
    throw new Error("Evidence metadata does not match the saved capture");
  if (old?.evidence.id === capture.id) {
    if (JSON.stringify(old.target) !== JSON.stringify(note.target))
      throw new Error(
        "Capture the current playhead frame before changing a saved note's target",
      );
    note = { ...note, current: structuredClone(old.current) };
  }
  if (capture.revision !== revision && old?.evidence.id !== capture.id)
    throw new Error(
      "Project changed after capture. Capture the current frame again.",
    );
  if (note.reference) await evidenceImage(root, note.reference, "reference");
  // Every note version owns its marked image; editing cannot overwrite packet evidence.
  const newId = uid(),
    dir = await reviewDirectory(root, newId, true);
  const clean = await evidenceImage(root, capture.id, "clean");
  const nextCapture = { ...capture, id: newId };
  await fs.writeFile(path.join(dir, "clean.png"), clean, { flag: "wx" });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${capture.width}" height="${capture.height}">${marksSVG(note.marks, capture.width, capture.height)}</svg>`;
  const marked = await sharp(clean)
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  await fs.writeFile(path.join(dir, "marked.png"), marked, { flag: "wx" });
  const pts = note.marks.flatMap((m) => m.points);
  if (pts.length) {
    const pad = Math.max(24, ...note.marks.map((m) => m.width * 3)) / 600;
    const x = Math.max(0, Math.min(...pts.map((p) => p.x)) - pad),
      y = Math.max(0, Math.min(...pts.map((p) => p.y)) - pad);
    const right = Math.min(1, Math.max(...pts.map((p) => p.x)) + pad),
      bottom = Math.min(1, Math.max(...pts.map((p) => p.y)) + pad);
    const left = Math.floor(x * capture.width),
      top = Math.floor(y * capture.height);
    await sharp(marked)
      .extract({
        left,
        top,
        width: Math.max(1, Math.ceil(right * capture.width) - left),
        height: Math.max(1, Math.ceil(bottom * capture.height) - top),
      })
      .png()
      .toFile(path.join(dir, "crop.png"));
  }
  await atomic(path.join(dir, "capture.json"), nextCapture);
  return { ...note, evidence: nextCapture };
}
export async function importReviewReference(root: string, input: string) {
  if ((await fs.stat(input)).size > 25_000_000)
    throw new Error("Choose an image smaller than 25 MB");
  const id = uid(),
    dir = await reviewDirectory(root, id, true);
  await sharp(input, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({
      width: 2048,
      height: 2048,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png()
    .toFile(path.join(dir, "reference.png"));
  return id;
}
export type ReviewPacket = {
  id: string;
  projectId: string;
  projectRevision: number;
  createdAt: string;
  notes: ReviewNote[];
  context: {
    noteId: string;
    clips: Project["clips"];
    transcript: Project["transcript"];
  }[];
};
export async function prepareReviewPacket(
  store: ProjectStore,
  ids: string[],
  revision: number,
) {
  const p = store.snapshot(),
    root = store.directory;
  if (!p || p.revision !== revision)
    throw new Error("Project changed. Refresh before preparing feedback.");
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length
  )
    throw new Error("Select up to 100 notes");
  const notes = ids.map((id) => {
    const n = p.reviews?.find((n) => n.id === id);
    if (!n) throw new Error("Review note not found");
    return n;
  });
  for (const note of notes) {
    if (note.status === "accepted" || note.status === "resolved")
      throw new Error("A done note can't be sent again. Reopen it first.");
    if (note.current.issue === "target-missing")
      throw new Error("Remap missing targets before preparing feedback");
    await evidenceImage(root, note.evidence.id, "clean");
    await evidenceImage(root, note.evidence.id, "marked");
  }
  const packet: ReviewPacket = {
    id: uid(),
    projectId: p.id,
    projectRevision: p.revision,
    createdAt: new Date().toISOString(),
    notes,
    context: notes.map((n) => {
      const start = Math.max(0, n.current.time - 2_000_000),
        end =
          n.current.time +
          (n.end === undefined ? 1 : n.end - n.time) +
          2_000_000;
      const clips = p.clips.filter(
        (c) => c.start < end && c.start + c.duration > start,
      );
      const transcript = p.transcript
        .filter((w) =>
          clips.some(
            (c) =>
              c.assetId === w.assetId &&
              w.end > c.in + Math.max(0, start - c.start) * (c.speed ?? 1) &&
              w.start <
                c.in + Math.min(c.duration, end - c.start) * (c.speed ?? 1),
          ),
        )
        .slice(0, 200);
      return { noteId: n.id, clips, transcript };
    }),
  };
  const dir = await reviewDirectory(root, packet.id, true);
  // Self-contained manual handoff, with exact same bytes as connected retrieval.
  for (const n of notes) {
    for (const kind of ["clean", "marked", ...(n.marks.length ? ["crop"] : [])])
      await fs.writeFile(
        path.join(dir, `${n.id}-${kind}.png`),
        await evidenceImage(root, n.evidence.id, kind),
        { flag: "wx" },
      );
    if (n.reference)
      await fs.writeFile(
        path.join(dir, `${n.id}-reference.png`),
        await evidenceImage(root, n.reference, "reference"),
        { flag: "wx" },
      );
  }
  const brief = packetBrief(packet);
  await fs.writeFile(path.join(dir, "brief.txt"), brief, { flag: "wx" });
  await atomic(path.join(dir, "packet.json"), packet);
  await store.commit(
    { type: "reviewStatus", ids, status: "prepared" },
    revision,
    { projectId: p.id, directory: root },
  );
  return { packet, brief, directory: dir };
}
export function packetBrief(p: ReviewPacket) {
  return `NamiCut review packet ${p.id}\nProject ${p.projectId}, revision ${p.projectRevision}. Read current editor_state before editing.\nRetrieve editor_review_packet and editor_review_image for each note (clean and marked, plus crop/reference when present). Text alone does not include the images. With manual handoff, attach the PNG files from this packet folder.\n\n${p.notes
    .map(
      (n) =>
        `Note ${n.id} v${n.version}\nTime: ${n.time} microseconds${n.end ? ` to ${n.end}` : ""}; current location ${n.current.time}. Target: ${n.target.kind === "frame" ? "Whole frame" : `clip ${n.current.clipId || n.target.clipId}`}. Evidence revision: ${n.evidence.revision}.${n.current.issue ? " Content changed since capture." : ""}\nInstruction: ${n.text}${n.history
          .filter((h) => h.text)
          .map((h) => `\nFollow-up (r${h.revision}): ${h.text}`)
          .join("")}`,
    )
    .join(
      "\n\n",
    )}\n\nMake editable changes through revision-checked NamiCut commands. Read the latest revision and use editor_review_report with packetId ${p.id} and one outcome per note (addressed, blocked with a reason, or open). Addressed notes get a result frame automatically. Only the user may approve.\n`;
}
export async function readPacket(
  root: string,
  id: string,
  projectId: string,
): Promise<ReviewPacket> {
  const dir = await reviewDirectory(root, id);
  const p = JSON.parse(
    await fs.readFile(
      await confined(dir, path.join(dir, "packet.json")),
      "utf8",
    ),
  );
  if (p.id !== id || p.projectId !== projectId || !Array.isArray(p.notes))
    throw new Error("Packet does not belong to the current project");
  return p;
}

// Both ways an agent can mark a result Ready must answer the current instructions.
export async function checkReviewBrief(root: string, project: Project, packetId: string | undefined, ids: string[]) {
  const packet = packetId ? await readPacket(root, packetId, project.id) : undefined;
  for (const id of ids) {
    const note = project.reviews?.find(n => n.id === id);
    if (!note) throw new Error("Review note not found: " + id);
    if (!packet) {
      if (requiresReviewPacket(note))
        throw new Error("Include the current packet ID when reporting on prepared feedback.");
      continue;
    }
    const sent = packet.notes.find(n => n.id === id);
    if (!sent || !matchesReviewBrief(sent, note))
      throw new Error("Feedback changed or is not in that packet. Request the current notes.");
  }
}
