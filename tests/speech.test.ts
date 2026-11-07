import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,writeFile,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SpeechEnergy, repairWordTimings, splitCaptionAtQuiet, timelineQuiet } from "../packages/project-core/speech";
import { decodeSpeechBoundaries } from "../apps/desktop/speech-audio";
import { binary } from "../packages/project-core/store";
import { activeCaption } from "../packages/project-core/captions";
import { createProject, apply, ticks } from "../packages/project-core/index";

function fixture() {
  // Actual sampled PCM: harmonic voiced sections, 1 s quiet, a soft long word,
  // and a short 100 ms internal closure that must never become a pause cut.
  const samples=new Int16Array(16000*5);
  let noise=11;
  for(let i=0;i<samples.length;i++) {
    const t=i/16000;
    noise=(Math.imul(noise,1664525)+1013904223)|0;
    const hiss=(noise/2147483648)*.0001;
    const voiced=(t>=.4&&t<1.4)||(t>=2.4&&t<4.6&&!(t>=3.3&&t<3.4));
    const amplitude=t<1.4?.12:.007;
    samples[i]=Math.round(32767*(hiss+(voiced?amplitude*(Math.sin(2*Math.PI*140*t)+.3*Math.sin(2*Math.PI*280*t)):0)));
  }
  return samples;
}
function wav(samples:Int16Array) {
  const b=Buffer.alloc(44+samples.length*2);
  b.write("RIFF");b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(samples.length*2,40);
  samples.forEach((v,i)=>b.writeInt16LE(v,44+i*2));return b;
}
function analysis() { const a=new SpeechEnergy();for(const n of fixture())a.push(n/32768);return a.finish(); }
test("real PCM quiet boundaries protect soft long words and short internal closures",()=>{
  const a=analysis();
  assert.equal(a.duration,ticks(5));
  assert.equal(a.quiet.length,1); // 400 ms leading/trailing breath room is deliberately retained.
  assert.ok(a.quiet[0].start>=ticks(1.4)&&a.quiet[0].start<=ticks(1.5));
  assert.ok(a.quiet[0].end>=ticks(2.3)&&a.quiet[0].end<=ticks(2.4));
  assert.ok(!a.quiet.some(r=>r.start<ticks(4.6)&&r.end>ticks(2.4)));
  const words=[{id:"one",text:"hello",start:ticks(.4),end:ticks(2.2)}, {id:"long",text:"extraordinary",start:ticks(2.4),end:ticks(4.6)}];
  const repaired=repairWordTimings(words,a);
  assert.equal(repaired[0].end,a.quiet[0].start);
  assert.deepEqual(repaired[1],words[1]);
  assert.equal(words[0].end,ticks(2.2));
});
test("local FFmpeg decoder analyzes WAV samples without changing the original",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"nami-speech-"));
  try {
    const file=path.join(dir,"speech-like.wav");
    const original=wav(fixture());
    await writeFile(file,original);
    const result=await decodeSpeechBoundaries(file,binary("ffmpeg"));
    assert.deepEqual(result,analysis());
    assert.deepEqual(await readFile(file),original);
  } finally {await rm(dir,{recursive:true,force:true});}
});
test("silent and uniformly noisy PCM are conservative, not hallucinated speech boundaries",()=>{
  const silence=new SpeechEnergy(),noise=new SpeechEnergy();
  for(let i=0;i<16000;i++){silence.push(0);noise.push(i%2?.02:-.02);}
  assert.deepEqual(silence.finish().quiet,[{start:0,end:ticks(1)}]);
  assert.deepEqual(noise.finish().quiet,[]);
});
test("caption pieces blank actual silence even when a recognizer token bridges it",()=>{
  const a=analysis(),cue={id:"c",text:"hello there",start:ticks(.4),duration:ticks(4.2)};
  const pieces=splitCaptionAtQuiet(cue,a.quiet);
  assert.equal(pieces.length,2);
  assert.ok(pieces.every(p=>!a.quiet.some(q=>p.start<q.end&&p.start+p.duration>q.start)));
  assert.equal(cue.duration,ticks(4.2));
});
test("pause mapping follows trims and speed, while another audible voice prevents a destructive cut",()=>{
  let p=createProject("Pauses");
  p=apply(p,{type:"import",assets:[{id:"a",name:"voice",path:"voice.wav",kind:"audio",hasAudio:true,duration:ticks(5)}]},p.revision);
  (p.assets[0] as any).speech=analysis();
  p.clips[0].in=ticks(1);p.clips[0].start=ticks(3);p.clips[0].speed=2;p.clips[0].duration=ticks(2);
  const quiet=timelineQuiet(p,["a"]);
  assert.equal(quiet.length,1);
  assert.equal(quiet[0].start,ticks(3)+(analysis().quiet[0].start-ticks(1))/2);
  p.assets.push({id:"b",name:"second voice",path:"other.wav",kind:"audio",hasAudio:true,duration:ticks(5)});
  p.clips.push({...p.clips[0],id:"second",assetId:"b"});
  assert.deepEqual(timelineQuiet(p,["a","b"]),[]);
  p.clips[1].muted=true;
  assert.deepEqual(timelineQuiet(p,["a","b"]),quiet);
});

