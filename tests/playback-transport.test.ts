import test from "node:test";
import assert from "node:assert/strict";
import { audioRuns, PlaybackTransport, type AudioMedia, type AudioRun } from "../apps/desktop/renderer/playback-transport";
import { anchoredZoom, followPage, isManualScroll, playheadOffscreen } from "../apps/desktop/renderer/timeline-viewport";
import { createProject, fullRect, ticks } from "../packages/project-core/index";
class FakeAudio implements AudioMedia {
  time = 0; writes: number[] = []; playbackRate = 1; volume = 1; readyState = 4;
  seeking = false; ended = false; error = null; plays = 0; pauses = 0;
  get currentTime() { return this.time; }
  set currentTime(value: number) { this.time = value; this.writes.push(value); }
  async play() { this.plays++; }
  pause() { this.pauses++; }
}
const run = (values: Partial<AudioRun> = {}): AudioRun => ({id:"voice",assetId:"voice",trackId:"audio",start:0,end:10,source:0,speed:1,volume:1,...values});
function rig(runs: AudioRun[]) {
  const media: FakeAudio[] = [], released: AudioMedia[] = [];
  const transport = new PlaybackTransport(runs, () => {const a=new FakeAudio();media.push(a);return a;}, a=>released.push(a));
  return {transport,media,released};
}
test("adjacent source splits share playback without merging real edits or changing project data", () => {
  const p=createProject("Audio");
  p.assets=[{id:"voice",name:"voice.wav",path:"voice.wav",kind:"audio",duration:ticks(20),hasAudio:true}];
  p.clips=[0,1,2].map(i=>({id:String(i),trackId:"audio",assetId:"voice",name:"voice",start:ticks(i),in:ticks(i*2),duration:ticks(1),speed:2,volume:1,muted:false,rect:fullRect(),fit:"contain"}));
  const original=structuredClone(p);
  assert.deepEqual(audioRuns(p),[run({id:"0",end:3,speed:2})]);assert.deepEqual(p,original);
  p.clips[1].in=ticks(7);assert.equal(audioRuns(p).length,3);
  p.clips=structuredClone(original.clips);p.clips[1].volume=.5;assert.equal(audioRuns(p).length,3);
  p.clips[1].muted=true;assert.equal(audioRuns(p).length,2);
  p.tracks.find(t=>t.id==="audio")!.muted=true;assert.equal(audioRuns(p).length,0);
});
test("device startup latency never causes the old recurring catch-up seek loop", () => {
  const {transport:t,media}=rig([run()]);t.start(0,1,0);t.tick(0);
  for(let ms=33;ms<=230;ms+=33){assert.equal(t.tick(ms),0);assert.equal(t.state,"preparing");}
  for(let ms=250;ms<=6000;ms+=33){media[0].time=(ms-230)/1000;assert.equal(t.tick(ms),media[0].time);}
  assert.equal(media[0].plays,1);assert.deepEqual(media[0].writes,[]);assert.equal(t.state,"playing");
});
test("explicit seek and speed changes map source time once, then follow the audio clock", () => {
  const {transport:t,media}=rig([run({start:2,end:8,source:4,speed:2})]);
  t.start(3,.5,0);t.tick(0);assert.equal(media[0].playbackRate,1);assert.deepEqual(media[0].writes,[6]);
  media[0].time=7;assert.equal(t.tick(1000),3.5);
  t.pause();assert.equal(t.tick(2000),3.5);
  t.start(5,2,2000);t.tick(2000);assert.equal(media[0].playbackRate,4);assert.deepEqual(media[0].writes,[6,10]);
  media[0].time=11;assert.equal(t.tick(2250),5.5);
});
test("gaps advance monotonically, preloaded audio remains silent and cut boundaries wait for readiness", () => {
  const {transport:t,media}=rig([run({start:1,end:2,source:5}),run({id:"next",start:3,end:5,source:9})]);
  t.start(0,1,0);t.tick(0);assert.equal(media[0].plays,0);
  assert.equal(t.tick(1500),1);media[0].readyState=1;assert.equal(t.tick(1600),1);assert.equal(media[0].plays,0);
  media[0].readyState=4;t.tick(1700);assert.deepEqual(media[0].writes,[5]);assert.equal(media[0].plays,1);
  media[0].time=6;media[0].ended=true;assert.equal(t.tick(2700),2);
  assert.equal(t.tick(3200),2.5);assert.equal(t.tick(3900),3);t.tick(3933);
  assert.deepEqual(media[1].writes,[9]);assert.equal(media[1].plays,1);
});
test("overlapping effects do not reset the voice clock and retained decoders remain bounded", () => {
  const {transport:t,media,released}=rig([run(),run({id:"sfx",assetId:"sfx",start:1,end:1.5,volume:.2})]);
  t.start(0,1,0);t.tick(0);assert.equal(media.length,2);assert.equal(media[1].plays,0);
  media[0].time=1;t.tick(1000);t.tick(1033);assert.equal(media[1].plays,1);assert.equal(media[1].volume,.2);
  media[0].time=2;t.tick(2000);t.tick(2033);assert.equal(released.length,1);assert.equal(media[0].plays,1);assert.deepEqual(media[0].writes,[]);
  t.dispose();assert.equal(released.length,2);
});
test("failed playback is surfaced and stale async failures cannot stop a restarted transport", async () => {
  let reject!: (reason: Error)=>void;
  const {transport:t,media}=rig([run()]);t.start(0,1,0);t.tick(0);t.pause();
  media[0].play=()=>new Promise((_,fail)=>{reject=fail;});t.start(0,1,1);t.tick(1);
  const old=reject;t.pause();t.start(0,1,2);t.tick(2);old(new Error("cancelled"));await Promise.resolve();assert.equal(t.error,"");
  reject(new Error("device unavailable"));await Promise.resolve();assert.equal(t.state,"error");assert.match(t.error,/device unavailable/);
});
test("timeline zoom preserves pointer time across scroll offsets and clamps only at boundaries", () => {
  for(const left of [0,500,2400])for(const x of [144,300,900]){
    const before=(left+x-144)/55,next=anchoredZoom(55,110,left,x);
    assert.ok(Math.abs((next.scrollLeft+x-144)/next.zoom-before)<1e-9);
    const back=anchoredZoom(next.zoom,55,next.scrollLeft,x);assert.ok(Math.abs(back.scrollLeft-left)<1e-9);
  }
  assert.equal(anchoredZoom(55,1000,500,300).zoom,150);
  assert.equal(anchoredZoom(55,1,0,900).zoom,15);
  assert.equal(anchoredZoom(55,15,0,900).scrollLeft,0);
});


