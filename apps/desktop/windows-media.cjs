// Sandboxed preload for a dedicated local document. No editor or agent bridge.
const { ipcRenderer, contextBridge } = require("electron");
const send = (event, data = {}) => ipcRenderer.send("recorder:event", { event, ...data });
const inputs = [], meters = [], tracks = new Map(), recorders = [], pending = new Map();
let segment = 0, started, stopped = false, busy = Promise.resolve(), sequence = 0;
let options, prepared = false;
const clock = () => Math.round(performance.now() * 1000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function enqueue(fn) {
  busy = busy.then(fn).catch(async error => {
    send("error", { message: String(error) });
    if (!stopped) await stop().catch(e => send("fatal", { message: String(e) }));
    else send("fatal", { message: String(error) });
  });
}

/** Picture size that gets recorded. H.264 needs whole 16-pixel blocks across and at most 4096 a side and 36,864 blocks.
    Above 30 fps a video chip falls behind on 4K and loses the end, so fewer blocks. */
function pictureSize(width, height, limit, h264, fps) {
  if (!h264) {
    const ratio = Math.min(1, limit / width);
    return [width, height].map(n => Math.max(2, 2 * Math.floor(n * ratio / 2)));
  }
  let across = Math.max(1, Math.floor(Math.min(limit, width) / 16));
  const down = () => Math.max(2, 2 * Math.round(across * 8 * height / width));
  while (across > 1 && (down() > 4096 || across * Math.ceil(down() / 16) > (fps > 30 ? 16000 : 36864))) across--;
  return [across * 16, down()];
}

async function videoInput(role, stream, mirror) {
  const video = document.createElement("video");
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  const region = role === "screen" && options.region;
  const crop = region || { x: 0, y: 0, width: 1, height: 1 };
  const canvas = document.createElement("canvas");
  const size = options.preview ? 720 : 3840;
  [canvas.width, canvas.height] = pictureSize(crop.width * video.videoWidth, crop.height * video.videoHeight, size, options.h264, options.fps);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (mirror) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
  function draw() {
    ctx.drawImage(video, crop.x * video.videoWidth, crop.y * video.videoHeight,
      crop.width * video.videoWidth, crop.height * video.videoHeight, 0, 0, canvas.width, canvas.height);
  }
  draw();
  setInterval(draw, 1000 / (options.preview ? 12 : options.fps));
  const output = canvas.captureStream(options.fps);
  inputs.push(output);
  tracks.set(role, output);
  if (!options.preview && !(role === "camera" && options.cameraBox)) return;
  const channel = options.preview ? role : "box";
  const thumb = document.createElement("canvas");
  thumb.width = Math.min(canvas.width, options.preview ? 720 : 320);
  thumb.height = Math.max(1, Math.round(canvas.height * thumb.width / canvas.width));
  setInterval(() => {
    if (pending.has(channel)) return;
    thumb.getContext("2d").drawImage(canvas, 0, 0, thumb.width, thumb.height);
    pending.set(channel, ++sequence);
    send("frame", { channel, sequence, width: thumb.width, height: thumb.height, image: thumb.toDataURL("image/jpeg", .78) });
  }, 85);
}

function audioInput(role, stream) {
  const track = stream.getAudioTracks()[0];
  if (!track) throw Error("No " + role + " audio stream available");
  const audio = new MediaStream([track]);
  tracks.set(role, audio);
  const ctx = new AudioContext();
  meters.push(ctx);
  const meter = ctx.createAnalyser();
  ctx.createMediaStreamSource(audio).connect(meter);
  const values = new Float32Array(meter.fftSize);
  setInterval(() => {
    meter.getFloatTimeDomainData(values);
    let level = 0;
    for (const value of values) level = Math.max(level, Math.abs(value));
    send("level", { channel: role, level });
  }, 100);
}

async function prepare() {
  const devices = navigator.mediaDevices;
  const screen = ["display", "window"].includes(options.kind);
  if (screen) {
    const stream = await devices.getDisplayMedia({ video: { frameRate: options.fps }, audio: !!options.systemAudio });
    inputs.push(stream);
    if (options.systemAudio) audioInput("system", stream);
    await videoInput("screen", stream, false);
  } else if (options.systemAudio) {
    const stream = await devices.getUserMedia({ audio: { mandatory: { chromeMediaSource: "desktop" } } });
    inputs.push(stream);
    audioInput("system", stream);
  }
  if (options.cameraId) {
    const stream = await devices.getUserMedia({ video: {
      deviceId: { exact: options.cameraId }, width: { ideal: 1920 }, height: { ideal: 1080 },
    } });
    inputs.push(stream);
    await videoInput("camera", stream, options.cameraMirrored);
  }
  if (options.microphone) {
    const stream = await devices.getUserMedia({ audio: {
      ...(options.microphoneId ? { deviceId: { exact: options.microphoneId } } : {}),
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    } });
    inputs.push(stream);
    audioInput("microphone", stream);
  }
  if (!tracks.size) throw Error("Select at least one recording source");
  for (const stream of inputs) for (const track of stream.getTracks()) {
    track.onended = () => enqueue(async () => {
      if (!stopped) throw Error("A selected device or window disconnected. Recording stopped.");
    });
  }
  if (options.preview) return send("preview-ready");
  for (let remaining = options.countdownSeconds; remaining > 0 && !stopped; remaining--) {
    send("countdown", { remaining });
    await wait(1000);
  }
  if (!stopped) { prepared = true; begin(); }
}

function begin() {
  if (!prepared || recorders.length || stopped) return;
  for (const [role, stream] of tracks) {
    const audio = !stream.getVideoTracks().length;
    const writer = new MediaRecorder(stream, audio
      ? { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 192000 }
      : { mimeType: "video/webm;codecs=" + (options.h264 ? "h264" : "vp8"), videoBitsPerSecond: 12000000 });
    const index = segment;
    let writes = Promise.resolve(), failure, queued = 0;
    writer.ondataavailable = ({ data }) => {
      if (!data.size || failure) return;
      queued += data.size;
      if (queued > 64 * 1024 ** 2) {
        failure = Error("Disk cannot keep up with recording. Earlier segments were preserved.");
        enqueue(stop);
        return;
      }
      writes = writes.then(async () => {
        if (!failure) await ipcRenderer.invoke("recorder:write", role, index, await data.arrayBuffer());
        queued -= data.size;
      }).catch(error => { failure = error; enqueue(stop); });
    };
    writer.onerror = () => enqueue(async () => { throw Error("Recorder error on " + role); });
    const done = new Promise(resolve => { writer.onstop = resolve; });
    recorders.push({ writer, finish: async () => {
      if (writer.state !== "inactive") { writer.stop(); await done; }
      await writes;
      if (failure) throw failure;
    } });
  }
  started = clock();
  for (const { writer } of recorders) writer.start(500);
  send("recording");
}
async function pause() {
  if (!recorders.length) return;
  const duration = Math.max(1, clock() - started);
  send("paused");
  await Promise.all(recorders.splice(0).map(r => r.finish()));
  await ipcRenderer.invoke("recorder:segment", segment++, duration);
}
async function stop() {
  if (stopped) return;
  stopped = true;
  await pause();
  for (const stream of inputs) for (const track of stream.getTracks()) track.stop();
  await Promise.all(meters.map(ctx => ctx.close()));
  send("finalize");
}

ipcRenderer.on("recorder:control", (_, message) => {
  if (message.action === "previewAck") {
    if (pending.get(message.channel) === message.sequence) pending.delete(message.channel);
  } else if (message.action === "stop") {
    enqueue(stop);
  } else if (!options?.preview && message.action === "pause") enqueue(pause);
  else if (!options?.preview && message.action === "resume") enqueue(begin);
});

contextBridge.exposeInMainWorld("recorder", {
  devices: async () => (await navigator.mediaDevices.enumerateDevices())
    .map(({ kind, deviceId, label }) => ({ kind, id: deviceId, name: label })),
  start: value => {
    if (options) return;
    options = value;
    prepare().catch(error => enqueue(async () => { if (!stopped) throw error; }));
  },
});
