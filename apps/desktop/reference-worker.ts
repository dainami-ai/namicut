import {parentPort,workerData} from "node:worker_threads";
import {analysePicture,analyseRhythm} from "../../packages/project-core/reference";

// Even a short reference can mean millions of pixel comparisons. Keep the
// editor responsive and release the sample buffers when this job ends.
const {rgb,pcm,channels,start,end,still}=workerData;
parentPort!.postMessage({
  start,end,still,
  picture:rgb?analysePicture(rgb,start,end,still):null,
  audio:pcm?analyseRhythm(pcm,start,channels):null
});
