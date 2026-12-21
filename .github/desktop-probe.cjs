// Only the isolated QA branch uses this driver. No recording leaves the hosted runner.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
assert(process.platform==="win32" && process.env.RUNNER_ENVIRONMENT==="github-hosted" &&
  process.env.GITHUB_REF==="refs/heads/codex/testingbot-qa" && process.env.GITHUB_REPOSITORY==="dainami-ai/namicut");
const ffmpeg=path.resolve("native/windows-x64/media-tools/ffmpeg.exe");
const generate=(filter,file)=>execFileSync(ffmpeg,["-v","error","-f","lavfi","-i",filter,"-t","40",file]);
generate("color=black:s=320x240:r=30,drawbox=color=white:t=fill:enable='lt(mod(t,2),0.3)'","fake-flash.y4m");
generate("aevalsrc='if(lt(mod(t,2),0.3),0.45*sin(2*PI*880*t),0)':s=48000","fake-cue.wav");
function patch(file, changes) {
  let text=fs.readFileSync(file,"utf8");
  for(const [from,to] of changes){
    assert(text.includes(from),from);
    text=text.replaceAll(from,to);
  }
  new Function(text);
  fs.writeFileSync(file,text);
}
// Left is the camera file. Right flashes when the actual incoming test tone is present.
// A single-clock control distinguishes independent fake-device pacing from recorder drift.
patch("dist/windows-media.cjs",[
  ['let segment = 0', 'let probeMeter, probeSamples, previousFlash = false, previousTone = false; let segment = 0'],
  ['const values = new Float32Array(meter.fftSize);', 'const values = new Float32Array(meter.fftSize); probeMeter = meter; probeSamples = new Float32Array(meter.fftSize);'],
  ['0, 0, canvas.width, canvas.height);', `0, 0, canvas.width, canvas.height);
    if(role==="camera" && !options.preview && probeMeter){
      const flash=ctx.getImageData(1,1,1,1).data[0]>140;
      probeMeter.getFloatTimeDomainData(probeSamples);
      const tone=probeSamples.some(s=>Math.abs(s)>0.09);
      if (recorders.length && ((flash&&!previousFlash)||(tone&&!previousTone)))
        console.log("QA input "+JSON.stringify([segment,Math.round((clock()-started)/1000),flash&&!previousFlash,tone&&!previousTone]));
      previousTone=tone;
      previousFlash=flash;
      ctx.save();
      ctx.resetTransform();
      ctx.fillStyle=tone?"white":"black";
      ctx.fillRect(canvas.width/2,0,canvas.width/2,canvas.height);
      ctx.restore();
    }`],
]);
patch("scripts/test-desktop.cjs",[
  ['require("../dist/main.cjs");',`app.on("web-contents-created",(_,web)=>web.on("console-message",(event,level,message)=>{
    const line=event.message || message;
    if(typeof line==="string"&&line.startsWith("QA input "))console.log(line);
  }));require("../dist/main.cjs");`],
 ['["window", "camera"]','["camera"]'],
 ['phase === "window");','phase !== "camera");'],
 ['exercisePhase(phase, 90000)','exercisePhase(phase, 170000)'],
 ['app.commandLine.appendSwitch("use-fake-device-for-media-stream");',`{
    app.commandLine.appendSwitch("use-fake-device-for-media-stream");
    app.commandLine.appendSwitch("use-file-for-fake-video-capture",path.resolve("fake-flash.y4m"));
    app.commandLine.appendSwitch("use-file-for-fake-audio-capture",path.resolve("fake-cue.wav"));
  }`],
]);
patch("scripts/test-windows-recording.cjs",[
 ['const camera = sources.cameras.find', 'console.log("Synthetic media",sources.cameras.map(d=>path.basename(d.name)),sources.microphones.map(d=>path.basename(d.name))); const camera = sources.cameras.find'],
 ['width: 400, height: 300,','width: 400, height: 300, frame:false, center:true,'],
 ['<h1>Window test</h1>', '<div style="position:fixed;left:0;top:0;width:36%;height:100%;background:blue"></div>'],
 ['await delay(1300);','await delay(windowOnly ? 1300 : 15000);'],
 ['n >= 2.5 && n < 3.4','windowOnly ? n >= 2.5 && n < 3.4 : n >= 29.9 && n < 31'],
 ['const originals =', 'if (!windowOnly) console.log("Saved lengths",lengths); if (!windowOnly) await ('+measure.toString()+')(take,ffmpeg,run,path,assert);\n      const originals ='],
 ['assert.ok(pixel[0] < 60 && pixel[1] > 190 && pixel[2] < 60, "Expected generated green window");',`
        const crop = process.env.TEST_PHASE === "crop";
        console.log("Centre RGB",Array.from(pixel));
        assert.ok(pixel[0]<60 && (crop ? pixel[2]>190 && pixel[1]<60 : pixel[1]>190 && pixel[2]<60));
        if(options.kind==="display"){
          const display=(await call("sources")).displays[0];
          const size=options.region || {width:display.logicalWidth,height:display.logicalHeight};
          const dims=(await run(ffprobe,["-v","error","-select_streams","v:0","-show_entries","stream=width,height","-of","csv=p=0",path.join(take,"screen.mov")])).stdout.trim();
          console.log("Recorded",process.env.TEST_PHASE,dims,"scale",display.pixelScale);
          assert.equal(dims,[size.width,size.height].map(x=>Math.floor(x*display.pixelScale/2)*2).join(","));
        }`],
 ['await record({ kind: "window", sourceId: source.id }, ["screen"]);',`
    if(process.env.TEST_PHASE==="window")await record({kind:"window",sourceId:source.id},["screen"]);
    else{
      const {displays}=await call("sources");
      assert.equal(displays.length,1);
      const d=displays[0];
      const region={x:Math.floor(d.logicalWidth/2)-170,y:Math.floor(d.logicalHeight/2)-50,width:120,height:100};
      await record({kind:"display",sourceId:d.id,...(process.env.TEST_PHASE==="crop"?{region}:{})},["screen"]);
    }`],
]);
async function measure(take,ffmpeg,run,path,assert){
  const decode=async (file,args)=>(await run(ffmpeg,["-v","error","-i",path.join(take,file),...args,"-"],{encoding:"buffer",maxBuffer:8000000,windowsHide:true})).stdout;
  const half=async x=>decode("camera.mov",["-vf","fps=30,crop=iw/2:ih:"+x+":0,scale=1:1","-pix_fmt","gray","-f","rawvideo"]);
  const video=await half("iw/2"), independent=await half("0");
  const audio=await decode("microphone.m4a",["-ac","1","-ar","16000","-f","s16le"]);
  const onsets=(n,rate,lit)=>{
    let previous=true;const markers=[];
    for(let i=0;i<n;i++){
      const pulse=lit(i);
      if(pulse&&!previous&&(!markers.length||i/rate-markers.at(-1)>0.5))markers.push(i/rate);
      previous=pulse;
    }
    return markers;
  };
  const flashes=onsets(video.length,30,i=>video[i]>140);
  const tones=onsets(Math.floor(audio.length/160),200,i=>{
    for(let j=0;j<80;j++)if(Math.abs(audio.readInt16LE(160*i+2*j))>3000)return true;
    return false;
  });
  const original=onsets(independent.length,30,i=>independent[i]>140);
  console.log("Cue lists (s)",JSON.stringify({independentCamera:original,control:flashes,tones}));
  const offsets=flashes.map(f=>Math.round(1000*(tones.reduce((a,b)=>Math.abs(b-f)<Math.abs(a-f)?b:a,Infinity)-f)));
  console.log("Single-clock control cue count",flashes.length,tones.length,"tone minus flash ms",JSON.stringify(offsets));
  assert.ok(flashes.length>=12 && tones.length>=12,"Missing generated cues");
  assert.ok(offsets.every(t=>Math.abs(t)<150),"Investigate cue spread, including fake device initialization");
}
