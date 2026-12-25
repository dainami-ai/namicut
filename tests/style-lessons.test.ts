import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProject } from "../packages/project-core";
import type { GuidancePin } from "../packages/project-core/library-context";
import { assessFeedback, permitsLessonChange, validateLessons, type StyleLesson } from "../packages/project-core/style-lessons";
import { operationScope } from "../packages/project-core/operation-scope";
import { styleLessons } from "../packages/motion/style-prefs";
import { TOOLS } from "../packages/mcp/tools";

const rule: StyleLesson = { key: "presenter-return", phase: "design", when: "Returning to the presenter", use: "Ease back to full frame." };
const quote = "Remember the smooth transition for future videos.";
function sample() {
  const project = createProject("Private title");
  const pin: GuidancePin = { name: "Demo", ref: { itemId: "demo", collectionId: "local", version: "1.0.0", digest: "a".repeat(64) },
    path: "", manifestHash: "", guide: "", files: [] };
  project.library = {style:pin};
  return {project,pin};
}

test("scope hints separate a local screen, matching edits and explicit future intent", () => {
  assert.equal(assessFeedback("Move this one label."), "local");
  assert.equal(assessFeedback("Show all the posts in the calendar"), "local");
  assert.equal(assessFeedback("Move all the headers except the intro"), "project");
  assert.equal(assessFeedback("Always ease out here"), "clarify");
  assert.equal(assessFeedback(quote), "future-candidate");
  assert(permitsLessonChange("remember","Reuse this next time."));
  assert(permitsLessonChange("remember","For future edits, use Gold for the category. Leave the title specific to the footage. Remember this for future sample edits."));
  for (const ending of ["Wait. Scratch that.", "Maybe later.", "Do not save.", "Forget this preference.", "Only for this video."])
    assert(!permitsLessonChange("remember","For future edits use gold. " + ending));
  assert(permitsLessonChange("remember","Remember this size for future demos"));
  assert(permitsLessonChange("remember","Could you please make this my choice for future videos?"));
  for (const s of ["Should I use this as a default?", "What if I set this as the default?",
    "In the next video I show how to make coffee", "Use this here but not in future videos.",
    "I'd prefer we didn't use this in future videos", "Future videos are different. Use this here.",
    "We used this last time. Do we want to use it next time?", "", "All titles", "Maybe use this next time", "Use this video only", "Forget this default",
    "Don't remember this for future projects", "I don't want you to save this for future videos", "What if we save this next time?"])
    assert.equal(permitsLessonChange("remember",s),false,s);
  assert(!permitsLessonChange("forget","Remove the top logo"));
  assert(!permitsLessonChange("forget","Don't forget this preference"));
  assert(permitsLessonChange("forget","Forget the smooth transition rule"));
  const tool = TOOLS.find(t => t.name === "editor_style_prefs")!;
  assert("feedback" in tool.inputSchema.properties && "graphics" in tool.inputSchema.properties && "add" in tool.inputSchema.properties);
});

test("assessing an accepted note is read-only and bound to its current project", async t => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(),"lesson-note-"));
  t.after(() => fs.rm(workspace,{recursive:true,force:true}));
  const {project,pin} = sample();
  project.reviews = [{id:"n",version:1,text:"Raise all titles",time:0,status:"accepted",marks:[],target:{kind:"frame"},
    current:{time:0},history:[],evidence:{id:"e",projectId:project.id,revision:0,time:0,width:640,height:360,quality:"preview",createdAt:new Date().toISOString()}}];
  const before = structuredClone(project);
  const ask = {action:"assess" as const,noteId:"n",revision:project.revision};
  const assessment = await styleLessons(workspace,pin,ask,()=>project);
  assert("scope" in assessment && assessment.scope==="project" && !assessment.saved);
  await assert.rejects(styleLessons(workspace,pin,{...ask,revision:10},()=>project),/revision/);
  await assert.rejects(styleLessons(workspace,pin,{...ask,noteId:"missing"},()=>project),/feedback/);
  await assert.rejects(styleLessons(workspace,pin,{...ask,text:quote},()=>project),/one current/);
  assert.deepEqual(project,before);
  assert.deepEqual(await fs.readdir(workspace),[]);
});

