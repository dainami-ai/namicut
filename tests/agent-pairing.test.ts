import test from "node:test";
import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, stat, readdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { projectScopeLabel, setupReference } from "../apps/desktop/agent-formats";
import { approvals, migrate, Pairings } from "../apps/desktop/agent-pairing";
import { pairFile } from "../packages/mcp/paired";

test("workspace decisions survive restarts but bearer credentials do not", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-pairs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  const slot = randomUUID();
  const secret = async () => "Bearer " + JSON.parse(await readFile(pairFile(file, slot), "utf8")).token;
  assert.equal(await approvals(file, "one"), null);
  await migrate(file, "one");
  assert.equal(await approvals(file, "two"), null);
  assert.deepEqual(await approvals(file, "one"), []);
  const pairs = new Pairings(file, "one", []);
  assert.equal(pairs.request("../unsafe", "app"), false);
  assert.throws(() => pairFile(file, "../unsafe"));
  assert.equal(pairs.request(slot, "app"), true);
  assert.equal(pairs.request(slot, "other"), false);
  const request = pairs.pending.get(slot)!;
  await assert.rejects(pairs.change(request.id, { projects: [], role: "viewer" }));
  await pairs.change(request.id, { projects: ["A"], role: "viewer" });
  await assert.rejects(pairs.change(request.id, { projects: "workspace", role: "editor" }));
  const token = await secret();
  const first = pairs.grants.authenticate(token);
  assert.deepEqual(first.projects, ["A"]);
  assert.throws(() => pairs.grants.authenticate("Bearer " + slot));
  assert.throws(() => pairs.grants.authenticate("Bearer " + pairs.enrollment));
  if (process.platform !== "win32") assert.equal((await stat(pairFile(file, slot))).mode & 0o077, 0);
  pairs.close();
  assert.throws(() => pairs.grants.authenticate(token));
  const saved = (await approvals(file, "one"))!;
  assert.ok(!JSON.stringify(saved).includes(token.slice(7)));
  const next = new Pairings(file, "one", saved);
  await next.restore();
  assert.throws(() => next.grants.authenticate(token));
  const fresh = await secret();
  assert.equal(next.grants.authenticate(fresh).role, "viewer");
  await next.change(saved[0].id);
  assert.throws(() => next.grants.authenticate(fresh));
  await assert.rejects(secret);
  assert.deepEqual(await approvals(file, "one"), []);
  await assert.rejects(migrate(file, "one"));
  const folder = join(dir, "agent-permissions");
  await writeFile(join(folder, (await readdir(folder))[0]), "{}");
  await assert.rejects(approvals(file, "one"));
});

test("restart with a missing approvals directory never reopens shared access", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-loss-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  await migrate(file, "one");
  const first = new Pairings(file, "one", []);
  first.request("desktop", "Claude Desktop");
  await first.change(first.pending.get("desktop")!.id, { role: "editor", projects: "workspace" });
  const previous = JSON.parse(await readFile(pairFile(file, "desktop"), "utf8"));
  first.close();
  await rm(join(dir, "agent-permissions"), { recursive: true });
  const saved = await approvals(file, "one");
  assert.deepEqual(saved, []);
  const restored = new Pairings(file, "one", saved!);
  await restored.restore();
  assert.throws(() => restored.grants.authenticate("Bearer " + previous.token));
  assert.equal(await approvals(file, "two"), null);
  assert.ok(restored.request("desktop", "Claude Desktop"));
  await restored.change(restored.pending.get("desktop")!.id, { role: "viewer", projects: ["approved"] });
  assert.equal((await approvals(file, "one"))?.[0].role, "viewer");
  restored.close();
});

test("same-name manual approvals retain distinct setup references in any order", () => {
  const first = { name: "Cursor", slot: "c9c197df-6849-478f-bb8c-26780123abcd" };
  const other = { name: "Cursor", slot: "e265a063-e42c-4d15-978f-b61d4567edac" };
  const rows = [first, other];
  assert.equal(setupReference(first.slot), "0123ABCD");
  assert.equal(setupReference(first.slot, [other, first]), setupReference(first.slot));
  assert.notEqual(setupReference(first.slot, rows), setupReference(other.slot, rows));
  const collision = { ...other, slot: other.slot.slice(0, -8) + first.slot.slice(-8) };
  const sameSuffix = [first, collision];
  assert.notEqual(setupReference(first.slot, sameSuffix), setupReference(collision.slot, sameSuffix));
});

