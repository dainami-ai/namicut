import { TakePlayer } from "./recorded-clips";
import React from "react";
import type { Command, Project } from "../../../packages/project-core/index";
import { clock, media } from "./scenes-ui";

/** A clip recorded in this Record material window: its Material (the screen, else the camera) and its camera. */
export type MaterialClip = { assetId: string; name: string; cameraId?: string; audioIds?:string[] };

/** Record material's "Recorded clips": what this window saved, in order. They are Materials, not takes: no timeline actions. */
export function MaterialClips({ project, clips, edit }: { project: Project; clips: MaterialClip[]; edit:(c:Command)=>Promise<any> }) {
  const [preview,setPreview]=React.useState<MaterialClip>();
  return <section className="st-clips st-mat-clips" aria-label="Recorded clips">
    <div className="st-head"><h2>Recorded clips</h2></div>
    <div className="st-clips-tray">
      {!clips.length && <p>No recordings yet.</p>}
      {clips.map((clip) => {
        const asset = project.assets.find((a) => a.id === clip.assetId);
        const face = clip.cameraId && clip.cameraId !== clip.assetId ? clip.cameraId : "";
        return <figure key={clip.assetId}>
          <button className="st-thumb" aria-label={"Preview "+clip.name} onClick={()=>setPreview(clip)}>
            {asset?.kind === "video" ? <video className="s" src={media(clip.assetId) + "#t=0.5"} preload="metadata" muted tabIndex={-1} />
              : <span className="s audio">Audio</span>}
            {face && <video className="c" src={media(face) + "#t=0.5"} preload="metadata" muted tabIndex={-1} />}
            {asset && <time>{clock(asset.duration)}</time>}
          </button>
          <figcaption><strong title={clip.name}>{clip.name}</strong></figcaption>
        </figure>;
      })}
    </div>
    {preview && <TakePlayer material project={project} edit={edit} close={()=>setPreview(undefined)}
      clip={{scene:{id:preview.assetId,name:preview.name},take:{id:preview.assetId,name:preview.name,
        assetIds:[preview.assetId,...(preview.cameraId?[preview.cameraId]:[]),...preview.audioIds??[]]}}}/>}
  </section>;
}
