import { shortcuts } from "./shortcuts";
import React, { useMemo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { viewTime, wordAtTime, rowAtOffset, TRANSCRIPT_ANCHOR, type ViewFrom } from "./view-time";
import { type Project, type Command, wordRanges, seconds } from "../../../packages/project-core/index";
import { readingTranscript, transcriptGaps, type TranscriptGap } from "../../../packages/project-core/speech";
export type TranscriptRange={start:number;end:number};
type PlaybackWord=ReturnType<typeof readingTranscript>[number];
type Entry={kind:"word";word:PlaybackWord;index:number;start:number;key:string}
  |{kind:"gap";gap:TranscriptGap;start:number;key:string}
  |{kind:"cut";id:string;start:number;key:string};
const anchor=(w:PlaybackWord)=>"word:"+(w.instanceId||w.clipId)+":"+w.id;
const strip=(el:HTMLElement)=>el.textContent?.replaceAll("\u200b","")||"";
function clockLabel(us:number){
  const total = Math.floor(seconds(us));
  return [Math.floor(total/60),total%60].map(n=>String(n).padStart(2,"0")).join(":");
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
  const list=useMemo(()=>readingTranscript(props.project,props.assetIds,props.clipsView),[props.project,props.clipsView,props.assetIds.join(",")]);
  const gaps=useMemo(()=>transcriptGaps(props.project,props.assetIds),[props.project,props.assetIds.join(",")]);
  const interval=list.findLast(w=>w.intervals.some(r=>props.time>=r.start&&props.time<r.end))?.intervals.find(r=>props.time>=r.start&&props.time<r.end);
  const gap=gaps.find(g=>props.time>=g.start&&props.time<g.end);
  const time=interval?.start??gap?.start??-1;
  const handlers=useMemo(()=>({
    onSelect:(ids:string[])=>latest.current.onSelect(ids),seek:(t:number)=>latest.current.seek(t),
    edit:(c:Command)=>latest.current.edit(c),onFormattingChange:(v:boolean)=>latest.current.onFormattingChange(v),
    onTogglePlayback:()=>latest.current.onTogglePlayback(),onRangeSelect:(r:TranscriptRange|null)=>latest.current.onRangeSelect(r),
  }),[]);
  return <StableTranscriptWords {...props} {...handlers} time={time}/>;
}
const StableTranscriptWords=React.memo(TranscriptWordsBody,(a,b)=>Object.keys({...a,...b}).every(key=>{
  const x=a[key as keyof typeof a],y=b[key as keyof typeof b];
  return x===y || (["assetIds","selected","timelineRange"].includes(key)&&JSON.stringify(x)===JSON.stringify(y));
}));
function TranscriptWordsBody({project,assetIds,time,selected,onSelect,seek,edit,disabled,
  formatting,onFormattingChange,onTogglePlayback,onRangeSelect,timelineRange,
  clipsView,showHeadings,
}:{
  project:Project;assetIds:string[];time:number;selected:string[];onSelect:(ids:string[])=>void;
  seek:(t:number)=>void;edit:(c:Command)=>Promise<any>;disabled:boolean;
  formatting:boolean;onFormattingChange:(v:boolean)=>void;onTogglePlayback:()=>void;
  onRangeSelect:(r:TranscriptRange|null)=>void;timelineRange?:TranscriptRange|null;
  clipsView:boolean;showHeadings:boolean;
}){
  const list=useMemo(()=>readingTranscript(project,assetIds,clipsView),[project,clipsView,assetIds.join(",")]);
  const gaps=useMemo(()=>transcriptGaps(project,assetIds),[project,assetIds.join(",")]);
  const names = useMemo(()=>new Map(project.assets.map(a=>[a.id,a.name.replace(/\.[^.]+$/,"")])),[project.assets]);
  const entries:Entry[]=useMemo(()=>{
    // Place gap and restore controls next to their actual neighbours. A passage
    // may contain pauses, and simultaneous speakers have separate reading order.
    const timed = list.map((word,index)=>({kind:"word" as const,word,index,start:word.start,key:anchor(word)}));
    const byTime = [...timed].sort((a,b)=>a.start-b.start);
    const markers:Entry[]=[
      ...gaps.map(gap=>{const after=byTime.find(w=>w.start>=gap.end),before=byTime.findLast(w=>w.word.end<=gap.start);return {
        kind:"gap" as const,gap,start:gap.start,key:"gap:"+(after?.key??"end")+":"+(before?.key??"start")};}),
      ...(project.removedMedia||[]).filter(c=>!c.parentId&&c.clips.some(x=>x.assetId&&assetIds.includes(x.assetId)))
        .map(c=>({kind:"cut" as const,id:c.id,start:c.at,key:"cut:"+c.id})),
    ];
    const before = new Map<number,Entry[]>();
    for(const marker of markers.sort((a,b)=>a.start-b.start)) {
      const i = byTime.find(w=>w.start>=marker.start)?.index ?? timed.length;
      const bucket = before.get(i) ?? [];
      bucket.push(marker);
      before.set(i,bucket);
    }
    return [...timed.flatMap((w,i)=>[...(before.get(i)??[]),w]),...(before.get(timed.length)??[])];
  },[list,gaps,project.removedMedia]);
  const active=list.findLast(w=>w.intervals.some(r=>time>=r.start&&time<r.end))?.key;
  const activeGap=gaps.find(g=>time>=g.start&&time<g.end);
  const [chosenGap,setChosenGap]=useState<TranscriptGap|null>(null);
  const [menu,setMenu]=useState<{x:number;y:number;entry:Entry}|null>(null);
  const [editing,setEditing]=useState<string|null>(null),cancelCorrection=useRef(false);
  const root=useRef<HTMLDivElement>(null),anchorIndex=useRef(0);
  const drag=useRef<{from:number;at:number;moved:boolean;x:number;y:number;frame:number}|null>(null);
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
  // The shared view time (view-time.ts): scrolling here by hand moves the timeline to the same word, and the other way.
  const listRef=useRef(list);listRef.current=list;
  const formattingRef=useRef(formatting);formattingRef.current=formatting;
  const wordNodes=useRef<HTMLElement[]>([]),target=useRef(-1),handUntil=useRef(0),readFrame=useRef(0);
  useLayoutEffect(()=>{wordNodes.current=[...(root.current?.querySelectorAll<HTMLElement>("[data-word]")||[])];});
  function showTime(t:number,from:ViewFrom){
    const el=root.current,words=listRef.current;if(!el||formattingRef.current||!words.length)return;
    const node=el.querySelector<HTMLElement>('[data-word="'+CSS.escape(words[wordAtTime(words,t)].key)+'"]');if(!node)return;
    const a=el.getBoundingClientRect(),b=node.getBoundingClientRect();
    if(from==="seek"&&b.top>=a.top+15&&b.bottom<=a.bottom-15)return;
    // Round up: the word's top lands on or just above the anchor line, so reading the line back finds the same word.
    const top=Math.ceil(Math.max(0,Math.min(el.scrollHeight-el.clientHeight,el.scrollTop+b.top-a.top-el.clientHeight*TRANSCRIPT_ANCHOR)));
    if(from==="play"&&top===target.current)return;
    target.current=top;el.scrollTo({top,behavior:from==="play"?"smooth":"auto"});
  }
  useEffect(()=>{showTime(viewTime.get(),"play");return viewTime.subscribe((t,from)=>{if(from!=="transcript")showTime(t,from);});},[]);
  // Only a wheel, touch or scrollbar drag is a person scrolling; scrolls the code starts never stop following.
  const hand=()=>{handUntil.current=performance.now()+250;};
  function readTime(){
    readFrame.current=0;const el=root.current,nodes=wordNodes.current;if(!el||!nodes.length)return;
    const y=el.getBoundingClientRect().top+el.clientHeight*TRANSCRIPT_ANCHOR+1;
    const node=nodes[rowAtOffset(nodes.length,i=>nodes[i].getBoundingClientRect().top,y)];
    target.current=-1;viewTime.follow(false);viewTime.set(Number(node.dataset.start),"transcript");
  }
  useEffect(()=>{
    const close=(e:MouseEvent)=>{if(!(e.target as HTMLElement).closest(".transcript-menu"))setMenu(null);};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")setMenu(null);};
    const up=()=>{const d=drag.current;if(d)cancelAnimationFrame(d.frame);window.setTimeout(()=>{if(drag.current===d)drag.current=null;},0);};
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
  /** Where a point falls in reading order: a whole number is on that word, a half is the space after it. */
  function wordAt(x:number,y:number){
    const nodes=wordNodes.current;let lo=0,hi=nodes.length;
    while(lo<hi){const mid=(lo+hi)>>1,r=nodes[mid].getBoundingClientRect();
      if(r.bottom<=y||(r.top<=y&&r.left<=x))lo=mid+1;else hi=mid;}
    if(!lo)return -0.5;
    const r=nodes[lo-1].getBoundingClientRect(),i=list.findIndex(w=>w.key===nodes[lo-1].dataset.word);
    return y<r.bottom&&x<r.right?i:i+0.5;
  }
  function startDrag(e:React.PointerEvent){
    const el=root.current!,box=el.getBoundingClientRect(),hit=e.target as HTMLElement;
    if(formatting||e.button!==0||e.shiftKey||e.metaKey||e.ctrlKey||hit.closest("input,.transcript-menu,.speech-heading"))return;
    if(e.clientX>box.left+el.clientWidth)return; // the scrollbar
    const from=wordAt(e.clientX,e.clientY);
    drag.current={from,at:from,moved:false,x:e.clientX,y:e.clientY,frame:0};
  }
  // Runs on the window, so a fast drag, a drag over spaces and one past the panel's edge all keep selecting.
  const dragTo=useRef<()=>void>(()=>{});
  dragTo.current=()=>{
    const d=drag.current,el=root.current;if(!d||!el)return;
    const at=wordAt(d.x,d.y);if(at===d.at)return;
    d.at=at;d.moved=true;setMenu(null);
    const a=Math.ceil(Math.min(d.from,at)),b=Math.floor(Math.max(d.from,at));
    chooseWords(list.slice(Math.max(0,a),b+1).map(w=>w.key));
    anchorIndex.current=Math.max(0,Math.min(list.length-1,at<d.from?Math.floor(d.from):Math.ceil(d.from)));
  };
  useEffect(()=>{
    const scroll=()=>{
      const d=drag.current,el=root.current;if(!d||!el)return;
      const box=el.getBoundingClientRect(),over=d.y<box.top+18?d.y-box.top-18:d.y>box.bottom-18?d.y-box.bottom+18:0;
      d.frame=over?requestAnimationFrame(scroll):0;
      if(over&&d.moved){el.scrollTop+=Math.sign(over)*Math.min(14,2+Math.abs(over)/4);dragTo.current();}
    };
    const move=(e:PointerEvent)=>{
      const d=drag.current;if(!d)return;
      if(!(e.buttons&1)){cancelAnimationFrame(d.frame);drag.current=null;return;}
      d.x=e.clientX;d.y=e.clientY;dragTo.current();if(!d.frame)scroll();
    };
    window.addEventListener("pointermove",move);
    return()=>{window.removeEventListener("pointermove",move);if(drag.current)cancelAnimationFrame(drag.current.frame);};
  },[]);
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
    tabIndex={0} aria-label="Editable transcript" onWheel={hand} onTouchMove={hand}
    onScroll={()=>{if(performance.now()<handUntil.current&&!readFrame.current)readFrame.current=requestAnimationFrame(readTime);}}
    onPointerDown={startDrag}
    onMouseDown={e=>{
      if(e.target===e.currentTarget)handUntil.current=Infinity;
      // Keep the keyboard on the transcript, so Delete always cuts the words just selected.
      if(drag.current){e.preventDefault();e.currentTarget.focus({preventScroll:true});}
    }}
    onClick={e=>{
      if(formatting||drag.current?.moved||(e.target as HTMLElement).closest("button,input,.transcript-menu"))return;
      if(drag.current){onSelect([]);setChosenGap(null);onRangeSelect(null);}
    }} onMouseUp={()=>{handUntil.current=performance.now()+250;}}
    onKeyDown={e=>{
      if((e.target as HTMLElement).closest("input,[contenteditable=true]"))return;
      if(e.code==="Space"){e.preventDefault();e.stopPropagation();if(!e.repeat&&!disabled)onTogglePlayback();}
      if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();e.stopPropagation();if(!e.repeat)void remove();}
      if(shortcuts.primary(e)&&e.key.toLowerCase()==="a"){e.preventDefault();e.stopPropagation();chooseWords(list.map(w=>w.key));}
    }}>
    {entries.map((entry,index)=>{
      const word=entry.kind==="word"?entry.word:null;
      const chosen=word?word.pieceKeys.some(k=>selected.includes(k)):entry.kind==="gap"?chosenGap===entry.gap:false;
      const current=word?active===word.key:entry.kind==="gap"?activeGap===entry.gap:false;
      const spacing=drafts.current.get(entry.key)??project.transcriptSpacing?.[entry.key]??" ";
      // Keep leading pause and restore markers under the first heading.
      const headingWord = index===0 ? list[0] : word;
      const prev = entry.kind==="word" ? list[entry.index-1] : undefined;
      const paragraph = headingWord && (index===0 || (prev && prev.group!==headingWord.group));
      return <React.Fragment key={entry.kind==="word"?entry.word.key:entry.key}>
        {paragraph&&!showHeadings&&prev&&<span className="transcript-paragraph-break"/>}
        {paragraph&&showHeadings&&headingWord&&<span className="speech-heading"><span title={names.get(headingWord.assetId)}>{names.get(headingWord.assetId)}</span>
          <button className="speech-time" title="Seek to passage" onClick={()=>seek(headingWord.groupStart)}>{clockLabel(headingWord.groupStart)}</button></span>}
        <span className="transcript-pair">
        {word&&editing===word.key?<input autoFocus className="transcript-word-edit" aria-label="Correct transcript word"
          defaultValue={word.text} onKeyDown={e=>{e.stopPropagation();if(e.key==="Enter")e.currentTarget.blur();if(e.key==="Escape"){cancelCorrection.current=true;e.currentTarget.blur();}}}
          onBlur={e=>{setEditing(null);if(!cancelCorrection.current&&e.currentTarget.value.trim()&&e.currentTarget.value.trim()!==word.text)void edit({type:"wordText",id:word.id,text:e.currentTarget.value.trim()});cancelCorrection.current=false;}}/>
        :<button data-word={word?.key} data-word-id={word?.id} data-start={word?.start} data-gap={entry.kind==="gap"?entry.gap.start:undefined}
          data-cut={entry.kind==="cut"?entry.id:undefined}
          className={(word?"transcript-word":entry.kind==="gap"?"transcript-gap":"transcript-cut-marker")
            +(chosen?" chosen":"")+(current?" "+(word?"current-word":"current-gap"):"")+(word?.uncertain?" uncertain-word":"")}
          aria-current={current?"true":undefined} aria-pressed={chosen}
          aria-label={entry.kind==="word"?undefined:entry.kind==="cut"?"Deleted media. Right-click to restore":entry.gap.kind==="quiet"?"Pause":"No transcribed words"}
          title={word?(word.uncertain?"Uncertain timing · ":"")+"Click to seek · Right-click to edit word"
            :entry.kind==="cut"?"Right-click to restore media":entry.kind==="gap"&&entry.gap.kind==="quiet"?"Pause · Click to seek":"No transcribed words · Not verified silence"}
          onContextMenu={e=>{e.preventDefault();e.stopPropagation();setMenu({x:e.clientX,y:e.clientY,entry});}}
          onPointerDown={e=>{
            if(formatting && word && e.button===0) {
              e.preventDefault();
              const slot=e.currentTarget.nextElementSibling as HTMLElement;
              slot.focus();caret(slot,strip(slot).length);
            }}}
          onDoubleClick={()=>{if(word&&!disabled){cancelCorrection.current=false;setEditing(word.key);}}}
          onClick={e=>{
            if(formatting&&word)return;
            onFormattingChange(false);setMenu(null);
            if(entry.kind==="cut"){seek(entry.start);return;}
            if(entry.kind==="gap"){onSelect([]);setChosenGap(entry.gap);seek(entry.start);onRangeSelect(entry.gap);return;}
            if(drag.current?.moved)return;
            const i=entry.index;
            if(e.shiftKey)chooseWords(list.slice(Math.min(i,anchorIndex.current),Math.max(i,anchorIndex.current)+1).map(w=>w.key));
            else{anchorIndex.current=i;chooseWords(e.metaKey||e.ctrlKey?(entry.word.pieceKeys.some(k=>selected.includes(k))?selected.filter(id=>!entry.word.pieceKeys.includes(id)):[...selected,entry.word.key]):[entry.word.key]);seek(entry.start);}
          }}>
          {word?word.text:entry.kind==="gap"&&entry.gap.kind==="untranscribed"?<span className="unknown-gap-line" aria-hidden="true"/>
            :<span className={entry.kind==="gap"?"pause-dots":"join-dots"} aria-hidden="true"><i/><i/><i/></span>}
        </button>}
        <span contentEditable={formatting&&!disabled} suppressContentEditableWarning spellCheck={false} role={formatting?"textbox":undefined}
          aria-label={"Spacing after "+(word?.text||(entry.kind==="gap"?"pause":"deleted join"))}
          data-spacing={entry.key} className="transcript-spacing"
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
    {!list.length&&<div className="transcript-empty">No words in this selection.</div>}
    {menu&&<div role="menu" className="editor-context-menu transcript-menu" style={{left:Math.max(8,Math.min(menu.x,window.innerWidth-225)),top:Math.max(8,Math.min(menu.y,window.innerHeight-130))}}>
      {menu.entry.kind==="cut"?<button role="menuitem" onClick={async()=>{const entry=menu.entry;if(entry.kind!=="cut")return;setMenu(null);await edit({type:"restoreMedia",id:entry.id});onRangeSelect(null);}}>Bring back cut part</button>
        :<>{menu.entry.kind==="word"&&<button role="menuitem" onClick={()=>{const entry=menu.entry;if(entry.kind==="word"){cancelCorrection.current=false;setEditing(entry.word.key);}setMenu(null);}}>Edit word</button>}
        <button role="menuitem" disabled={menu.entry.kind==="gap"&&menu.entry.gap.kind==="untranscribed"} onClick={()=>{const entry=menu.entry;
          void remove(entry.kind==="gap"?entry.gap:null,entry.kind!=="word"?[]:entry.word.pieceKeys.some(k=>selected.includes(k))?selected:[entry.word.key]);}}>Delete</button></>}
    </div>}
  </div>
  </>;
}