test("live approval changes revoke only affected sessions and never revive a token", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-live-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  await migrate(file, "one");
  const lost: string[] = [];
  const pairs = new Pairings(file, "one", [], id => lost.push(id));
  const folder = join(dir, "agent-permissions");
  const record = join(folder, (await readdir(folder))[0]);
  const grant = async (slot: string) => {
    assert.ok(pairs.request(slot, slot));
    await pairs.change(pairs.pending.get(slot)!.id, { role: "editor", projects: "workspace" });
    return "Bearer " + JSON.parse(await readFile(pairFile(file, slot), "utf8")).token;
  };
  const desktop = await grant("desktop");
  const cli = await grant("cli");
  const first = pairs.grants.authenticate(desktop);
  const second = pairs.grants.authenticate(cli);
  const [a, b] = pairs.reconcile();
  await writeFile(record, JSON.stringify({ version: 1, rows: [{ ...a, role: "viewer" }, b] }));
  assert.throws(() => pairs.lookup(first.id));
  assert.throws(() => pairs.grants.authenticate(desktop));
  await assert.rejects(stat(pairFile(file, "desktop")));
  assert.equal(pairs.lookup(second.id).id, b.id);
  await assert.rejects(pairs.change(a.id, { role: "editor", projects: "workspace" }));
  await writeFile(record, "{");
  assert.deepEqual(pairs.reconcile(), []);
  assert.deepEqual(lost, [a.id, b.id]);
  assert.throws(() => pairs.grants.authenticate(cli));
  await rm(record);
  const fresh = await grant("desktop");
  assert.notEqual(fresh, desktop);
  assert.throws(() => pairs.grants.authenticate(desktop));
  assert.deepEqual((await approvals(file, "one"))?.map(r => r.slot), ["desktop"]);
  pairs.close();
});

test("a pending permission save cannot restore a missing approval file", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-save-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  await migrate(file, "one");
  const pairs = new Pairings(file, "one", []);
  const choice = { role: "viewer", projects: "workspace" } as const;
  pairs.request("cli", "CLI");
  await pairs.change(pairs.pending.get("cli")!.id, choice);
  const folder = join(dir, "agent-permissions");
  const record = join(folder, (await readdir(folder))[0]);
  pairs.request("desktop", "Desktop");
  const saving = pairs.change(pairs.pending.get("desktop")!.id, choice);
  // Remove the saved record after change() takes its snapshot, before the final check.
  unlinkSync(record);
  await assert.rejects(saving);
  assert.deepEqual(pairs.reconcile(), []);
  assert.deepEqual(await approvals(file, "one"), []);
  assert.deepEqual(await readdir(folder), []);
  pairs.close();
});

