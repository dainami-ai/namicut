import test from "node:test";
import assert from "node:assert/strict";
import { type Block, emptyPage } from "../packages/project-core/page";
import { combineSpans, insertExcerpt, promptPage } from "../apps/desktop/prompt-page";

test("script import offers table selection and labels headerless columns with merged cells once", () => {
  const table: Block = { by:"user", updatedAt:"", id: "b", type: "table", rows: [
    ["Line", "Line"], ["direction", "First"], ["aside", ""], ["", " "], ["todo", " Last "],
  ], merges: [{r:1,c:1,rows:2,cols:1}] };

  table.header = false;
  const html = promptPage({...emptyPage(), blocks:[table]}, true);
  assert.match(html, /Select table/);
  assert.match(html, /Column 2/);
  assert.match(html, /rowspan="2"/);
});

test("Page snapshots escape markup and omit selection controls and attachment paths", () => {
  const html = promptPage({...emptyPage(), blocks:[
    {by:"user", updatedAt:"", id:"a", type:"text", text:"<script>alert(1)</script>"},
    {by:"user", updatedAt:"", id:"b", type:"table", rows:[["Column"],["Hello"]], header:false, files:[{r:1,c:0,paths:["hidden.mov"]}]},
  ]});
  assert.doesNotMatch(html, /<script>|data-col|hidden.mov|Column 1/);
  assert.match(html, /&#60;script/);
});

test("repeated imports keep prior and following paragraphs and default to append", () => {
  const initial = insertExcerpt("Intro\n\nEnd", "First", 5);
  assert.equal(initial.text, "Intro\n\nFirst\n\nEnd");
  const next = insertExcerpt(initial.text, "Next", initial.caret);
  assert.equal(next.text, "Intro\n\nFirst\n\nNext\n\nEnd");
  assert.equal(insertExcerpt(next.text, "Credits").text, next.text + "\n\nCredits");
});

test("disjoint script excerpts stay in reading order and overlapping selections are imported once",()=>{
  const clips=combineSpans([[15,24]],[2,6]);
  assert.deepEqual(clips,[[2,6],[15,24]]);
  assert.deepEqual(combineSpans(clips,[5,17]),[[2,24]]);
  assert.deepEqual(combineSpans(clips,[0,24]),[[0,24]]);
  assert.deepEqual(clips,[[2,6],[15,24]]);
});


test("import after undo inserts the whole excerpt even with an old caret",()=>{
  const previous=insertExcerpt("","First selection");
  const next=insertExcerpt("","Second",previous.caret);
  assert.equal(next.at,0);
  assert.equal(next.inserted,"Second");
  assert.equal(next.text,"Second");
});
