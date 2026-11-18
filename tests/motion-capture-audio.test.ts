import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { capturePixels } from "../packages/motion/capture-pixels";
import { audioClipFilter } from "../packages/motion/audio-mix";
import { binary } from "../packages/project-core/store";
import { ticks, type Clip } from "../packages/project-core/index";

test("capture normalizes Retina dimensions and display-profile colours without losing alpha", async () => {
  const original = { r: 71, g: 215, b: 181, alpha: .5 };
  const displayPng = await sharp({ create: { width: 256, height: 144, channels: 4, background: original } })
    .withIccProfile("p3").png().toBuffer();
  const png = await capturePixels(displayPng, { width: 128, height: 72 });
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 128);
  assert.equal(meta.height, 72);
  const pixel = await sharp(png).raw().toBuffer();
  [71, 215, 181, 128].forEach((value, i) => assert.ok(Math.abs(pixel[i] - value) <= 2, `channel ${i}: ${pixel[i]}`));
});

test("normal-speed audio preserves pulse timing including clip placement", () => {
  const clip: Clip = { id: "pulse", assetId: "audio", name: "Pulse", trackId: "audio", start: ticks(.25), in: 0, duration: ticks(2), rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "contain", volume: 1, muted: false };
  const pcm = execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "lavfi", "-i",
    "aevalsrc=if(between(t\\,1\\,1.05)\\,0.5*sin(2*PI*1000*t)\\,0):s=48000:d=2",
    "-filter_complex", audioClipFilter(clip, 0), "-map", "[a0]", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"]);
  let first = -1;
  for (let i = 0; i < pcm.length / 4; i++) if (Math.abs(pcm.readFloatLE(i * 4)) > .03) { first = i / 48000; break; }
  assert.ok(Math.abs(first - 1.25) < .001, `Pulse moved to ${first}`);
});


test("sub-millisecond audio placement preserves the exact 48kHz sample boundary", () => {
  const clip: Clip = {id:"split",assetId:"audio",name:"Split",trackId:"audio",start:466667,in:0,duration:100000,rect:{x:0,y:0,width:1,height:1},fit:"contain",volume:1,muted:false};
  const pcm=execFileSync(binary("ffmpeg"),["-v","error","-f","lavfi","-i","aevalsrc=0.5:s=48000:d=0.1","-filter_complex",audioClipFilter(clip,0),"-map","[a0]","-ac","1","-ar","48000","-f","f32le","pipe:1"]);
  let first=-1;
  for(let i=0;i<pcm.length/4;i++)if(Math.abs(pcm.readFloatLE(i*4))>.03){first=i;break;}
  assert.equal(first,22400); // A millisecond-rounded delay incorrectly starts at sample 22416.
});