for (const replace of [false, true]) {
  test(`${replace ? "replacing" : "deleting"} approvals after the last save check cannot restore access, even on restart`, async t => {
    const dir = await mkdtemp(join(tmpdir(), "namicut-late-loss-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, "mcp-connection.json");
    const folder = join(dir, "agent-permissions");
    await migrate(file, "one");
    const record = join(folder, (await readdir(folder))[0]);
    const lost: string[] = [];
    const pairs = new Pairings(file, "one", [], id => lost.push(id));
    const choice = { role: "editor", projects: "workspace" } as const;
    pairs.request("cli", "CLI");
    await pairs.change(pairs.pending.get("cli")!.id, choice);
    const [prior] = pairs.reconcile();
    const token = "Bearer " + JSON.parse(await readFile(pairFile(file, "cli"), "utf8")).token;
    pairs.request("desktop", "Desktop");

    // The first check takes the snapshot. Delete just after the final check
    // has returned a valid decision, before the filesystem accepts the write.
    const reconcile = pairs.reconcile.bind(pairs);
    let checks = 0;
    const hook = t.mock.method(pairs, "reconcile", () => {
      const rows = reconcile();
      if (++checks === 2) {
        unlinkSync(record);
        if (replace) writeFileSync(record, '{"version":1,"rows":[]}', { flag: "wx" });
      }
      return rows;
    });
    await assert.rejects(pairs.change(pairs.pending.get("desktop")!.id, choice));
    hook.mock.restore();
    assert.ok(checks >= 2);
    assert.deepEqual(lost, [prior.id]);
    assert.throws(() => pairs.grants.authenticate(token));
    assert.deepEqual(pairs.reconcile(), []);
    await assert.rejects(stat(pairFile(file, "desktop")));
    if (replace) assert.equal(await readFile(record, "utf8"), '{"version":1,"rows":[]}');
    else await assert.rejects(stat(record), { code: "ENOENT" });
    pairs.close();

    const saved = await approvals(file, "one");
    assert.deepEqual(saved, []);
    const reopened = new Pairings(file, "one", saved!);
    await reopened.restore();
    await assert.rejects(stat(pairFile(file, "cli")));
    assert.ok(reopened.request("desktop", "Desktop"));
    await reopened.change(reopened.pending.get("desktop")!.id, choice);
    assert.deepEqual((await approvals(file, "one"))?.map(row => row.slot), ["desktop"]);
    reopened.close();
  });
}

test("an interrupted permission write reopens restricted and allows fresh approval", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-incomplete-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  await migrate(file, "one");
  const folder = join(dir, "agent-permissions");
  const record = join(folder, (await readdir(folder))[0]);
  for (const partial of ["", '{"version":1,"rows":[{"role":"editor"}']) {
    await writeFile(record, partial);
    assert.deepEqual(await approvals(file, "one"), []);
  }
  const pairs = new Pairings(file, "one", (await approvals(file, "one"))!);
  assert.ok(pairs.request("cli", "CLI"));
  await pairs.change(pairs.pending.get("cli")!.id, { role: "viewer", projects: ["A"] });
  assert.deepEqual((await approvals(file, "one"))?.map(row => row.role), ["viewer"]);
  pairs.close();
});

test("legacy decisions stay limited and Full access options require explicit approval", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-upgrade-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  await migrate(file, "one");
  const folder = join(dir, "agent-permissions");
  const record = join(folder, (await readdir(folder))[0]);
  const rows = (["viewer", "editor"] as const).map(role =>
    ({ id: randomUUID(), name: role, slot: randomUUID(), role, projects: ["A"] }));
  await writeFile(record, JSON.stringify({ version: 1, rows: [{ ...rows[0], role: "full" }] }));
  await assert.rejects(approvals(file, "one"));
  await writeFile(record, JSON.stringify({ version: 1, rows }));
  assert.deepEqual(await approvals(file, "one"), rows);
  const pairs = new Pairings(file, "one", rows);
  await pairs.restore();
  const old = "Bearer " + JSON.parse(await readFile(pairFile(file, rows[1].slot), "utf8")).token;
  await pairs.change(rows[1].id, { role: "full", projects: ["A"], library: true, folder: dir });
  assert.throws(() => pairs.grants.authenticate(old));
  const saved = (await approvals(file, "one"))!;
  assert.equal(JSON.parse(await readFile(record, "utf8")).version, 2);
  assert.deepEqual(saved[0], rows[0]);
  assert.equal(saved[1].role, "full");
  assert.equal(saved[1].folder, dir);
  assert.equal(saved[1].library, true);
  assert.ok(!saved[1].posting);
  await pairs.change(saved[1].id, { role: "viewer", projects: ["A"] });
  const limited = (await approvals(file, "one"))![1];
  assert.ok(!limited.folder && !limited.library && !limited.posting);
});

test("a failed replacement session still closes the downgraded approval", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-handoff-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json");
  await migrate(file, "one");
  const closed: string[] = [];
  const pairs = new Pairings(file, "one", [], id => closed.push(id));
  pairs.request("cli", "Agent");
  await pairs.change(pairs.pending.get("cli")!.id, { role: "full", projects: ["A"], posting: true });
  const [old] = pairs.reconcile();
  const session = pairFile(file, "cli");
  const token = "Bearer " + JSON.parse(await readFile(session, "utf8")).token;
  await rm(session);
  await mkdir(session); // The replacement file cannot be renamed onto a directory.
  await assert.rejects(pairs.change(old.id, { role: "viewer", projects: ["A"] }));
  assert.deepEqual(closed, [old.id]);
  assert.throws(() => pairs.grants.authenticate(token));
  assert.equal((await approvals(file, "one"))![0].role, "viewer");
  await rm(session, { recursive: true });
  await pairs.restore();
  const fresh = "Bearer " + JSON.parse(await readFile(session, "utf8")).token;
  assert.equal(pairs.grants.authenticate(fresh).role, "viewer");
  assert.deepEqual(closed, [old.id]);
});

