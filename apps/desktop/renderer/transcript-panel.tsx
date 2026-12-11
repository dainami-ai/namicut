import React, { useMemo, useEffect, useRef, useState } from "react";
import { type Project, type Command, wordRanges, seconds } from "../../../packages/project-core/index";
import { readingTranscript, transcriptGaps, type TranscriptGap } from "../../../packages/project-core/speech";
import type { TranscriptionQueueState } from "./transcription-ui";
export type TranscriptRange={start:number;end:number};
type PlaybackWord=ReturnType<typeof readingTranscript>[number];
type UntranscribedClipItem={clipId:string;assetId:string;name:string;start:number;duration:number};
type Entry={kind:"word";word:PlaybackWord;index:number;start:number;key:string}
  |{kind:"gap";gap:TranscriptGap;start:number;key:string}
  |{kind:"cut";id:string;start:number;key:string}
  |{kind:"untranscribed-clip";clip:UntranscribedClipItem;start:number;key:string};
const anchor=(w:PlaybackWord)=>"word:"+(w.instanceId||w.clipId)+":"+w.id;
const strip=(el:HTMLElement)=>el.textContent?.replaceAll("\u200b","")||"";
function formatShortDuration(us:number){
  const s=Math.max(0,seconds(us));
  if(s<60)return `${s.toFixed(1)}s`;
  const m=Math.floor(s/60),rem=Math.round(s%60);
  return `${m}:${String(rem).padStart(2,"0")}`;
}
function selectionOffsets(el:HTMLElement){
  const s=window.getSelection();if(!s?.rangeCount)return [strip(el).length,strip(el).length];
  const r=s.getRangeAt(0);if(!el.contains(r.startContainer)||!el.contains(r.endContainer))return [strip(el).length,strip(el).length];
  const before=r.cloneRange();before.selectNodeContents(el);before.setEnd(r.startContainer,r.startOffset);
  const start=before.toString().replaceAll("\u200b","").length;
  return [start,start+r.toString().replaceAll("\u200b","").length];
}
function caret(el:HTMLElement,a:number,b=a){
  if(!el.firstChild)el.textContent="\u200b";
  const range=document.createRange(),node=el.firstChild!;
  range.setStart(node,Math.min(a,node.textContent?.length||0));range.setEnd(node,Math.min(b,node.textContent?.length||0));
  const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);
}
// Highlight changes only at word/gap boundaries; do not rebuild thousands of buttons at video frame rate.
export function TranscriptWords(props:Parameters<typeof TranscriptWordsBody>[0]) {
  const latest=useRef(props);latest.current=props;
  const list=useMemo(()=>readingTranscript(props.project,props.assetIds),[props.project,props.assetIds.join(",")]);
  const gaps=useMemo(()=>transcriptGaps(props.project,props.assetIds),[props.project,props.assetIds.join(",")]);
  const interval=list.findLast(w=>w.intervals.some(r=>props.time>=r.start&&props.time<r.end))?.intervals.find(r=>props.time>=r.start&&props.time<r.end);
  const gap=gaps.find(g=>props.time>=g.start&&props.time<g.end);
  const time=interval?.start??gap?.start??-1;
  const handlers=useMemo(()=>({
    onSelect:(ids:string[])=>latest.current.onSelect(ids),seek:(t:number)=>latest.current.seek(t),
    edit:(c:Command)=>latest.current.edit(c),onFormattingChange:(v:boolean)=>latest.current.onFormattingChange(v),
    onTogglePlayback:()=>latest.current.onTogglePlayback(),onRangeSelect:(r:TranscriptRange|null)=>latest.current.onRangeSelect(r),
    onTranscribeAsset:(assetId:string)=>latest.current.onTranscribeAsset?.(assetId),
    onCancelAsset:(assetId:string)=>latest.current.onCancelAsset?.(assetId),
  }),[]);
  return <StableTranscriptWords {...props} {...handlers} time={time}/>;
}
const StableTranscriptWords=React.memo(TranscriptWordsBody,(a,b)=>Object.keys({...a,...b}).every(key=>{
  const x=a[key as keyof typeof a],y=b[key as keyof typeof b];
  return x===y || (["assetIds","selected","timelineRange"].includes(key)&&JSON.stringify(x)===JSON.stringify(y));
}));
function TranscriptWordsBody({project,assetIds,time,selected,onSelect,seek,edit,disabled,
  formatting,onFormattingChange,onTogglePlayback,onRangeSelect,timelineRange,
  queue,onTranscribeAsset,onCancelAsset,
}:{
  project:Project;assetIds:string[];time:number;selected:string[];onSelect:(ids:string[])=>void;
  seek:(t:number)=>void;edit:(c:Command)=>Promise<any>;disabled:boolean;
  formatting:boolean;onFormattingChange:(v:boolean)=>void;onTogglePlayback:()=>void;
  onRangeSelect:(r:TranscriptRange|null)=>void;timelineRange?:TranscriptRange|null;
  queue?:TranscriptionQueueState;onTranscribeAsset?:(assetId:string)=>unknown;onCancelAsset?:(assetId:string)=>unknown;
}){
  const list=useMemo(()=>readingTranscript(project,assetIds),[project,assetIds.join(",")]);
  const gaps=useMemo(()=>transcriptGaps(project,assetIds),[project,assetIds.join(",")]);
  const untranscribedClips=useMemo<UntranscribedClipItem[]>(()=>{
    const hasWords=new Set(project.transcript.map(w=>w.assetId));
    const seen=new Set<string>();
    const out:UntranscribedClipItem[]=[];
    const clips=[...project.clips]
      .filter(c=>c.sourceStream!=="picture"&&c.assetId&&assetIds.includes(c.assetId)&&!hasWords.has(c.assetId))
      .filter(c=>!c.muted&&c.volume!==0&&!project.tracks.find(t=>t.id===c.trackId)?.muted)
      .sort((a,b)=>a.start-b.start);
    for(const c of clips){
      const asset=project.assets.find(a=>a.id===c.assetId&&a.hasAudio);
      if(!asset||seen.has(asset.id))continue;
      // Show inline cards for camera/screen/speech clips (not silent or music-only beds when speech exists, unless active in queue).
      const activeOrQueued=queue?.active?.assetId===asset.id||queue?.queued.some(q=>q.assetId===asset.id);
      if(c.trackId==="audio"&&!activeOrQueued&&project.clips.some(x=>x.trackId==="camera"||x.trackId==="video"))continue;
      seen.add(asset.id);
      out.push({clipId:c.id,assetId:asset.id,name:asset.name.replace(/\.[^.]+$/,""),start:c.start,duration:c.duration});
    }
    return out;
  },[project,assetIds.join(","),queue?.active?.assetId,queue?.queued.length]);
  const entries:Entry[]=useMemo(()=>[
    ...list.map((word,index)=>({kind:"word" as const,word,index,start:word.start,key:anchor(word)})),
    ...gaps.map(gap=>{const after=list.find(w=>w.start>=gap.end),before=list.findLast(w=>w.end<=gap.start);return {
      kind:"gap" as const,gap,start:gap.start,key:"gap:"+(after?anchor(after):"end")+":"+(before?anchor(before):"start")};}),
    ...untranscribedClips.map(clip=>({kind:"untranscribed-clip" as const,clip,start:clip.start,key:"untranscribed:"+clip.assetId})),
    ...(project.removedMedia||[]).filter(c=>!c.parentId&&c.clips.some(x=>x.assetId&&assetIds.includes(x.assetId)))
      .map(c=>({kind:"cut" as const,id:c.id,start:c.at,key:"cut:"+c.id})),
  ].sort((a,b)=>a.start-b.start||({cut:0,gap:1,"untranscribed-clip":2,word:3}[a.kind]-{cut:0,gap:1,"untranscribed-clip":2,word:3}[b.kind])),[list,gaps,untranscribedClips,project.removedMedia]);
  const active=list.findLast(w=>w.intervals.some(r=>time>=r.start&&time<r.end))?.key;
  const activeGap=gaps.find(g=>time>=g.start&&time<g.end);
  const [chosenGap,setChosenGap]=useState<TranscriptGap|null>(null);
  const [menu,setMenu]=useState<{x:number;y:number;entry:Entry}|null>(null);
  const [editing,setEditing]=useState<string|null>(null),cancelCorrection=useRef(false);
  const root=useRef<HTMLDivElement>(null),manual=useRef(0),anchorIndex=useRef(0);
  const drag=useRef<{index:number;moved:boolean}|null>(null);
  const drafts=useRef(new Map<string,string>()),pendingFocus=useRef<string|null>(null);
  useEffect(()=>{setChosenGap(null);},[project.revision]);
  useEffect(()=>{drafts.current.clear();setEditing(null);setMenu(null);},[project.id]);
  useEffect(()=>{
    if(!timelineRange)return;
    onSelect(list.filter(w=>w.start<timelineRange.end&&w.end>timelineRange.start).flatMap(w=>w.pieceKeys));setChosenGap(null);
  },[timelineRange?.start,timelineRange?.end]);
  useEffect(()=>{
    if(!formatting){const el=document.activeElement as HTMLElement;if(el?.matches(".transcript-spacing"))el.blur();return;}
    if(document.activeElement?.matches(".transcript-spacing"))return;
    const word=list.find(w=>w.pieceKeys.some(k=>selected.includes(k)))||list.find(w=>w.key===active)||list[0];
    const key=pendingFocus.current||(word&&anchor(word));pendingFocus.current=null;
    const node=[...(root.current?.querySelectorAll<HTMLElement>("[data-spacing]")||[])].find(el=>el.dataset.spacing===key);
    if(node){node.focus();caret(node,strip(node).length);}
  },[formatting]);
  // Follow the current line until the reader scrolls by hand; play, F or the pill turn following back on.
  const follow=useRef(true);
  const [away,setAway]=useState<"up"|"down"|null>(null);
  // Between words, the current line is the last word already spoken (or the first word).
  const currentNode=()=>{
    const key=active??(activeGap?undefined:(list.findLast(w=>w.start<=time)??list[0])?.key);
    return key?[...(root.current?.querySelectorAll<HTMLElement>("[data-word]")||[])].find(n=>n.dataset.word===key)
      :activeGap?root.current?.querySelector<HTMLElement>('[data-gap="'+activeGap.start+'"]'):null;
  };
  const measureAway=()=>{
    const node=currentNode();
    if(!node||!root.current){setAway(null);return;}
    const a=root.current.getBoundingClientRect(),b=node.getBoundingClientRect();
    setAway(b.bottom<a.top?"up":b.top>a.bottom?"down":null);
  };
  const toCurrent=()=>{
    const node=currentNode();
    if(node&&root.current){const a=root.current.getBoundingClientRect(),b=node.getBoundingClientRect();if(b.top<a.top+15||b.bottom>a.bottom-15)root.current.scrollTop+=b.top-a.top-a.height*.3;}
  };
  useEffect(()=>{
    if(!formatting&&follow.current)toCurrent();
    measureAway();
  },[active,activeGap?.start,formatting]);
  useEffect(()=>{
    const back=()=>{follow.current=true;toCurrent();measureAway();};
    window.addEventListener("nami:follow-playhead",back);
    return()=>window.removeEventListener("nami:follow-playhead",back);
  });
  useEffect(()=>{
    const close=(e:MouseEvent)=>{if(!(e.target as HTMLElement).closest(".transcript-menu"))setMenu(null);};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")setMenu(null);};
    const up=()=>window.setTimeout(()=>{drag.current=null;},0);
    window.addEventListener("mousedown",close);window.addEventListener("keydown",key);window.addEventListener("pointerup",up);
    return()=>{window.removeEventListener("mousedown",close);window.removeEventListener("keydown",key);window.removeEventListener("pointerup",up);};
  },[]);
  const piecesByKey = useMemo(() => new Map(list.flatMap(w => w.pieceKeys.map(k => [k, w.pieceKeys] as const))), [list]);
  const allPieces = (ids: string[]) => [...new Set(ids.flatMap(id => piecesByKey.get(id) ?? [id]))];
  function chooseWords(keys:string[]){
    const ids = allPieces(keys);
    onSelect(ids);setChosenGap(null);const ranges=wordRanges(project,ids);
    onRangeSelect(ranges.length?{start:ranges[0].start,end:ranges.at(-1)!.end}:null);
  }
  async function remove(gap=chosenGap,keys=selected){
    const ids = allPieces(keys);
    if(disabled||gap?.kind==="untranscribed")return;setMenu(null);const start=gap?.start??wordRanges(project,ids)[0]?.start;
    if(gap)await edit({type:"cutRange",start:gap.start,end:gap.end,ripple:true});
    else if(ids.length)await edit({type:"cutWords",ids});
    onSelect([]);onRangeSelect(null);setChosenGap(null);if(start!==undefined)seek(start);
  }
  function insertSpace(el:HTMLElement,text:string){
    const [a,b]=selectionOffsets(el),value=strip(el).slice(0,a)+text+strip(el).slice(b);if(value.length>2000)return;
    el.textContent=value||"\u200b";drafts.current.set(el.dataset.spacing!,value);caret(el,a+text.length);
  }
  function spacingKey(e:React.KeyboardEvent<HTMLSpanElement>){
    e.stopPropagation();const el=e.currentTarget;
    if(e.key==="Escape"){e.preventDefault();el.blur();onFormattingChange(false);if(el.previousElementSibling?.matches("button"))(el.previousElementSibling as HTMLButtonElement).focus();return;}
    if(e.code==="Space"||e.key==="Enter"){e.preventDefault();insertSpace(el,e.key==="Enter"?"\n":" ");return;}
    if(e.key==="Backspace"||e.key==="Delete"){
      e.preventDefault();let[a,b]=selectionOffsets(el);if(a===b){if(e.key==="Backspace")a=Math.max(0,a-1);else b=Math.min(strip(el).length,b+1);}caret(el,a,b);insertSpace(el,"");return;
    }
    if(!e.shiftKey&&["ArrowLeft","ArrowRight"].includes(e.key)){
      const[a,b]=selectionOffsets(el),slots=[...root.current!.querySelectorAll<HTMLElement>("[data-spacing]")],i=slots.indexOf(el);
      const next=e.key==="ArrowLeft"&&a===0&&b===0?slots[i-1]:e.key==="ArrowRight"&&a===strip(el).length&&a===b?slots[i+1]:null;
      if(next){e.preventDefault();pendingFocus.current=next.dataset.spacing!;next.focus();caret(next,e.key==="ArrowLeft"?strip(next).length:0);}
    }
  }
  return <><div ref={root} className={"transcript transcript-paragraph"+(formatting?" formatting":"")}
    tabIndex={0} aria-label="Editable transcript" onWheel={()=>{manual.current=Date.now();follow.current=false;}}
    onScroll={measureAway} onMouseDown={e=>{if(e.target===e.currentTarget)follow.current=false;}}
    onKeyDown={e=>{
      if((e.target as HTMLElement).closest("input,[contenteditable=true]"))return;
      if(e.code==="Space"){e.preventDefault();e.stopPropagation();if(!e.repeat&&!disabled)onTogglePlayback();}
      if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();e.stopPropagation();if(!e.repeat)void remove();}
      if(e.metaKey&&!e.ctrlKey&&e.key==="a"){e.preventDefault();e.stopPropagation();chooseWords(list.map(w=>w.key));}
    }}>
    {entries.map((entry,n)=>{
      if(entry.kind==="untranscribed-clip"){
        const c=entry.clip;
        const isActive=queue?.active?.assetId===c.assetId;
        const isQueued=!isActive&&!!queue?.queued.some(q=>q.assetId===c.assetId);
        const err=queue?.errors?.[c.assetId];
        const pct=isActive?(queue?.active?.percent??0):0;
        return <span key={entry.key} className="transcript-inline-slot">
          <button
            className={"transcript-untranscribed-pill"+(isActive||isQueued?" working":"")+(err?" failed":"")}
            data-untranscribed-asset={c.assetId}
            title={isActive?`${c.name} · ${queue?.active?.message||"Transcribing…"} · Click to seek`:isQueued?`${c.name} · Queued for transcription`:err?`${c.name} · ${err} · Click to retry`:`${c.name} (${formatShortDuration(c.duration)}) · Click to transcribe`}
            onClick={()=>{
              seek(c.start);
              if(!isActive&&!isQueued&&onTranscribeAsset)void onTranscribeAsset(c.assetId);
            }}
          >
            {isActive&&<i className="transcript-pill-fill" style={{width:`${Math.max(8,pct)}%`}} aria-hidden="true"/>}
            <span className="transcript-pill-dot" aria-hidden="true"/>
            <span className="transcript-pill-label">
              {isActive?`Transcribing${pct?` ${pct}%`:"…"}`:isQueued?"Queued…":err?"Retry transcribe":`Transcribe · ${formatShortDuration(c.duration)}`}
            </span>
          </button>
          {(isActive||isQueued)&&onCancelAsset&&(
            <button
              className="transcript-pill-cancel"
              aria-label={`Cancel transcribing ${c.name}`}
              title="Cancel transcription"
              onClick={e=>{e.stopPropagation();void onCancelAsset(c.assetId);}}
            >×</button>
          )}
        </span>;
      }
      const word=entry.kind==="word"?entry.word:null;
      const chosen=word?word.pieceKeys.some(k=>selected.includes(k)):entry.kind==="gap"?chosenGap===entry.gap:false;
      const current=word?active===word.key:entry.kind==="gap"?activeGap===entry.gap:false;
      const spacing=drafts.current.get(entry.key)??project.transcriptSpacing?.[entry.key]??" ";
      const paragraph=n>0&&word&&entries[n-1].kind==="word"
        && /[.!?]$/.test((entries[n-1] as Extract<Entry,{kind:"word"}>).word.text)&&word.start-entries[n-1].start>2_000_000;
      return <React.Fragment key={entry.kind==="word"?entry.word.key:entry.key}>
        {paragraph&&<span className="transcript-paragraph-break"/>}
        <span className="transcript-pair">
        {word&&editing===word.key?<input autoFocus className="transcript-word-edit" aria-label="Correct transcript word"
          defaultValue={word.text} onKeyDown={e=>{e.stopPropagation();if(e.key==="Enter")e.currentTarget.blur();if(e.key==="Escape"){cancelCorrection.current=true;e.currentTarget.blur();}}}
          onBlur={e=>{setEditing(null);if(!cancelCorrection.current&&e.currentTarget.value.trim()&&e.currentTarget.value.trim()!==word.text)void edit({type:"wordText",id:word.id,text:e.currentTarget.value.trim()});cancelCorrection.current=false;}}/>
        :<button disabled={disabled} data-word={word?.key} data-word-id={word?.id} data-gap={entry.kind==="gap"?entry.gap.start:undefined}
          data-cut={entry.kind==="cut"?entry.id:undefined}
          className={(word?"transcript-word":entry.kind==="gap"?"transcript-gap":"transcript-cut-marker")
            +(chosen?" chosen":"")+(current?" "+(word?"current-word":"current-gap"):"")+(word?.uncertain?" uncertain-word":"")}
          aria-current={current?"true":undefined} aria-pressed={chosen}
          aria-label={entry.kind==="word"?undefined:entry.kind==="cut"?"Deleted media. Right-click to restore":entry.gap.kind==="quiet"?"Pause":"No transcribed words"}
          title={word?(word.uncertain?"Uncertain timing · ":"")+"Click to seek · Right-click to edit word"
            :entry.kind==="cut"?"Right-click to restore media":entry.kind==="gap"&&entry.gap.kind==="quiet"?"Pause · Click to seek":"No transcribed words · Not verified silence"}
          onContextMenu={e=>{e.preventDefault();e.stopPropagation();setMenu({x:e.clientX,y:e.clientY,entry});}}
          onPointerDown={e=>{if(word&&e.button===0&&!e.shiftKey)drag.current={index:(entry as Extract<Entry,{kind:"word"}>).index,moved:false};}}
          onPointerEnter={e=>{if(word&&drag.current&&e.buttons===1){drag.current.moved=true;const a=Math.min(drag.current.index,(entry as Extract<Entry,{kind:"word"}>).index),b=Math.max(drag.current.index,(entry as Extract<Entry,{kind:"word"}>).index);chooseWords(list.slice(a,b+1).map(w=>w.key));}}}
          onDoubleClick={()=>{if(word){cancelCorrection.current=false;setEditing(word.key);}}}
          onClick={e=>{
            onFormattingChange(false);setMenu(null);
            if(entry.kind==="cut"){seek(entry.start);return;}
            if(entry.kind==="gap"){onSelect([]);setChosenGap(entry.gap);seek(entry.start);onRangeSelect(entry.gap);return;}
            if(drag.current?.moved){drag.current=null;return;}
            const i=entry.index;
            if(e.shiftKey)chooseWords(list.slice(Math.min(i,anchorIndex.current),Math.max(i,anchorIndex.current)+1).map(w=>w.key));
            else{anchorIndex.current=i;chooseWords(e.metaKey||e.ctrlKey?(entry.word.pieceKeys.some(k=>selected.includes(k))?selected.filter(id=>!entry.word.pieceKeys.includes(id)):[...selected,entry.word.key]):[entry.word.key]);seek(entry.start);}
          }}>
          {word?word.text:entry.kind==="gap"&&entry.gap.kind==="untranscribed"?<span className="unknown-gap-line" aria-hidden="true"/>
            :<span className={entry.kind==="gap"?"pause-dots":"join-dots"} aria-hidden="true"><i/><i/><i/></span>}
        </button>}
        <span contentEditable={!disabled} suppressContentEditableWarning spellCheck={false} role="textbox"
          aria-label={"Spacing after "+(word?.text||(entry.kind==="gap"?"pause":"deleted join"))}
          data-spacing={entry.key} className="transcript-spacing"
          onFocus={()=>{onFormattingChange(true);manual.current=Date.now();}}
          onKeyDown={spacingKey}
          onBeforeInput={e=>{e.preventDefault();const data=(e.nativeEvent as InputEvent).data;if(data&&/^\s+$/.test(data))insertSpace(e.currentTarget,data.replace(/\r/g,""));}}
          onPaste={e=>{e.preventDefault();const text=e.clipboardData.getData("text/plain");if(/^\s*$/.test(text))insertSpace(e.currentTarget,text.replace(/\r/g,""));}}
          onBlur={e=>{const whitespace=strip(e.currentTarget);drafts.current.set(entry.key,whitespace);
            if(whitespace!==(project.transcriptSpacing?.[entry.key]??" "))
              void edit({type:"transcriptSpacing",key:entry.key,whitespace}).then(result=>{if(result!==null)drafts.current.delete(entry.key);});
            else drafts.current.delete(entry.key);
            if(!(e.relatedTarget as HTMLElement)?.closest(".transcript-spacing,[data-format-toggle]"))onFormattingChange(false);
          }}>{spacing||"\u200b"}</span>
        </span>
      </React.Fragment>;
    })}
    {!list.length&&!untranscribedClips.length&&<div className="transcript-empty">{assetIds.some(id=>project.assets.find(a=>a.id===id)?.speech)?"No speech detected in the selected audio.":"Transcribe your timeline audio to get started."}</div>}
    {menu&&<div role="menu" className="editor-context-menu transcript-menu" style={{left:Math.max(8,Math.min(menu.x,window.innerWidth-225)),top:Math.max(8,Math.min(menu.y,window.innerHeight-130))}}>
      {menu.entry.kind==="cut"?<button role="menuitem" onClick={async()=>{const entry=menu.entry;if(entry.kind!=="cut")return;setMenu(null);await edit({type:"restoreMedia",id:entry.id});onRangeSelect(null);}}>Bring back cut part</button>
        :<>{menu.entry.kind==="word"&&<button role="menuitem" onClick={()=>{const entry=menu.entry;if(entry.kind==="word"){cancelCorrection.current=false;setEditing(entry.word.key);}setMenu(null);}}>Edit word</button>}
        <button role="menuitem" disabled={menu.entry.kind==="gap"&&menu.entry.gap.kind==="untranscribed"} onClick={()=>void remove(menu.entry.kind==="gap"?menu.entry.gap:null,menu.entry.kind==="word"?[menu.entry.word.key]:[])}>Delete</button></>}
    </div>}
  </div>
  {away&&<button className="playhead-pill transcript-pill" onClick={()=>window.dispatchEvent(new Event("nami:follow-playhead"))}>
    {away==="up"?"↑":"↓"} Back to current line <kbd className="keybox">F</kbd>
  </button>}
  </>;
}
