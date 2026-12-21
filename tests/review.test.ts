import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  apply,
  createProject,
  validate,
  type Project,
} from "../packages/project-core/index";
import {
  type ReviewNote,
  marksSVG,
  validateMarks,
} from "../packages/project-core/review";
import { ProjectStore } from "../packages/project-core/store";
import {
  writeCapture,
  saveReview,
  prepareReviewPacket,
  checkReviewBrief,
  readPacket,
  evidenceImage,
  reviewDirectory,
  importReviewReference,
} from "../packages/project-core/review-files";
function fixture() {
  return apply(
    createProject("Review"),
    {
      type: "import",
      assets: [
        {
          id: "source",
          name: "Source",
          path: "media/source.mp4",
          kind: "video",
          duration: 10_000_000,
          width: 1920,
          height: 1080,
          hasAudio: false,
        },
      ],
    },
    0,
  );
}
function note(p: Project): ReviewNote {
  return {
    id: "note-1",
    version: 1,
    text: "Make the phone gold",
    time: 4_000_000,
    target: { kind: "frame" },
    marks: [
      {
        id: "mark-1",
        tool: "rectangle",
        colour: "#ed756b",
        width: 4,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.6, y: 0.8 },
        ],
      },
    ],
    evidence: {
      id: "capture-1",
      projectId: p.id,
      revision: p.revision,
      time: 4_000_000,
      width: 640,
      height: 360,
      quality: "preview",
      createdAt: new Date().toISOString(),
    },
    current: { time: 4_000_000 },
    status: "open",
    history: [],
  };
}
test("whole-frame review retains original evidence/time after a ripple cut; legacy comments keep prior behaviour", () => {
  let p = fixture();
  p = apply(p, { type: "reviewSave", note: note(p) }, p.revision);
  p = apply(
    p,
    { type: "comment", comment: { text: "legacy", time: 4_000_000 } },
    p.revision,
  );
  const original = structuredClone(p.reviews![0].evidence);
  p = apply(
    p,
    { type: "cutRange", start: 0, end: 1_000_000, ripple: true },
    p.revision,
  );
  assert.equal(p.reviews![0].time, 4_000_000);
  assert.equal(p.reviews![0].current.time, 4_000_000);
  assert.deepEqual(p.reviews![0].evidence, original);
  assert.equal(p.reviews![0].current.issue, "content-changed");
  assert.equal(p.comments[0].time, 3_000_000);
});
test("explicit clip target follows split, move and speed; deletion never follows a duplicate", () => {
  let p = fixture();
  const n = note(p),
    c = p.clips[0];
  n.target = { kind: "clip", clipId: c.id, sourceTime: n.time };
  n.current.clipId = c.id;
  p = apply(p, { type: "reviewSave", note: n }, p.revision);
  p = apply(p, { type: "split", id: c.id, at: 3_000_000 }, p.revision);
  const id = p.reviews![0].current.clipId!;
  assert.notEqual(id, c.id);
  assert.equal(p.reviews![0].current.time, 4_000_000);
  p = apply(p, { type: "patch", id, value: { start: 5_000_000 } }, p.revision);
  assert.equal(p.reviews![0].current.time, 6_000_000);
  p = apply(p, { type: "speed", id, speed: 2 }, p.revision);
  assert.equal(p.reviews![0].current.time, 5_500_000);
  p = apply(p, { type: "duplicate", id }, p.revision);
  p = apply(p, { type: "remove", id }, p.revision);
  assert.equal(p.reviews![0].current.issue, "target-missing");
  assert.equal(p.reviews![0].time, 4_000_000);
});
test("a clip note follows Join onto the merged clip", () => {
  let p = fixture();
  const c = p.clips[0];
  p = apply(p, { type: "split", id: c.id, at: 3_000_000 }, p.revision);
  const right = p.clips.find((x) => x.id !== c.id && x.assetId === c.assetId && x.trackId === c.trackId)!;
  const n = note(p);
  n.target = { kind: "clip", clipId: right.id, sourceTime: n.time };
  n.current.clipId = right.id;
  p = apply(p, { type: "reviewSave", note: n }, p.revision);
  p = apply(p, { type: "join", id: c.id }, p.revision);
  assert.equal(p.reviews![0].current.clipId, c.id);
  assert.equal(p.reviews![0].current.time, 4_000_000);
  assert.notEqual(p.reviews![0].current.issue, "target-missing");
});
test("review validation rejects bad drawings, time ranges and stale note versions", () => {
  const p = fixture(),
    n = note(p);
  assert.throws(() =>
    validateMarks([{ ...n.marks[0], colour: 'red" onload="alert(1)' }]),
  );
  assert.throws(() =>
    validateMarks([{ ...n.marks[0], points: [{ x: 2, y: 0 }] }]),
  );
  assert.throws(() =>
    apply(p, { type: "reviewSave", note: { ...n, end: 1 } }, p.revision),
  );
  const q = apply(p, { type: "reviewSave", note: n }, p.revision);
  assert.throws(
    () => apply(q, { type: "reviewSave", note: n }, q.revision),
    /Feedback changed/,
  );
  assert.throws(
    () => apply(q, { type: "reviewSave", note: { ...n, version: 2 } }, 0),
    /Project changed/,
  );
  const svg = marksSVG(n.marks, 640, 360);
  assert.match(svg, /<rect/);
  assert.doesNotMatch(svg, /script/);
});
test("only a matching current result may be accepted; later edits keep Done and Ready notes but flag them", () => {
  let p = fixture();
  p = apply(p, { type: "reviewSave", note: note(p) }, p.revision);
  assert.throws(
    () =>
      apply(
        p,
        { type: "reviewStatus", ids: ["note-1"], status: "accepted" },
        p.revision,
      ),
    /Compare/,
  );
  const result = (revision: number, id = "result") => ({
    ...p.reviews![0].evidence,
    id,
    revision,
  });
  p = apply(
    p,
    { type: "reviewStatus", ids: ["note-1"], status: "needs-review", result: result(p.revision) },
    p.revision,
  );
  p = apply(
    p,
    { type: "reviewStatus", ids: ["note-1"], status: "accepted" },
    p.revision,
  );
  assert.equal(p.reviews![0].status, "accepted");
  p = apply(
    p,
    { type: "canvas", value: { background: "#112233" } },
    p.revision,
  );
  // Done stays Done until the user reopens it; it is only flagged as changed.
  assert.equal(p.reviews![0].status, "accepted");
  assert.equal(p.reviews![0].stale, true);
  assert.equal(p.reviews![0].current.issue, "content-changed");
  validate(p);
  p = apply(p, { type: "reviewStatus", ids: ["note-1"], status: "open" }, p.revision);
  assert.equal(p.reviews![0].stale, undefined, "reopening clears the flag");
  // A Ready result stays Ready after an edit, but must be redrawn before approval.
  p = apply(p, { type: "reviewStatus", ids: ["note-1"], status: "needs-review", result: result(p.revision, "second") }, p.revision);
  p = apply(p, { type: "canvas", value: { background: "#223344" } }, p.revision);
  assert.equal(p.reviews![0].status, "needs-review");
  assert.equal(p.reviews![0].stale, true);
  assert.throws(() => apply(p, { type: "reviewStatus", ids: ["note-1"], status: "accepted" }, p.revision), /Compare/);
  p = apply(p, { type: "reviewStatus", ids: ["note-1"], status: "needs-review", result: result(p.revision, "third") }, p.revision);
  assert.equal(p.reviews![0].stale, undefined);
  assert.deepEqual(p.reviews![0].results!.map((r) => r.id), ["result", "second"], "earlier results are kept");
  assert.equal(p.reviews![0].result!.id, "third");
  p = apply(p, { type: "reviewStatus", ids: ["note-1"], status: "accepted" }, p.revision);
  assert.equal(p.reviews![0].status, "accepted");
  validate(p);
});
test("agents answer each note: blocked needs a reason; a new version of the note starts fresh", () => {
  let p = fixture();
  p = apply(p, { type: "reviewSave", note: note(p) }, p.revision);
  const at = "2026-11-23T10:00:00.000Z";
  assert.throws(
    () => apply(p, { type: "reviewStatus", ids: ["note-1"], status: "open", report: { outcome: "blocked", at, by: "Kimi" } }, p.revision),
    /Say why/,
  );
  assert.throws(
    () => apply(p, { type: "reviewStatus", ids: ["note-1"], status: "open", report: { outcome: "done" as any, at } }, p.revision),
    /Invalid review report/,
  );
  p = apply(
    p,
    { type: "reviewStatus", ids: ["note-1"], status: "open", report: { outcome: "blocked", reason: "I need the new end-card file.", by: "Kimi", at } },
    p.revision,
  );
  assert.deepEqual(p.reviews![0].report, { outcome: "blocked", reason: "I need the new end-card file.", by: "Kimi", at, revision: p.revision });
  assert.equal(p.reviews![0].status, "open");
  validate(p);
  p = apply(p, { type: "reviewSave", note: { ...structuredClone(p.reviews![0]), version: 2, text: "Use this file instead" } }, p.revision);
  assert.equal(p.reviews![0].report, undefined);
  assert.equal(p.reviews![0].status, "open");
});
test("persisted images and packet bytes survive reopening and editing; source and prior packet remain unchanged", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-review-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    await store.create("Evidence");
    const p = store.snapshot()!,
      png = await sharp({
        create: { width: 640, height: 360, channels: 3, background: "#243444" },
      })
        .png()
        .toBuffer();
    const input=path.join(root,"reference.png");await writeFile(input,png);
    const reference=await importReviewReference(store.directory,input);
    assert.deepEqual(await readFile(input),png);
    const cap = await writeCapture(store.directory, p, 4_000_000, png),
      n = { ...note(p), evidence: cap, reference };
    await saveReview(store, n, p.revision);
    const saved = store.project!.reviews![0];
    assert.notEqual(saved.evidence.id, cap.id);
    assert.deepEqual(
      await evidenceImage(store.directory, saved.evidence.id, "clean"),
      png,
    );
    const marked = await evidenceImage(
      store.directory,
      saved.evidence.id,
      "marked",
    );
    assert.notDeepEqual(marked, png);
    const packet = await prepareReviewPacket(
      store,
      [n.id],
      store.project!.revision,
    );
    assert.deepEqual(
      await readFile(path.join(packet.directory, n.id + "-marked.png")),
      marked,
    );
    assert.deepEqual(await readFile(path.join(packet.directory,n.id+"-reference.png")),await evidenceImage(store.directory,reference,"reference"));
    const checkAgentResult = (packetId?: string) =>
      checkReviewBrief(store.directory, store.snapshot()!, packetId, [n.id]);
    await checkAgentResult(packet.packet.id);
    await assert.rejects(checkAgentResult(), /packet ID/);
    // A Done note cannot be sent to an agent again until the user reopens it.
    const doneResult = await writeCapture(store.directory, store.snapshot()!, store.project!.reviews![0].current.time, png);
    await store.commit({ type: "reviewStatus", ids: [n.id], status: "needs-review", result: { ...doneResult, revision: store.project!.revision } }, store.project!.revision);
    await store.commit({ type: "reviewStatus", ids: [n.id], status: "accepted" }, store.project!.revision);
    await assert.rejects(prepareReviewPacket(store, [n.id], store.project!.revision), /Reopen it first/);
    await store.commit({ type: "reviewStatus", ids: [n.id], status: "open" }, store.project!.revision);
    // Neither a comparison frame nor a report can answer the previous instructions.
    await assert.rejects(checkAgentResult(packet.packet.id), /Feedback changed/);
    await assert.rejects(checkAgentResult(), /packet ID/);
    const current = await prepareReviewPacket(store, [n.id], store.project!.revision);
    await checkAgentResult(current.packet.id);
    await assert.rejects(checkAgentResult(packet.packet.id), /Feedback changed/);
    await saveReview(
      store,
      { ...saved, version: 2, text: "Gold, with a softer glow" },
      store.project!.revision,
    );
    assert.equal(
      store.project!.reviews![0].versions![0].evidence.id,
      saved.evidence.id,
    );
    const old = await readPacket(store.directory, packet.packet.id, p.id);
    assert.equal(old.notes[0].text, n.text);
    assert.deepEqual(
      await evidenceImage(store.directory, old.notes[0].evidence.id, "marked"),
      marked,
    );
    const reopened = new ProjectStore();
    await reopened.setWorkspace(root);
    await reopened.open(p.id);
    assert.equal(
      reopened.project!.reviews![0].text,
      "Gold, with a softer glow",
    );
    await assert.rejects(evidenceImage(store.directory, "../escape", "clean"));
    await assert.rejects(
      evidenceImage(
        store.directory,
        saved.evidence.id,
        "../../project.nami.json",
      ),
    );
    const malicious = path.join(store.directory, "review", "outside");
    await symlink(root, malicious);
    await assert.rejects(reviewDirectory(store.directory, "outside"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("failed or stale evidence save leaves project revision and history unchanged", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-review-fail-"));
  try {
    const s = new ProjectStore();
    await s.setWorkspace(root);
    await s.create("Failures");
    const before = s.snapshot()!,
      file = path.join(s.directory, "project.nami.json"),
      bytes = await readFile(file, "utf8");
    await assert.rejects(saveReview(s, note(before), before.revision));
    assert.deepEqual(s.snapshot(), before);
    assert.equal(await readFile(file, "utf8"), bytes);
    assert.equal(s.past.length, 0);
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "black" },
    })
      .png()
      .toBuffer();
    const cap = await writeCapture(s.directory, before, 4_000_000, png);
    await s.commit({ type: "rename", name: "Changed" }, before.revision);
    await assert.rejects(
      saveReview(s, { ...note(before), evidence: cap }, s.project!.revision),
      /changed after capture/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("atomic persistence failure never publishes a review change", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-review-write-fail-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    await store.create("Write failure");
    const before = store.snapshot()!,
      file = path.join(store.directory, "project.nami.json"),
      bytes = await readFile(file, "utf8");
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "black" },
    })
      .png()
      .toBuffer();
    const capture = await writeCapture(store.directory, before, 4_000_000, png);
    let notifications = 0;
    store.onChange = () => notifications++;
    store.session!.persist = async () => {
      throw new Error("Simulated disk failure");
    };
    await assert.rejects(
      saveReview(
        store,
        { ...note(before), evidence: capture },
        before.revision,
      ),
      /disk failure/,
    );
    assert.deepEqual(store.snapshot(), before);
    assert.equal(store.past.length, 0);
    assert.equal(notifications, 0);
    assert.equal(await readFile(file, "utf8"), bytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an edit outside a result's range preserves approval eligibility", () => {
  let p = fixture();
  const clip = p.clips[0];
  p = apply(p, {type:"split",id:clip.id,at:7_000_000},p.revision);
  p = apply(p, {type:"reviewSave",note:note(p)},p.revision);
  const ids = ["note-1"];
  p = apply(p, {type:"reviewStatus",ids,status:"needs-review",
    result:{...note(p).evidence,id:"after"}},p.revision);
  const later = p.clips.find(c=>c.start===7_000_000)!;
  p = apply(p,{type:"patch",id:later.id,value:{start:8_000_000}},p.revision);
  assert.equal(p.reviews![0].stale,undefined);
  assert.equal(p.reviews![0].current.issue,undefined);
  p = apply(p,{type:"reviewStatus",ids,status:"accepted"},p.revision);
  assert.equal(p.reviews![0].status,"accepted");
});