test("style rules are scoped, serialized, replaceable and removable without storing chat or editing the project", async t => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(),"lesson-rule-"));
  t.after(() => fs.rm(workspace,{recursive:true,force:true}));
  const folder = path.join(workspace,".nami-editor");
  await fs.mkdir(folder);
  const {project,pin} = sample(), before = structuredClone(project);
  const read = () => styleLessons(workspace,pin);
  const empty = await read();
  const request = {action:"remember" as const,revision:project.revision,rule,expectedDigest:empty.digest,userSaid:quote};
  await assert.rejects(styleLessons(workspace,pin,{...request,userSaid:"fix here"},()=>project),/Quote/);
  await assert.rejects(styleLessons(workspace,pin,request,()=>sample().project),/Refresh/);
  const save = () => styleLessons(workspace,pin,request,()=>project);
  await assert.rejects(operationScope.run({ check() { throw Error("Revoked"); } }, save), /Revoked/);
  assert.deepEqual(await read(), empty);
  assert.deepEqual(await fs.readdir(folder), []);
  assert.equal((await Promise.allSettled([save(),save()])).filter(x=>x.status==="fulfilled").length,1);
  const first = await read();
  assert.deepEqual(first.rules,[rule]);
  const file = path.join(folder,(await fs.readdir(folder))[0]);
  assert.deepEqual(JSON.parse(await fs.readFile(file,"utf8")),[rule]);
  for (const ref of [{digest:"b".repeat(64)},{itemId:"other"},{version:"2.0.0"},{collectionId:"other"}]) {
    const other = await styleLessons(workspace,{...pin,ref:{...pin.ref,...ref}});
    assert.deepEqual(other.rules,[]);
    assert.notEqual(other.digest,empty.digest);
  }
  await assert.rejects(styleLessons(workspace,pin,{...request,expectedDigest:first.digest},()=>project),/exists/);
  const changed = {...rule,use:"Cut directly to full frame."};
  const second = await styleLessons(workspace,pin,{...request,action:"replace",rule:changed,
    userSaid:"Use a cut instead for future edits",expectedDigest:first.digest},()=>project);
  assert.deepEqual(second.rules,[changed]);
  const forget = {action:"forget" as const,revision:project.revision,key:rule.key,userSaid:"Forget the return rule",expectedDigest:first.digest};
  await assert.rejects(styleLessons(workspace,pin,forget,()=>project),/changed/);
  await styleLessons(workspace,pin,{...forget,expectedDigest:second.digest},()=>project);
  assert.deepEqual((await read()).rules,[]);
  assert.deepEqual(first.rules,[rule]);
  assert.deepEqual(project,before);
  await fs.writeFile(file,'[{"key":"malformed"}]');
  await assert.rejects(read(),/short stable/);
});

test("rules are bounded, avoid conflicting conditions and only link approved pack members", () => {
  const members = [{id:"focus",kind:"graphic",files:[]},{id:"demo",kind:"instruction",files:["ref/a.mp4"]}];
  const linked = {...rule,componentId:"focus",referenceId:"demo",example:"a.mp4"};
  validateLessons([linked],members);
  for (const bad of [{componentId:"demo"},{referenceId:"focus"},{example:"../a.mp4"},{example:"missing.mp4"},
    {note:"private"},{key:""},{use:"x".repeat(281)}]) assert.throws(()=>validateLessons([{...linked,...bad}],members));
  assert.throws(()=>validateLessons([rule,{...rule,key:"other",when:"RETURNING TO THE PRESENTER!"}]),/already exists/);
  assert.throws(()=>validateLessons(Array(21).fill(rule)),/20/);
});