test("repair removes existing linked captions from measured silence and preserves source/text",()=>{
  let p=createProject("Existing caption repair");
  p=apply(p,{type:"import",assets:[{id:"a",name:"voice",path:"voice.wav",kind:"audio",hasAudio:true,duration:ticks(5)}]},p.revision);
  const words=[{id:"hello",assetId:"a",text:"hello",start:ticks(.4),end:ticks(2.2)},{id:"there",assetId:"a",text:"there",start:ticks(2.4),end:ticks(4.6)}];
  p=apply(p,{type:"transcript",assetId:"a",words},p.revision);
  p=apply(p,{type:"captions",assetId:"a",wordsPerCaption:5},p.revision);
  assert.ok(activeCaption(p,ticks(1.9)));
  const before=structuredClone(p),a=analysis();
  p=apply(p,{type:"transcript",assetId:"a",words:repairWordTimings(words,a),analysis:a},p.revision);
  assert.equal(activeCaption(p,ticks(1.9)),undefined);
  assert.ok(activeCaption(p,ticks(1)));
  assert.ok(activeCaption(p,ticks(3)));
  assert.deepEqual(p.transcript.map(w=>[w.id,w.text]),words.map(w=>[w.id,w.text]));
  assert.equal(p.assets[0].path,before.assets[0].path);
  assert.ok(activeCaption(before,ticks(1.9)));
});
test("caption grouping does not repeat both phrases across a meaningful quiet gap shorter than 500ms",()=>{
  let p=createProject("Short meaningful gap");
  p=apply(p,{type:"import",assets:[{id:"a",name:"voice",path:"voice.wav",kind:"audio",hasAudio:true,duration:ticks(2)}]},p.revision);
  const a={version:1 as const,method:"conservative-energy" as const,duration:ticks(2),quiet:[{start:ticks(1),end:ticks(1.3)}],activity:[{start:0,end:ticks(1)},{start:ticks(1.3),end:ticks(2)}]};
  p=apply(p,{type:"transcript",assetId:"a",analysis:a,words:[{id:"before",assetId:"a",text:"before",start:ticks(.5),end:ticks(1)},{id:"after",assetId:"a",text:"after",start:ticks(1.3),end:ticks(1.6)}]},p.revision);
  p=apply(p,{type:"captions",assetId:"a",wordsPerCaption:5},p.revision);
  assert.equal(activeCaption(p,ticks(.8))?.text,"before");
  assert.equal(activeCaption(p,ticks(1.15)),undefined);
  assert.equal(activeCaption(p,ticks(1.4))?.text,"after");
});
