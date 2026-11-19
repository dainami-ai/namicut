import { createRuntimeStartTimeResolver } from "@hyperframes/core/runtime/start-resolver";
import {readPlaybackRate,readMediaOffsetSeconds} from "@hyperframes/parsers/media-duration";
import {volumeMoversOf} from "@hyperframes/core/media-volume-envelope";

// Runs only inside the opaque composition. Returns data, never native capabilities.
(window as any).__namiMedia = () => {
  const resolver = createRuntimeStartTimeResolver({ documentRef: document, timelineRegistry: (window as any).__timelines });
  const movers=Object.values((window as any).__timelines || {}).map(t=>volumeMoversOf(t as any));
  const finite = (n:number,label:string) => {if(!Number.isFinite(n)||n<0)throw new Error(`Unsupported media ${label}`);return n;};
  return [...document.querySelectorAll<HTMLMediaElement>("video,audio")].filter(el=>el.currentSrc || el.getAttribute("src")).map((el,index)=>{
    if(el.hasAttribute("data-automation") || el.loop)throw new Error("Media automation/looping needs an explicit supported audio envelope");
    if(movers.some(m=>m.elements.has(el)||m.anySetter))throw new Error("GSAP-controlled audio volume is not supported. Use data-volume and data-fade-in/data-fade-out or NamiCut audio tracks.");
    const start=resolver.resolveMediaStartForElement(el), end=start+(resolver.resolveDurationForElement(el) || el.duration);
    const rate=readPlaybackRate(name=>el.getAttribute(name),el.defaultPlaybackRate);
    const mediaStart=readMediaOffsetSeconds(name=>el.getAttribute(name));
    let from=Math.max(0,start),to=end;
    for(const slot of resolver.resolveHostSlotsForElement(el)){from=Math.max(from,slot.start);to=Math.min(to,slot.end);}
    for(let host=el.parentElement;host;host=host.parentElement)if(host.hasAttribute("data-composition-id")){
      const hs=resolver.resolveStartForElement(host),hd=resolver.resolveDurationForElement(host);
      if(hd){from=Math.max(from,hs);to=Math.min(to,hs+hd);}
    }
    return {id:el.id || `media-${index}`,src:el.currentSrc || el.src,start:finite(from,"start"),in:mediaStart+Math.max(0,from-start)*rate,duration:finite(Math.max(0,to-from),"duration"),rate,fadeOffset:Math.max(0,from-start),fadeDuration:Math.max(0,end-start),
      volume:el.hasAttribute("muted") ? 0 : finite(Number(el.getAttribute("data-volume") ?? el.volume),"volume"),
      fadeIn:finite(Number(el.getAttribute("data-fade-in") || 0),"fade-in"),fadeOut:finite(Number(el.getAttribute("data-fade-out") || 0),"fade-out")};
  });
};
