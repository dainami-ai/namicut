import React, { useEffect, useRef, useState } from "react";
import type { Motion } from "../../../packages/project-core";
import type { LibraryItem, LibraryListing } from "../../../packages/motion/catalogue";
import { audioFile } from "../../../packages/motion/library-browse";
import { LibraryIcon, Line } from "./library-icons";
import { MotionPlayer } from "./motion-player";

export const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");
export const shelfUrl=(file:string)=>"nami-media://shelf/"+file;
export const isAudio=audioFile;

/** Read a Library file only when it scrolls into view. Large files stay on disk. */
export function useMedia(item:{rootId:string;path:string}|undefined) {
  const ref=useRef<HTMLDivElement>(null),[url,setUrl]=useState<string>(),[problem,setProblem]=useState("");
  useEffect(()=>{
    setUrl(undefined);setProblem("");
    if(!item?.path||!ref.current)return;
    let live=true;
    const observer=new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting)return;
      observer.disconnect();
      window.nami.call("libraryGet",{rootId:item.rootId,path:item.path}).then(file=>{
        if(!live)return;
        if(file.media)setUrl(file.media);else setProblem(file.issue||"Preview unavailable");
      }).catch(()=>{if(live)setProblem("File unavailable");});
    });
    observer.observe(ref.current);
    return ()=>{live=false;observer.disconnect();};
  },[item?.rootId,item?.path]);
  return {ref,url,problem};
}
// The window plays blob media. Its content policy has no room for long data addresses.
export const mediaBytes=(url:string)=>Uint8Array.from(atob(url.slice(url.indexOf(",")+1)),c=>c.charCodeAt(0));
export function useBlobMedia(url?:string) {
  const [src,setSrc]=useState<string>();
  useEffect(()=>{
    if(!url)return setSrc(undefined);
    const next=URL.createObjectURL(new Blob([mediaBytes(url)],{type:url.slice(5,url.indexOf(";"))}));
    setSrc(next);
    return ()=>URL.revokeObjectURL(next);
  },[url]);
  return src;
}
export function LocalMedia({url,video=false}:{url:string;video?:boolean}) {
  const src=useBlobMedia(url);
  return video?<video className="library-media" controls src={src}/>:<audio controls src={src}/>;
}
/** A video from the item's own folder. */
export function LocalFilm({item,file,onFail,...video}:{item:LibraryItem;file:string;onFail?:()=>void}&React.VideoHTMLAttributes<HTMLVideoElement>) {
  const {ref,url,problem}=useMedia({rootId:item.rootId,path:file}),src=useBlobMedia(url),still=useMedia(video.controls&&item.posterPath?{rootId:item.rootId,path:item.posterPath}:undefined);
  useEffect(()=>{if(problem)onFail?.();},[problem]);
  return <div ref={still.ref} className="lib-fill"><div ref={ref} className="lib-fill">{src?<video playsInline {...video} poster={still.url} src={src} onError={onFail}/>:still.url&&<img src={still.url} alt=""/>}</div></div>;
}

/** An editable graphic, moving. It runs in its own closed frame, so its page can reach nothing. */
export function LiveGraphic({id,styleId,playing,onFail,pin}:{id?:string;pin?:string;/** Show this style's first scene. */styleId?:string;playing:boolean;onFail?:()=>void}) {
  const [motion,setMotion]=useState<Motion|null>(null),[time,setTime]=useState(0),[ready,setReady]=useState(false);
  useEffect(()=>{
    let live=true;setMotion(null);setReady(false);
    (async()=>{
      const first=id??((await window.nami.call("libraryList",{kind:"graphic",styleId,limit:200})) as LibraryListing).items.find(i=>i.native)?.id;
      if(!first)throw new Error("No scene");
      const result=await window.nami.call("libraryGraphicPreview",{id:first,pin});
      if(live)setMotion(result.motion);
    })().catch(()=>{if(live)onFail?.();});
    return ()=>{live=false;};
  },[id,styleId,pin]);
  const seconds=motion?motion.duration/1e6:0;
  useEffect(()=>{
    if(!playing||!ready||!seconds)return setTime(Math.min(1,seconds/2));
    const began=performance.now(),clock=setInterval(()=>setTime(((performance.now()-began)/1000)%seconds),33);
    return ()=>clearInterval(clock);
  },[playing,ready,seconds]);
  return motion&&<div className="lib-fill" style={ready?undefined:{visibility:"hidden"}}><MotionPlayer motion={motion} time={time} playing={playing} rate={1} onStatus={s=>{if(s.kind==="ready")setReady(true);if(s.kind==="error")onFail?.();}}/></div>;
}