test("startup waits for all audible sources and a real master stall pauses the mix before recovery", () => {
  const {transport:t,media}=rig([run(),run({id:"bed",assetId:"bed",end:5})]);
  t.start(0,1,0);t.tick(0);t.pause();media[1].readyState=1;
  t.start(0,1,1);const starts=media[0].plays;t.tick(1);assert.equal(media[0].plays,starts);assert.equal(t.state,"preparing");
  media[1].readyState=4;t.tick(2);assert.equal(media[0].plays,starts+1);
  media[0].time=1;media[1].time=1;assert.equal(t.tick(1000),1);
  media[0].readyState=2;assert.equal(t.tick(1100),1);assert.equal(t.state,"preparing");
  const paused=media[1].pauses;assert(paused>0);media[0].readyState=4;t.tick(1200);
  media[0].time=1.1;media[1].time=1.1;assert.equal(t.tick(1300),1.1);assert.equal(t.state,"playing");
});

test("a source stops exactly at its out-point even when the next frame tick is late (1.5×)", () => {
  const pending: { fn: () => void; ms: number }[] = [];
  const timers = { set: (fn: () => void, ms: number) => { const t = { fn, ms }; pending.push(t); return t; }, clear: (t: unknown) => { const i = pending.indexOf(t as any); if (i >= 0) pending.splice(i, 1); } };
  const media: FakeAudio[] = [];
  // Clip A ends at source 623.686; the next word in the source starts at 623.74 and is cut from the edit.
  const a = run({ id: "a", start: 0, end: 2, source: 621.686 }), b = run({ id: "b", start: 2, end: 6, source: 700 });
  const t = new PlaybackTransport([a, b], () => { const m = new FakeAudio(); media.push(m); return m; }, () => {}, timers);
  t.start(0, 1.5, 0); t.tick(0); media[0].time = 621.686; t.tick(16); assert.equal(media[0].plays, 1);
  media[0].time = 623.5; t.tick(1260);
  assert.equal(pending.length, 1, "the stop is scheduled ahead of the cut");
  assert.ok(Math.abs(pending[0].ms - ((623.686 - 623.5) / 1.5 * 1000 - 2)) < 1);
  // If the audio is behind (it started late), the timer waits for the rest instead of clipping the word.
  media[0].time = 623.6; pending.shift()!.fn();
  assert.equal(media[0].volume, 1); assert.equal(pending.length, 1, "re-armed for the remaining 86 ms");
  assert.ok(Math.abs(pending[0].ms - ((623.686 - 623.6) / 1.5 * 1000 - 2)) < 1);
  // The frame loop stalls; the timer fires on time and silences the source before "so" at 623.74.
  media[0].time = 623.685; pending.shift()!.fn();
  assert.equal(media[0].volume, 0); assert.ok(media[0].pauses >= 1);
  // The late tick still moves the timeline across the cut, and the paused source never resumes.
  const plays = media[0].plays;
  assert.equal(t.tick(1400), 2); t.tick(1416);
  assert.equal(media[0].plays, plays);
  // Seeking back plays it again at full volume.
  const before = media.length;
  t.start(0.5, 1, 2000); t.tick(2000); t.tick(2016);
  const again = media.slice(before).find(m => m.writes.includes(622.186))!;
  assert.ok(again, "clip A is loaded again at its seek point"); assert.equal(again.volume, 1); assert.equal(again.plays, 1);
});

test("Back to playhead shows only when the playhead line is off screen", () => {
  // 00:00 with a half-pixel scroll left by zooming: the line is drawn at the left edge, so no pill.
  assert.equal(playheadOffscreen(144 - 0.5, 1200), false);
  assert.equal(playheadOffscreen(144, 1200), false);
  assert.equal(playheadOffscreen(1200, 1200), false);
  assert.equal(playheadOffscreen(130, 1200), true);
  assert.equal(playheadOffscreen(1201, 1200), true);
});

test("Following while playing pages near the right edge and ignores the browser's own scroll rounding", () => {
  // 1420 px view at 55 px/s: no page while the playhead is inside, a page 200 px in once it nears the right edge.
  assert.equal(followPage(144 + 20 * 55, 0, 1420), null);
  assert.equal(followPage(144 + 23.9 * 55, 0, 1420), 144 + 23.9 * 55 - 200);
  assert.equal(followPage(144 + 5 * 55, 1000, 1420), Math.max(0, 144 + 5 * 55 - 200), "playhead left of the view: page back");
  assert.equal(followPage(150, 0, 1420), null, "playhead at the start stays put");
  // A scroll the code set (2311.37) reads back rounded to device pixels (2311.5): that is not a person scrolling.
  assert.equal(isManualScroll(2311.5, 2311.37), false);
  assert.equal(isManualScroll(2311, 2311.37), false);
  assert.equal(isManualScroll(2251, 2311.37), true);
});