test("a saved setup has separate project roles, exclusions and live commit guards", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-roles-"));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const file = join(dir, "mcp-connection.json");
  await migrate(file,"studio");
  const closed: string[] = [];
  const pairs = new Pairings(file,"studio",[],(_,p)=>closed.push(p ?? "all"));
  pairs.request("cli","CLI");
  await pairs.change(pairs.pending.get("cli")!.id,{role:"viewer",projects:["A"]});
  const [setup] = pairs.reconcile();
  const token = "Bearer " + JSON.parse(await readFile(pairFile(file,"cli"),"utf8")).token;
  const call = (id:string, name="editor_state", args={}) =>
    pairs.grants.authorize(token,{workspace:"studio",pinnedId:id},name,args);
  const a = call("A");
  await pairs.share(setup.id,0,"B","full");
  assert.equal(call("B").grant.role,"full");
  assert.equal(call("A").grant.role,"viewer");
  assert.throws(()=>call("C"));
  assert.throws(()=>call("B","editor_create",{name:"Unapproved"}));
  assert.throws(()=>call("A","editor_state",{detail:{revision:0}}));
  assert.throws(()=>call("A","editor_state",{projectId:"B"}));
  const b = call("B");
  await assert.rejects(pairs.share(setup.id,0,"A","full"));
  await pairs.share(setup.id,1,"B","none");
  assert.deepEqual(closed,["B"]);
  assert.throws(()=>call("B"));
  assert.throws(b.assertCurrent);
  a.assertCurrent();
  pairs.close();
  const next = new Pairings(file,"studio",(await approvals(file,"studio"))!);
  await next.restore();
  const fresh = "Bearer " + JSON.parse(await readFile(pairFile(file,"cli"),"utf8")).token;
  const read = (id:string) => next.grants.authorize(fresh,{workspace:"studio",pinnedId:id},"editor_state",{});
  assert.equal(read("A").grant.role,"viewer");
  assert.throws(()=>read("B"));
  next.close();
});

test("create-only never lists unrelated projects and retries cannot restore an exclusion", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-create-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const file = join(dir,"mcp-connection.json");
  await migrate(file,"studio");
  const pairs = new Pairings(file,"studio",[]);
  pairs.request("desktop","desktop");
  await pairs.change(pairs.pending.get("desktop")!.id,{role:"full",projects:[],createProjects:true});
  const id = pairs.reconcile()[0].id;
  const token = "Bearer " + JSON.parse(await readFile(pairFile(file,"desktop"),"utf8")).token;
  const ctx = {workspace:"studio"};
  const open = (id:string) => pairs.grants.authorize(token,ctx,"editor_open",{id});
  assert.throws(()=>open("other"));
  let count = 0;
  const create = (key:string, name="Video") => {
    const {assertCurrent} = pairs.grants.authorize(token,ctx,"editor_create",{name,requestId:key});
    return pairs.create(id,key,name,async reserve=>{
      count++;
      const id = randomUUID();
      await reserve!(id,"a".repeat(64));
      return {id};
    },async id=>({id}),assertCurrent);
  };
  const [a,b,retry] = await Promise.all([create("1"),create("2"),create("1")]);
  assert.equal(count,2);
  assert.deepEqual(a,retry);
  assert.notEqual(a.id,b.id);
  assert.equal(open(a.id).grant.role,"full");
  await assert.rejects(create("1","Other"));
  await pairs.share(id,3,a.id,"none");
  await assert.rejects(create("1"));
  assert.throws(()=>open(a.id));
  assert.equal(open(b.id).grant.role,"full");
  pairs.close();
});

