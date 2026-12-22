import test from "node:test";
import assert from "node:assert/strict";
import { storySamples, compareStory, type Story } from "../packages/project-core/story-check";
import { TOOLS } from "../packages/mcp/tools";

const range = { start: 2_100_000, end: 9_100_000 };
const plan: Story = { kind: "build", goal: "Show a shelf inventory tool being built", subject: "Shelf A12",
  source: "illustration", through: range.end, carryText: "A12", steps: [
    { role: "problem", at: 2_110_000, expect: "Unsorted stock" },
    { role: "input", at: 3_123_450, expect: "Visible request", text: "count stock" },
    { role: "action", at: 4_110_000, expect: "Start building" },
    { role: "result", at: 6_110_000, expect: "Working tool", text: "12 items" },
  ] };
const samples = storySamples(plan,range,15);
const read = [
  {}, { lines: ["Please COUNT stock, A12"] }, { changed: true },
  { changed: true, lines: ["A12", "12 items"] }, { lines: ["A12", "12 items"] },
];

test("story plans and previews share cue roles, reject missing steps and sample the actual preview grid", () => {
  const fields = (name:string) => TOOLS.find(t => t.name === name)!.inputSchema.properties;
  assert.deepEqual(fields("editor_project_context").story,fields("editor_preview").story);
  assert.equal(samples[1].at,3_100_000);
  assert.equal(samples.at(-1)!.at,9_033_333);
  const check = (changes: Partial<Story>) => storySamples({...plan,...changes},range,15);
  assert.throws(()=>check({steps:plan.steps.filter(s=>s.role!=="action")}), /action/);
  assert.throws(()=>check({steps:plan.steps.map(s=>({...s,text:undefined}))}), /request/);
  assert.throws(()=>check({through:range.end+1}), /last explanatory/);
  assert.throws(()=>check({through:6_120_000}), /read the result/);
  assert.throws(()=>check({steps:plan.steps.map(s=>({...s,at:range.start}))}), /distinct/);
  assert.throws(()=>check({steps:plan.steps.map(s=>({...s,at:0}))}), /inside/);
});

test("a logo, frozen action, different object and premature return yield separate timecoded findings", () => {
  const result = compareStory(plan,samples,[{}, {lines:["App credit","A12"]}, {changed:false},
    {changed:true,lines:["A123","12 items"]},{lines:[]}]);
  assert.equal(result.status,"flagged");
  assert.deepEqual(result.issues.map(i=>i.role),["input","action","result","hold","hold"]);
  assert.equal(result.issues[0].at,3_100_000);
  assert(!JSON.stringify(result).includes("App credit"));
});

test("missing OCR stays unresolved and matching words never certify the meaning", () => {
  assert.equal(compareStory(plan,samples,read).status,"visual_review_required");
  assert.equal(compareStory(plan,samples,read.map(({changed})=>({changed}))).status,"unverified");
  assert.throws(()=>compareStory(plan,samples,read.slice(0,4)),/hold/);
});

test("presenter reactions require no graphics or text and a nonverbal process needs no prompt", () => {
  const aside: Story = {kind:"presenter",goal:"Hold a reaction",subject:"Speaker",source:"recording",
    through:range.end,steps:[{role:"presenter",at:range.start,expect:"Face visible"}]};
  assert.deepEqual(compareStory(aside,storySamples(aside,range,30),[{}, {changed:false}]).issues,[]);
  const process: Story = {...plan,kind:"process",carryText:undefined,steps:plan.steps.slice(1).map(s=>({...s,text:undefined}))};
  assert.equal(storySamples(process,range,30).length,4);
});

test("a price requires the full number, even when the currency sign is misread", () => {
  const price = [{ ...samples[3], words: ["130"] }];
  const check = (lines: string[]) => compareStory(plan,price,[{lines,changed:true}]);
  assert.equal(check(["7130","1300"]).status,"flagged");
  assert.equal(check(["7130","₹130"]).status,"visual_review_required");
});

test("a choice follows the item, deciding detail and outcome through the last word", () => {
  const choice: Story = { ...plan, kind: "choice", goal: "Show why this shelf is restocked",
    steps: [
      {role:"input", at:2_500_000, expect:"Compare shelves"},
      {role:"action", at:4_500_000, expect:"Choose the shelf below its minimum", text:"Low stock"},
      {role:"result", at:6_500_000, expect:"Order confirmed", text:"Ordered"},
    ] };
  const cues = storySamples(choice,range,15);
  const frames = [{lines:["A12", "A13"]}, {changed:true, lines:["A12","Low stock"]},
    {changed:true, lines:["A12","Ordered"]}, {lines:["A12","Ordered"]}];
  const check = (action: string[]) => compareStory(choice,cues,[frames[0], {changed:true,lines:action}, ...frames.slice(2)]);
  assert.equal(check(["A12","Low stock"]).status, "visual_review_required");
  // Matching words can belong to different rows. No automatic approval.
  const swapped = check(["A12 Full", "A13 Low stock"]);
  assert.equal(swapped.status, "visual_review_required");
  assert.match(swapped.next, /chosen item/);
  assert.equal(check(["A13","Low stock"]).status, "flagged");
  assert.deepEqual(check(["A12","2 shelves"]).issues.map(i => i.role), ["action"]);
  assert.equal(compareStory(choice,cues,frames.map(({changed})=>({changed}))).status, "unverified");
  assert.deepEqual(compareStory(choice,cues,[...frames.slice(0,3),{lines:["A12"]}]).issues.map(i=>i.role), ["hold"]);
  assert.throws(()=>storySamples({...choice,carryText:undefined},range,15), /deciding detail/);
  for (const [index,text] of [[1,undefined],[2,undefined],[1,"A12"],[2,"LOW-STOCK"]] as const) {
    const steps = choice.steps.map((step,i)=>i===index ? {...step,text} : step);
    assert.throws(()=>storySamples({...choice,steps},range,15), /deciding detail/);
  }
});
