import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentLinks } from "../apps/desktop/agent-links";
import { migrate, Pairings } from "../apps/desktop/agent-pairing";
import { handoff } from "../packages/project-core/handoff";
import { template } from "../packages/motion";
import { pairedExample, scopedTools } from "../packages/mcp/paired";
import { ProjectStore } from "../packages/project-core/store";

test("local link requests are private, bound, deduplicated, expiring and owner-decided", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"nami-links-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"connection.json");
  await migrate(file,"workspace");
  const pairs=new Pairings(file,"workspace",[]);
  for(const slot of ["desktop","cli"]){
    pairs.request(slot,"Test");
    await pairs.change(pairs.pending.get(slot)!.id,{role:"viewer",projects:["other"]});
  }
  const [a,b]=pairs.reconcile();
  let now=1000;
  const links=new AgentLinks(file,"workspace",()=>{},()=>now);
  const link=await links.link("private");
  assert.ok(!link.includes("private"));
  const call=(row=a,action="resolve")=>links.request(row,{action,link},async id=>id==="private",()=>{});
  assert.deepEqual(await call(),{status:"access_required"});
  assert.deepEqual(links.pending([a,b]),[]);
  const ask=await call(a,"request");
  assert.ok("receipt" in ask && ask.receipt);
  const {receipt}=ask;
  assert.equal(JSON.stringify(ask).includes("private"),false);
  assert.deepEqual(await call(a,"request"),ask);
  assert.deepEqual(await links.request(b,{action:"status",receipt},async()=>true,()=>{}),{status:"unavailable"});
  await assert.rejects(links.decide(pairs,receipt,"other","full"));
  await links.decide(pairs,receipt,"private","decline");
  assert.deepEqual(await call(a,"request"),{status:"unavailable"});
  now+=600001;
  await assert.rejects(links.decide(pairs,receipt,"private","full"));
  const fresh=await call(a,"request");
  assert.ok("receipt" in fresh && fresh.receipt);
  await links.decide(pairs,fresh.receipt,"private","viewer");
  await assert.rejects(links.decide(pairs,fresh.receipt,"private","full"));
  assert.deepEqual(await call(pairs.reconcile()[0]),{status:"allowed",projectId:"private",role:"viewer"});
  await links.link("private",true);
  assert.deepEqual(await call(b,"request"),{status:"unavailable"});
  pairs.close();
});

test("handoff writes are revision checked, versioned and separate from timeline history", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"nami-handoff-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new ProjectStore();
  await store.setWorkspace(dir);
  const view=await store.createHidden("Video");
  const check=()=>{};
  const input={summary:"Short",done:"Intro",next:"Review",version:0,revision:0,requestId:"one"};
  const note=await handoff(view,check,input);
  assert.equal(note.version,1);
  assert.deepEqual(await handoff(view,check,input),note);
  await assert.rejects(handoff(view,check,{...input,next:"Stale",requestId:"two"}));
  await assert.rejects(handoff(view,check,{...input,next:"Different"}));
  await assert.rejects(handoff(view,check,{...input,version:1,next:"x".repeat(2001)}));
  assert.equal(view.project!.revision,0);
  await view.commit({type:"rename",name:"New title"},0);
  assert.equal((await handoff(view,check)).stale,true);
  await assert.rejects(handoff(view,check,{...input,version:1,requestId:"stale"}));
  const file=join(view.directory,"handoff.json");
  await writeFile(file,"invalid");
  await assert.rejects(handoff(view,check));
  assert.equal(view.project!.name,"New title");
  if(process.platform!=="win32"){
    await rm(file);
    await symlink(join(view.directory,"project.nami.json"),file);
    await assert.rejects(handoff(view,check));
  }
});

test("handoff title durations match the timeline and paired trim guidance", () => {
  const title=template("clear-title",4000000);
  assert.equal(title.duration,4000000);
  assert.equal(title.source.match(/data-duration="4"/g)?.length,2);
  assert.equal(template("clear-title").duration,5000000);
  assert.throws(()=>template("clear-title",-1));
  for(const role of ["editor","full"] as const){
    const tool=scopedTools({role,projects:["one"]}).find(t=>t.name==="editor_edit");
    assert.match(tool!.description,/"value":\{"duration":2000000\}/);
  }
  assert.deepEqual(pairedExample("editor_edit").command.value,{duration:2000000});
});

test("approving one request keeps other videos pending on the same setup", async t => {
  const dir = await mkdtemp(join(tmpdir(), "nami-requests-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "connection.json");
  await migrate(file, "workspace");
  const pairs = new Pairings(file, "workspace", []);
  t.after(() => pairs.close());
  pairs.request("desktop", "Test");
  await pairs.change(pairs.pending.get("desktop")!.id, { role: "viewer", projects: ["other"] });
  const { links } = pairs;
  const request = async (project:string) => links.request(pairs.reconcile()[0],
    {action:"request",link:await links.link(project)}, async () => true, () => {});
  const first = await request("first");
  const second = await request("second");
  assert.ok("receipt" in first && first.receipt && "receipt" in second && second.receipt);
  await links.decide(pairs, first.receipt, "first", "viewer");
  assert.deepEqual(links.pending(pairs.reconcile()).map(r=>r.receipt), [second.receipt]);
  assert.deepEqual(await request("second"), second);
  await links.decide(pairs, second.receipt, "second", "viewer");
  assert.equal((await request("second")).status, "allowed");
  assert.deepEqual(links.pending(pairs.reconcile()), []);
});