test("a restarted connector finishes a reserved project once and never restores deleted videos", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-retry-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const file = join(dir, "mcp-connection.json");
  const { ProjectStore } = await import("../packages/project-core/store");
  await migrate(file, dir);
  let pairs = new Pairings(file, dir, []);
  pairs.request("desktop", "desktop");
  await pairs.change(pairs.pending.get("desktop")!.id, {role:"full",projects:[],createProjects:true});
  const approval = pairs.reconcile()[0].id;
  const name = "First video";
  const store = new ProjectStore();
  await store.setWorkspace(dir);
  let reserved = "";
  const create = async (interrupt = false) => {
    const token = "Bearer " + JSON.parse(await readFile(pairFile(file,"desktop"),"utf8")).token;
    const {assertCurrent} = pairs.grants.authorize(token,{workspace:dir},"editor_create",{name,requestId:"retry"});
    return pairs.create(approval, "retry", name, async reserve => {
      const video = await store.createHidden(name, undefined, async (id, digest) => {
        reserved = id;
        await reserve!(id, digest);
        if (interrupt) throw new Error("interrupted");
      });
      return video.project!;
    }, async (id, pending) => {
      if (pending) await store.resumeCreation(name, id, pending);
      return (await store.load(id)).project!;
    }, assertCurrent);
  };
  await assert.rejects(create(true), /interrupted/);
  assert.ok(reserved);
  const initial = reserved;
  pairs.close();
  pairs = new Pairings(file, dir, (await approvals(file, dir))!);
  await pairs.restore();
  assert.equal((await create()).id, initial);
  assert.equal((await create()).id, initial);
  assert.deepEqual((await store.list()).map(p=>p.id), [initial]);
  await rm(await store.directoryFor(initial), {recursive:true});
  await assert.rejects(create(), /Project not found/);
  assert.equal((await store.list()).length,0);
  pairs.close();
});

test("project summary includes retained shares and exclusions when selection changes", () => {
  const rules = [{id:"shared", role:"viewer"}, {id:"excluded", role:"none"}] as const;
  assert.equal(projectScopeLabel(false, [], rules, true, []), "1 project + projects this app creates");
  assert.equal(projectScopeLabel(false, ["shared","next","excluded"], rules, false, []), "2 projects");
  assert.equal(projectScopeLabel(true, [], rules, true, []), "All projects except 1");
  assert.equal(projectScopeLabel(false, [], [], true, []), "Only projects this app creates");
});

test("owner reconnect refreshes only the approved slot, preserves working credentials and cannot revive lost access", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namicut-refresh-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "mcp-connection.json"), slot = randomUUID(), other = randomUUID();
  await migrate(file, "one");
  const pairs = new Pairings(file, "one", []);
  for (const s of [slot, other]) {
    pairs.request(s, "Same name");
    await pairs.change(pairs.pending.get(s)!.id, { role: "full", projects: ["A"], createProjects: false,
      library: false, posting: false, rules: [{ id: "B", role: "none" }] });
  }
  const before = await approvals(file, "one");
  const id = before![0].id;
  const key = (s: string) => readFile(pairFile(file, s), "utf8");
  const scope = pairs.sessionScope;
  const original = await key(slot), untouched = await key(other);
  await assert.rejects(pairs.reconnect(id, other));
  await pairs.reconnect(id, slot);
  assert.ok(await readFile(pairFile(file,slot) + ".tools", "utf8"));
  assert.equal(await key(slot), original);
  await rm(pairFile(file,slot));
  await pairs.reconnect(id,slot);
  assert.notEqual(await key(slot), original);
  assert.equal(pairs.sessionScope, scope);
  assert.notEqual(new Pairings(file, "one", before!).sessionScope, scope);
  assert.throws(() => pairs.grants.authenticate("Bearer " + JSON.parse(original).token));
  const grant = pairs.grants.authenticate("Bearer " + JSON.parse(await key(slot)).token);
  assert.equal(pairs.lookup(grant.id).id, id);
  assert.deepEqual(await approvals(file, "one"), before);
  assert.equal(await key(other), untouched);
  await rm(join(dir,"agent-permissions"),{recursive:true});
  await assert.rejects(pairs.reconnect(id,slot));
  await assert.rejects(key(slot));
  assert.equal(pairs.reconcile().length,0);
});
