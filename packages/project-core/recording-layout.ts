import type { Clip, LayoutSegment, Project, Take } from "./index";
import { backgroundFields } from "./backgrounds";
import { kindLabel, isPortrait, layoutKinds, type LayoutKind, type LayoutOptions, type LayoutStyle } from "./layout-kinds";
import { sceneSpan, sceneSpans } from "./scenes";
import { cutLayouts, layoutGaps } from "./layouts";

export type RecordingStyle = Pick<LayoutStyle,"padding"|"cameraSize"|"cameraShape">;
export type RecordingTemplate = LayoutOptions & {
  version: 1;
  id: string;
  name: string;
  kind: LayoutKind;
  style: RecordingStyle;
  background: Pick<LayoutSegment,typeof backgroundFields[number]>;
};
export type RecordingCommand =
  | {type:"recordingDefault"; id:string}
  | {type:"recordingCustom"; layout:RecordingTemplate}
  | {type:"recordingTemplate"; template:RecordingTemplate; useDefault:boolean}
  | {type:"takeLayout"; takeId:string; id:string; replace?:boolean}
  | {type:"materialLayout"; assetIds:string[]; id:string};

export const recordingPreset = (p:Project,id?:string) =>
  p.recordingTemplates?.find(t=>t.id===id) ?? p.recordingCustom?.find(t=>t.id===id);

export const knownLayout = (p:Project,id:string) => id==="auto" || layoutKinds.includes(id as LayoutKind)
  || !!recordingPreset(p,id);

export function recordingSection(p:Project, id:string, clips:Clip[], start:number, duration:number): LayoutSegment | undefined {
  if (id==="auto") return;
  const template=recordingPreset(p,id);
  const screen=clips.some(c=>c.trackId==="video"), camera=clips.some(c=>c.trackId==="camera");
  if (!screen && !camera) return;
  // A two-source preset still needs to show something when a source was off or failed.
  const kind=!camera ? "screen" : !screen ? "camera" : template?.kind ?? id as LayoutKind;
  const segment:LayoutSegment={id:crypto.randomUUID(),name:template?.name ?? kindLabel(kind,isPortrait(p.canvas)),
    start,duration,kind,transitionIn:"cut",recordingLayoutId:id};
  if (template) {
    const {position,split,cameraFirst,style,background}=structuredClone(template);
    Object.assign(segment,background,{position,split,cameraFirst,recordingStyle:style});
  }
  return segment;
}

/** Apply in gaps only. Manual layouts always win, including on retakes and material drops. */
export function placeRecordingLayout(p:Project,id:string|undefined,clips:Clip[],start:number,end:number) {
  if (!id || id==="auto" || end<=start) return;
  for (const gap of layoutGaps(p,end)) {
    const at=Math.max(start,gap.start), stop=Math.min(end,gap.start+gap.duration);
    if (at>=stop) continue;
    const section=recordingSection(p,id,clips,at,stop-at);
    if (section) (p.layouts??=[]).push(section);
  }
}

export function takeLayoutRange(p:Project,take:Take) {
  const scene=p.scenes?.find(s=>s.selectedTakeId===take.id);
  const span=scene && sceneSpan(p,scene);
  if (!span) return;
  const {start,end}=span;
  const sections=p.layouts?.filter(l=>l.start<end && l.start+l.duration>start) ?? [];
  const manual=sections.length>1 || sections.some(l=>!l.recordingLayoutId || l.start!==start || l.duration!==end-start);
  const overlaps=sceneSpans(p).some(s=>s.scene.id!==scene.id && s.start<end && s.end>start);
  return {start,end,manual,overlaps,sections,clips:p.clips.filter(c=>c.instanceId===scene.instanceId)};
}

export function changeRecordingLayout(p:Project,cmd:RecordingCommand) {
  if (cmd.type==="recordingCustom") {
    if (!cmd.layout || knownLayout(p,cmd.layout.id)) throw Error("Invalid recording layout");
    // A new default must never change a retake, an earlier edit or a later material insertion.
    const used = new Set([
      ...p.assets, ...p.takes, ...(p.layouts ?? []), ...p.takes.flatMap(t=>t.edit?.layouts ?? []),
    ].map(item=>item.recordingLayoutId));
    p.recordingCustom = (p.recordingCustom ?? []).filter(t=>used.has(t.id));
    p.recordingCustom.push({...structuredClone(cmd.layout), name:"Custom"});
    p.recordingDefault = cmd.layout.id;
    return;
  }
  if (cmd.type==="recordingTemplate") {
    const t=structuredClone(cmd.template);
    if (!t || knownLayout(p,t.id) || typeof cmd.useDefault!=="boolean") throw Error("Invalid recording template");
    if (p.recordingTemplates?.some(v=>v.name.toLowerCase()===t.name.toLowerCase())) throw Error("Choose another template name");
    (p.recordingTemplates??=[]).push(t);
    if (cmd.useDefault) p.recordingDefault=t.id;
    return;
  }
  if (!knownLayout(p,cmd.id)) throw Error("Recording layout not found");
  if (cmd.type==="recordingDefault") { p.recordingDefault=cmd.id; return; }
  if (cmd.type==="materialLayout") {
    if (!Array.isArray(cmd.assetIds) || !cmd.assetIds.length || cmd.assetIds.length>2) throw Error("Choose a recorded material");
    for (const id of cmd.assetIds) {
      const asset=p.assets.find(a=>a.id===id && a.kind==="video" && a.recordingLayoutId!==undefined);
      if (!asset) throw Error("Recorded material not found");
      asset.recordingLayoutId=cmd.id;
    }
    return;
  }
  const take=p.takes.find(t=>t.id===cmd.takeId);
  const range=take && takeLayoutRange(p,take);
  if (!take || !range || range.overlaps) throw Error("Choose a non-overlapping recording on the timeline");
  if (range.manual && cmd.replace!==true) throw Error("This take has edited layout sections");
  cutLayouts(p,range.start,range.end,false);
  take.recordingLayoutId=cmd.id;
  placeRecordingLayout(p,cmd.id,range.clips,range.start,range.end);
}
