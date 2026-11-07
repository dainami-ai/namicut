import React, { useMemo, useEffect, useRef, useState } from "react";
import {
  Project,
  Command,
  timelineTranscript,
} from "../../../packages/project-core/index";
import { timelineQuiet, type SpeechRange } from "../../../packages/project-core/speech";
export function TranscriptWords({
  mode = "paragraph",
  project,
  assetIds,
  time,
  selected,
  onSelect,
  seek,
  edit,
  disabled,
}: {
  mode?: "paragraph" | "words";
  project: Project;
  assetIds: string[];
  time: number;
  selected: string[];
  onSelect: (ids: string[]) => void;
  seek: (t: number) => void;
  edit: (c: Command) => Promise<any>;
  disabled: boolean;
}) {
  const list = useMemo(
    () => timelineTranscript(project, assetIds),
    [project, assetIds.join(",")],
  );
  const pauses = useMemo(() => timelineQuiet(project,assetIds),[project,assetIds.join(",")]);
  const sourcePauses = useMemo(() => new Map(project.clips.map(clip=>{
    const rate=clip.speed??1;
    const quiet=project.assets.find(a=>a.id===clip.assetId)?.speech?.quiet??[];
    return [clip.id,quiet.map(r=>({start:clip.start+Math.round((r.start-clip.in)/rate),end:clip.start+Math.round((r.end-clip.in)/rate)}))];
  })),[project]);
  const active = list.findLast((w) => time >= w.start && time < w.end &&
    !sourcePauses.get(w.clipId)?.some(p=>time>=p.start&&time<p.end))?.key;
  const [chosenPause,setChosenPause] = useState<SpeechRange|null>(null);
  const [keepSeconds,setKeepSeconds] = useState("0.2");
  const entries = [
    ...list.map((w,i)=>({kind:"word" as const,w,i,start:w.start})),
    ...pauses.map(p=>({kind:"pause" as const,p,start:p.start})),
  ].sort((a,b)=>a.start-b.start);
  useEffect(()=>{setChosenPause(null);},[project.revision]);
  async function cutPause(keep:number) {
    if(disabled || !chosenPause || !Number.isFinite(keep)) return;
    const length=chosenPause.end-chosenPause.start;
    const retained=Math.max(0,Math.min(length,Math.round(keep*1e6)));
    if(retained<length) await edit({type:"cutRange",start:chosenPause.start+Math.floor(retained/2),end:chosenPause.end-Math.ceil(retained/2),ripple:true});
    setChosenPause(null);
  }
  const root = useRef<HTMLDivElement>(null),
    lastManual = useRef(0),
    anchor = useRef(0),
    drag = useRef<{ start: number; moved: boolean } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    if (!active || Date.now() - lastManual.current < 2000) return;
    const node = root.current?.querySelector(`[data-word="${active}"]`) as
      | HTMLElement
      | undefined;
    if (node && root.current) {
      const box = root.current.getBoundingClientRect(),
        rect = node.getBoundingClientRect();
      if (rect.top < box.top + 25 || rect.bottom > box.bottom - 25)
        root.current.scrollTo({
          top: root.current.scrollTop + rect.top - box.top - box.height * 0.35,
          behavior: "smooth",
        });
    }
  }, [active]);
  useEffect(() => {
    const finish = () => {
      window.setTimeout(() => {
        drag.current = null;
      }, 0);
    };
    window.addEventListener("pointerup", finish);
    return () => window.removeEventListener("pointerup", finish);
  }, []);
  async function remove() {
    if(chosenPause) return cutPause(0);
    if (disabled || !selected.length) return;
    await edit({ type: "cutWords", ids: selected });
    onSelect([]);
  }
  return (
    <div
      ref={root}
      className={`transcript transcript-${mode}`}
      tabIndex={0}
      aria-label="Editable transcript"
      onWheel={() => (lastManual.current = Date.now())}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "INPUT") return;
        if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          e.stopPropagation();
          void remove();
        }
        if ((e.metaKey || e.ctrlKey) && e.key === "a") {
          e.preventDefault();
          e.stopPropagation();
          onSelect(list.map((w) => w.key));
        }
      }}
    >
      {entries.map(entry => {
        if(entry.kind === "pause") {
          const p=entry.p, chosen=chosenPause?.start===p.start&&chosenPause?.end===p.end;
          return <span key={`pause-${p.start}-${p.end}`} className="transcript-pause" style={{display:"inline-block",margin:"4px 3px"}}>
            <button disabled={disabled} aria-pressed={chosen} className={chosen?"chosen":""}
              style={{fontSize:11,opacity:chosen?1:.7,border:"1px dashed var(--border)",borderRadius:5,padding:"3px 7px"}}
              title="Measured quiet audio · Click to keep, shorten or remove"
              onClick={()=>{setChosenPause(chosen?null:p);onSelect([]);seek(p.start);}}>
              Pause · {((p.end-p.start)/1e6).toFixed(1)}s
            </button>
            {chosen && <span role="group" aria-label="Edit pause" style={{display:"inline-flex",gap:4,alignItems:"center",padding:4}}>
              <button onClick={()=>setChosenPause(null)}>Keep</button>
              <input aria-label="Keep pause seconds" type="number" min="0" max={(p.end-p.start)/1e6} step="0.1" value={keepSeconds} onChange={e=>setKeepSeconds(e.target.value)} style={{width:55}}/>
              <span style={{fontSize:11}}>s</span>
              <button disabled={disabled||!keepSeconds.trim()||!Number.isFinite(Number(keepSeconds))} onClick={()=>void cutPause(Number(keepSeconds))}>Shorten</button>
              <button disabled={disabled} onClick={()=>void cutPause(0)}>Remove</button>
            </span>}
          </span>;
        }
        const {w,i}=entry;
        return (
        <React.Fragment key={w.key}>
          {(!i || list[i - 1].assetId !== w.assetId) && (
            <span className="transcript-source">
              {project.assets
                .find((a) => a.id === w.assetId)
                ?.name.replace(/\.(m4a|mov|mp4|wav)$/i, "")}
            </span>
          )}
          {mode === "paragraph" &&
            i > 0 &&
            list[i - 1].assetId === w.assetId &&
            (w.start - list[i - 1].end > 1000000 ||
              (/[.!?]$/.test(list[i - 1].text) && i % 14 < 5)) && (
              <span className="transcript-paragraph-break" />
            )}
          {editing === w.key ? (
            <input
              autoFocus
              className="transcript-word-edit"
              key={w.key}
              defaultValue={w.text}
              aria-label="Correct transcript word"
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setEditing(null);
              }}
              onBlur={(e) => {
                setEditing(null);
                if (e.target.value.trim() && e.target.value !== w.text)
                  void edit({
                    type: "wordText",
                    id: w.id,
                    text: e.target.value,
                  });
              }}
            />
          ) : (
            <button
              data-word={w.key}
              key={w.key}
              className={`${selected.includes(w.key) ? "chosen" : ""} ${w.key === active ? "current-word" : ""}`}
              disabled={disabled}
              title="Click to seek · Drag or Shift-click to select · Double-click to correct"
              onPointerDown={(e) => {
                if (e.button === 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey)
                  drag.current = { start: i, moved: false };
              }}
              onPointerEnter={(e) => {
                if (drag.current && e.buttons === 1) {
                  drag.current.moved = true;
                  const a = Math.min(drag.current.start, i),
                    b = Math.max(drag.current.start, i);
                  onSelect(list.slice(a, b + 1).map((word) => word.key));
                }
              }}
              onDoubleClick={() => setEditing(w.key)}
              onClick={(e) => {
                setChosenPause(null);
                if (drag.current?.moved) {
                  drag.current = null;
                  return;
                }
                if (e.shiftKey) {
                  const a = Math.min(anchor.current, i),
                    b = Math.max(anchor.current, i);
                  onSelect([
                    ...new Set(list.slice(a, b + 1).map((w) => w.key)),
                  ]);
                } else {
                  anchor.current = i;
                  onSelect(
                    e.metaKey || e.ctrlKey
                      ? selected.includes(w.key)
                        ? selected.filter((id) => id !== w.key)
                        : [...selected, w.key]
                      : [w.key],
                  );
                  seek(w.start);
                }
              }}
            >
              {w.text}
            </button>
          )}
        </React.Fragment>
      );})}
      {!list.length && (
        <div className="empty-library">
          Transcribe a source on your timeline to edit through its words.
        </div>
      )}
    </div>
  );
}