test("a pass saves atomically, deletion undo preserves later work and immutable packet images",async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),"namicut-pass-"));
  try {
    const store=new ProjectStore();
    await store.setWorkspace(root);
    const p=(await store.create("Pass"))!;
    const png=await sharp({create:{width:640,height:360,channels:3,background:"#334455"}}).png().toBuffer();
    const capture=await writeCapture(store.directory,p,4_000_000,png,"composed");
    const notes=["a","b"].map(id=>({...note(p),id,evidence:capture}));
    const {saveReviewBatch}=await import("../packages/project-core/review-files");
    await assert.rejects(saveReviewBatch(store,[notes[0],{...notes[1],text:""}],p.revision));
    assert.equal(store.project!.revision,p.revision);
    await saveReviewBatch(store,notes,p.revision);
    assert.equal(store.project!.revision,p.revision+1);
    const {packet}=await prepareReviewPacket(store,["a","b"],store.project!.revision);
    const command={type:"reviewDelete" as const,notes:notes.map(({id,version})=>({id,version}))};
    await store.commit(command,store.project!.revision);
    const session=store.session!, change=session.receipts.at(-1)!.id;
    assert.equal(store.project!.reviews!.length,0);
    await store.commit({type:"comment",comment:{time:0,text:"Keep me"}},store.project!.revision);
    await session.undoChanges([change],"undo",{kind:"user"});
    assert.equal(store.project!.comments[0].text,"Keep me");
    assert.equal(store.project!.reviews!.length,2);
    await session.undoChanges([change],"redo",{kind:"user"});
    assert.equal(store.project!.reviews!.length,0);
    assert.deepEqual(await evidenceImage(store.directory,packet.notes[0].evidence.id,"clean"),png);
    const reopened=new ProjectStore();
    await reopened.setWorkspace(root);
    await reopened.open(p.id);
    assert.equal(reopened.project!.reviews!.length,0);
    assert.equal((await readPacket(store.directory,packet.id,p.id)).notes.length,2);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