const calm=()=>matchMedia("(prefers-reduced-motion: reduce)").matches;
/** True while the pointer rests on the button around this element, or the keyboard is on it. */
function useHover(ref:React.RefObject<HTMLElement|null>,enabled:boolean) {
  const [active,setActive]=useState(false);
  useEffect(()=>{
    const button=ref.current?.closest("button");
    if(!button||!enabled)return;
    let timer:number|undefined;
    const start=()=>{clearTimeout(timer);if(!calm())timer=window.setTimeout(()=>setActive(true),180);};
    const stop=()=>{clearTimeout(timer);setActive(false);},focus=()=>{if(button.matches(":focus-visible"))start();};
    const on=[["mouseenter",start],["mouseleave",stop],["focus",focus],["blur",stop]] as const;
    for(const [name,run] of on)button.addEventListener(name,run);
    return ()=>{clearTimeout(timer);for(const [name,run] of on)button.removeEventListener(name,run);};
  },[enabled]);
  return active;
}
/** A still picture that plays on hover. `still` and `film` are ready addresses; `item` is the same thing on this computer. */
export function Cover({still,film,tile,item}:{still?:string;film?:string;tile?:string;item?:LibraryItem}) {
  const own=item&&!still?item.posterPath??(/\.(png|jpe?g|webp)$/i.test(item.path)?item.path:undefined):undefined;
  const {ref,url}=useMedia(own?{rootId:item!.rootId,path:own}:undefined);
  const [near,setNear]=useState(false),[playing,setPlaying]=useState(false),[failed,setFailed]=useState(false),[dead,setDead]=useState(false);
  const live=!dead&&(item?.kind==="graphic"&&item.native||item?.kind==="style"&&!item.previewPath),moves=!!(film&&!failed||item?.previewPath||live),active=useHover(ref,moves);
  useEffect(()=>{
    const observer=new IntersectionObserver(([entry])=>setNear(entry.isIntersecting),{rootMargin:"80px"});
    if(ref.current)observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{if(!active)setPlaying(false);},[active]);
  const picture=still??url,show={autoPlay:true,muted:true,loop:true,playsInline:true,onPlaying:()=>setPlaying(true)};
  return <div ref={ref} className="library-cover" style={tile?{background:tile}:undefined} data-running={playing||undefined}>
    {picture&&<img src={picture} loading="lazy" alt="" style={playing?{visibility:"hidden"}:undefined}/>}
    {active&&film&&!failed?<video src={film} {...show} onError={()=>setFailed(true)}/>
      :active&&item?.previewPath?<LocalFilm item={item} file={item.previewPath} {...show}/>
      :live&&near&&(active||!own&&!still)?<div className={"lib-fill"+(tile||item!.kind==="style"?"":" lib-clear")}><LiveGraphic id={item!.kind==="graphic"?item!.id:undefined} styleId={item!.kind==="style"?item!.id:undefined} playing={active} onFail={()=>setDead(true)}/></div>
      :!picture&&!own&&<span className="lib-blank">{item?.kind==="instruction"?<LibraryIcon name={item.itemId}/>:<Line name="film" size={28} weight={1.4}/>}</span>}
  </div>;
}
