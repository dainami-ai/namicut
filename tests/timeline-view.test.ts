import test from "node:test";
import assert from "node:assert/strict";
import { packTimelineRows, timelineWordIndex, timelineWordBlocks } from "../apps/desktop/renderer/timeline-view";
import { createProject, type Project } from "../packages/project-core/index";

test("overlapping clips use separate view rows, adjacent clips reuse rows without mutations", () => {
  const clips = [
    {id:"whoosh",start:5_170_000,duration:570_000},
    {id:"voice",start:0,duration:9_000_000},
    {id:"impact",start:3_580_000,duration:2_120_000},
    {id:"next",start:5_700_000,duration:1_000_000},
  ];
  const before=structuredClone(clips), rows=packTimelineRows(clips);
  assert.equal(rows.length,3);
  assert.deepEqual(rows.map(row=>row.map(c=>c.id)),[["voice"],["impact","next"],["whoosh"]]);
  for(const row of rows) for(let i=1;i<row.length;i++) assert.ok(row[i-1].start+row[i-1].duration<=row[i].start);
  assert.deepEqual(clips,before);
  assert.equal(rows.flat().find(c=>c.id==="voice"),clips[1]);
  assert.deepEqual(packTimelineRows([...clips].reverse()).map(r=>r.map(c=>c.id)),rows.map(r=>r.map(c=>c.id)));
});

test("timeline word strips use occurrence timing through trims and speed, including muted sources", () => {
  const p=createProject("Words");
  p.clips=[{id:"one",assetId:"source",trackId:"audio",name:"Voice",start:4_000_000,in:1_000_000,duration:1_000_000,speed:2,muted:true,volume:1,rect:{x:0,y:0,width:1,height:1},fit:"contain"}];
  p.transcript=[{id:"w1",assetId:"source",text:"hello",start:500_000,end:1_500_000},{id:"w2",assetId:"source",text:"again",start:1_500_000,end:2_500_000},{id:"outside",assetId:"source",text:"later",start:4_000_000,end:5_000_000}] as Project["transcript"];
  p.clips.push({...p.clips[0],id:"repeat",start:8_000_000});
  const index=timelineWordIndex(p), words=index.get("one")!;
  assert.deepEqual(words.map(w=>[w.key,w.start,w.end]),[["one-w1",4_000_000,4_250_000],["one-w2",4_250_000,4_750_000]]);
  assert.equal(index.get("repeat")![0].start,8_000_000);
  const blocks=timelineWordBlocks(words,30);
  assert.equal(blocks.length,1);assert.equal(blocks[0].text,"hello again");
  assert.equal(blocks[0].start,4_000_000);assert.equal(blocks[0].end,4_750_000);
  assert.equal(timelineWordBlocks(words,300).length,2);
  assert.equal(words[0].text,"hello");
});
