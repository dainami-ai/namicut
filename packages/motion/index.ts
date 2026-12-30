import { graphicFootage } from "../project-core/motion-bindings";
import { Motion, ticks, uid } from "../project-core/index";
export const TEMPLATES = [
  {
    id: "clear-title",
    name: "Clear title",
    description: "A quiet entrance. One clear idea.",
    version: "1.0.0",
  },
  {
    id: "stat-card",
    name: "Number spotlight",
    description: "Give a number room to land.",
    version: "1.0.0",
  },
  {
    id: "lower-third",
    name: "Speaker label",
    description: "A compact label that stays out of the way.",
    version: "1.0.0",
  },
];
// Original example compositions. The seek interface follows the public HyperFrames contract.
export function template(id: string, duration = ticks(5), overrides: Motion["parameters"] = {}): Motion {
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error("Use a positive duration in microseconds.");
  const seconds = duration / ticks(1);
  const t = TEMPLATES.find((t) => t.id === id);
  if (!t) throw new Error("Template not found");
  const lower = id === "lower-third",
    stat = id === "stat-card";
  const source = `<!doctype html><html><head><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font-family:Arial,sans-serif}.card{position:absolute;${lower ? "left:6%;bottom:9%;padding:2.5% 3.5%;border-radius:18px;background:#16181e;" : "left:12%;right:12%;top:27%;padding:4%;text-align:center;border-radius:28px;background:#16181ef0;"}color:#fff;box-shadow:0 22px 80px #0004}.eyebrow{font-size:2vw;letter-spacing:.15em;text-transform:uppercase;color:var(--accent);margin-bottom:1.3vw}h1{font-size:${stat ? "10" : "4.5"}vw;line-height:1.08;margin:0;letter-spacing:-.045em}p{font-size:2vw;opacity:.65;margin:1.3vw 0 0}.bar{height:5px;border-radius:4px;background:var(--accent);margin-top:2vw;transform-origin:left}</style></head><body><main id="root" data-composition-id="main" data-duration="${seconds}" data-width="1920" data-height="1080"><div id="card" class="card clip" data-start="0" data-duration="${seconds}" data-track-index="0"><div class="eyebrow" id="label"></div><h1 id="title"></h1><p id="subtitle"></p><div id="bar" class="bar"></div></div></main><script>let current=0;window.__setParameters=(p)=>{document.documentElement.style.setProperty('--accent',p.accent||'#ef6461');for(const k of ['title','subtitle','label'])document.getElementById(k).textContent=p[k]||''};window.__timelines={main:{seek(t){current=t;const a=Math.max(0,Math.min(1,t/.55));const b=Math.max(0,Math.min(1,(${seconds}-t)/.4));const ease=1-Math.pow(1-a,3);const card=document.getElementById('card');card.style.opacity=String(ease*b);card.style.transform='translateY('+((1-ease)*35)+'px)';document.getElementById('bar').style.transform='scaleX('+ease+')'},time(){return current}}};</script></body></html>`;
  return {
    id: uid(),
    name: t.name,
    engine: "hyperframes/1",
    revision: 1,
    source,
    templateId: id,
    templateVersion: t.version,
    duration,
    parameters: {
      label: lower ? "CREATOR" : "THE BIG IDEA",
      title: stat ? "10×" : lower ? "Your name" : "Make room for your ideas.",
      subtitle: lower
        ? "Founder & creator"
        : "A little clarity changes everything.",
      accent: "#ef6461",
      ...overrides,
    },
  };
}
export function motionCsp(m: Motion) {
  const id = m.package?.id;
  if (id && !/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid package identity");
  const assets = id ? `nami-motion://asset/${id}/` : "'none'";
  const media = [...(id ? [assets] : []), ...graphicFootage(m).map(ref => ref.url)].join(" ") || "'none'";
  return `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: ${id ? assets : ""}; font-src data: ${id ? assets : ""}; media-src ${media}; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'`;
}

// JSON values embedded in the player's script must stay text when the HTML parser reads them.
function scriptData(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** Media path -> pinned URL for a packaged composition. Script, style and data files are inlined by the compiler. */
function packageMediaUrls(m: Motion): Record<string, string> {
  return Object.fromEntries((m.package?.files || []).filter(f=>!/\.(html|css|js|json)$/i.test(f.path)).map(f=>[f.path,`nami-motion://asset/${m.package!.id}/${f.path.split("/").map(encodeURIComponent).join("/")}`]));
}
/** Compositions run in an opaque document with base-uri 'none', so a path a script builds at runtime ("assets/" + name)
 * has nothing to resolve against. Map relative paths (from the entry's folder, then the composition root) to the
 * pinned files before the composition's own scripts run: src/poster/href writes, attributes and inline url() styles.
 * `window.__namiAsset(path)` is the same resolver for authors who want the URL directly. */
function assetResolver(m: Motion): string {
  const urls = packageMediaUrls(m);
  if (!Object.keys(urls).length) return "";
  const folder = m.package!.entry.includes("/") ? m.package!.entry.slice(0, m.package!.entry.lastIndexOf("/") + 1) : "";
  return `
    const assetUrls=${scriptData(urls)},entryFolder=${scriptData(folder)};
    const normal=p=>{const out=[];for(const part of p.split('/')){if(!part||part==='.')continue;if(part==='..'){if(!out.length)return '';out.pop()}else out.push(part)}return out.join('/')};
    const resolveAsset=value=>{
      if(typeof value!=='string')return value;
      const raw=value.trim();
      if(!raw||/^(?:[a-z][a-z0-9+.-]*:|\\/\\/|#)/i.test(raw))return value;
      let clean=raw.replace(/[?#].*$/,'');try{clean=decodeURIComponent(clean)}catch{}
      for(const candidate of clean.startsWith('/')?[normal(clean)]:[normal(entryFolder+clean),normal(clean)])
        if(candidate&&Object.prototype.hasOwnProperty.call(assetUrls,candidate))return assetUrls[candidate];
      return value;
    };
    const resolveCss=text=>typeof text==='string'&&text.includes('url(')?text.replace(/url\\(\\s*(['"]?)([^'"()]+)\\1\\s*\\)/g,(all,q,p)=>{const r=resolveAsset(p);return r===p?all:'url("'+r+'")'}):text;
    window.__namiAsset=resolveAsset;
    const linkAttributes=new Set(['src','poster','href','xlink:href']);
    const resolveAttribute=(el,name,value)=>{
      const key=String(name).toLowerCase();
      if(key==='style')return resolveCss(value);
      if(!linkAttributes.has(key))return value;
      // href only names media on SVG images; links and anchors keep theirs.
      if((key==='href'||key==='xlink:href')&&String(el.localName).toLowerCase()!=='image')return value;
      return resolveAsset(value);
    };
    const fix=el=>{
      if(!el||el.nodeType!==1||!el.getAttribute)return;
      for(const name of ['src','poster','href','xlink:href','style']){
        const value=el.getAttribute(name);
        if(value==null)continue;
        const next=resolveAttribute(el,name,value);
        if(next!==value)nativeSet.call(el,name,next);
      }
    };
    const nativeSet=window.Element?.prototype.setAttribute;
    if(nativeSet){
      window.Element.prototype.setAttribute=function(name,value){return nativeSet.call(this,name,resolveAttribute(this,name,String(value)))};
      for(const [type,props] of [['HTMLImageElement',['src']],['HTMLMediaElement',['src']],['HTMLSourceElement',['src']],['HTMLVideoElement',['poster']]]){
        const proto=window[type]?.prototype;
        for(const prop of props){
          const d=proto&&Object.getOwnPropertyDescriptor(proto,prop);
          if(d?.set)Object.defineProperty(proto,prop,{...d,set(v){d.set.call(this,resolveAsset(String(v)))}});
        }
      }
      const css=window.CSSStyleDeclaration?.prototype;
      const setProperty=css?.setProperty;
      if(setProperty){
        css.setProperty=function(name,value,priority){return setProperty.call(this,name,resolveCss(value),priority)};
        for(const prop of ['background','backgroundImage','maskImage','webkitMaskImage','borderImage','borderImageSource','listStyleImage','content','cursor']){
          const d=Object.getOwnPropertyDescriptor(css,prop);
          if(d?.set)Object.defineProperty(css,prop,{...d,set(v){d.set.call(this,resolveCss(v))}});
        }
      }
    }
    // Markup inserted as HTML (innerHTML, templates) and attributes written by the parser.
    if(window.MutationObserver&&nativeSet){
      new window.MutationObserver(records=>{for(const r of records){
        if(r.type==='attributes')fix(r.target);
        else for(const node of r.addedNodes)if(node.nodeType===1){fix(node);for(const child of node.querySelectorAll?.('[src],[poster],[href],[style]')||[])fix(child)}
      }}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','poster','href','style']});
    }`;
}

let mediaRuntime = "", sharedRuntime = "";
export function configureMotionRuntime(source:string) {sharedRuntime=source;}
export function configureMediaRuntime(source:string) {mediaRuntime=source;}
// Runs inside the existing opaque composition frame, only in a walkthrough
// preview. Check the hold, not masked entrances or rolling numeral tracks.
const checkWalkthroughText = `
  const checkText = (time, duration) => {
    if (time < duration * .47 || time > duration * .53) return;
    const root = document.querySelector('[data-composition-id]');
    if (!root) return;
    const clean = s => s.replace(/\\s+/g,' ').trim().toLowerCase();
    const labels = new Set(Object.values(window.__hfVariables || {}).filter(v => typeof v === 'string' && v.trim()).map(clean));
    const bounds = root.getBoundingClientRect();
    for (const el of root.querySelectorAll('*')) {
      if (!labels.has(clean(el.textContent)) || !el.getClientRects().length) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.height < bounds.height * .014) throw Error('Walkthrough text became too small. Shorten the label or enlarge the type.');
      for (let box = el; box; box = box.parentElement) {
        const style = getComputedStyle(box), b = box === root ? bounds : box.getBoundingClientRect();
        const x = box === root || style.overflowX === 'hidden' || style.overflowX === 'clip';
        const y = box === root || style.overflowY === 'hidden' || style.overflowY === 'clip';
        if ((x && (r.left < b.left-2 || r.right > b.right+2)) || (y && (r.top < b.top-2 || r.bottom > b.bottom+2)))
          throw Error('Walkthrough text clips outside its box. Shorten the label or adjust the template.');
        if (box === root) break;
      }
    }
  };
`;
/** The player only advances a timeline registered under its composition root's name, up to the root's length.
 * Otherwise it seeks once and holds a still while playing. Fill in what a graphic with one clear timeline left out:
 * the root (an empty one, so the page's own layout stays as written), the matching name, and the length. */
const bindTimeline = (m: Motion) => `<script>(()=>{
    const lines=window.__timelines||{},keys=Object.keys(lines);
    let root=document.querySelector('[data-composition-id]');
    const name=root?.getAttribute('data-composition-id')||'main';
    const key=lines[name]?name:lines.main?'main':keys.length===1?keys[0]:undefined,line=lines[key];
    // No timeline at all: a still card or CSS motion. The page only needs a root for its time to be followed.
    if(typeof line?.seek!=='function'&&(root||keys.length))return;
    if(!root){root=document.createElement('div');root.setAttribute('data-composition-id',name);root.setAttribute('data-start','0');
      root.style.cssText='position:fixed;inset:0;pointer-events:none';document.body.append(root);}
    if(line&&key!==name)window.__timelines={[name]:line};
    if(!root.hasAttribute('data-duration')&&line?.duration===undefined)root.setAttribute('data-duration',${scriptData(String(m.duration / 1e6))});
  })();</script>`;
export function frameDocument(m: Motion & { checkWalkthroughText?: boolean }, runtime?: string): string {
  // This runs in an opaque iframe, without a preload or native bridge.
  // Keep host declarations in an IIFE: composition scripts own their global names.
  const resolvedParameters = Object.fromEntries(Object.entries(m.parameters).map(([key,value])=>[key,typeof value==="string" && m.package?.files.some(f=>f.path===value) ? `nami-motion://asset/${m.package.id}/${value.split("/").map(encodeURIComponent).join("/")}` : value]));
  const initial = scriptData(resolvedParameters);
  const source=m.package ? m.source.replace("<!--namicut-runtime-->",()=>`<script>${(runtime || sharedRuntime).replace(/<\/script/gi,"<\\/script")}</script>`) : m.source;
  const bootstrap = `<script>(()=>{window.__hfVariables=${initial};${assetResolver(m)}
    const target=${scriptData(m.package?.targetId || "")};let values={};
    Object.defineProperty(window,'__hfVariablesByComp',{configurable:true,get:()=>values,set:v=>{values=v||{};if(target)values[target]=Object.assign({},values[target]||{},window.__hfVariables);}});
    // The upstream URL guard deliberately rejects custom protocols. Bind only our
    // manifest-approved media before its DOMContentLoaded runtime initializes.
    const assets=new Set(${scriptData(m.package?.files.map(f=>`nami-motion://asset/${m.package!.id}/${f.path.split("/").map(encodeURIComponent).join("/")}`) || [])});
    if(assets.size)document.addEventListener('DOMContentLoaded',()=>{
      for(const el of document.querySelectorAll('img[data-var-src],video[data-var-src],audio[data-var-src],source[data-var-src]')){
        const scope=el.closest('[data-composition-id]')?.getAttribute('data-composition-id');
        const vars=values[scope] || window.__hfVariables;
        const value=vars[el.getAttribute('data-var-src')?.trim()];
        if(typeof value==='string' && assets.has(value))el.setAttribute('src',value);
      }
    },{once:true});
  })();</script>`;
  // Parameters arrive again with every seek; resolve media paths exactly as on first load.
  const mediaUrls = packageMediaUrls(m);
  const bridge = `<script>(()=>{
    const mediaUrls=${scriptData(mediaUrls)};
    const resolveParameters=p=>Object.fromEntries(Object.entries(p).map(([k,v])=>[k,typeof v==='string'&&Object.prototype.hasOwnProperty.call(mediaUrls,v)?mediaUrls[v]:v]));
    const refs=${scriptData(graphicFootage(m))};
    const live=[];
    if(refs.length)for(const video of document.querySelectorAll("video[data-nami-clip]")){
      const ref=refs.find(r=>r.id===video.dataset.namiClip);
      if(!ref)continue;
      video.muted=true;video.preload="auto";video.playsInline=true;
      video.dataset.mediaStart=String(ref.start);video.dataset.duration=String(ref.duration);
      video.dataset.playbackRate=String(ref.speed);video.src=ref.url;
      live.push({video,ref});
    }
    function syncClips(time){
      for(const {video,ref} of live){
        const t=time-Number(video.dataset.start||0);
        video.style.visibility=t<0||t>=ref.duration?'hidden':'';
        if(t>=0&&t<ref.duration&&Math.abs(video.currentTime-ref.start-t*ref.speed)>0.00001) video.currentTime=ref.start+t*ref.speed;
      }
    }
    const expectedMedia=${scriptData(m.package && m.media ? m.media.map(v=>`nami-motion://asset/${m.package!.id}/${v.path.split("/").map(encodeURIComponent).join("/")}`).sort() : null)};
    const checkMedia=()=>{
      if(!expectedMedia)return;
      const actual=[...document.querySelectorAll('video,audio')].filter(v=>!live.some(l=>l.video===v)&&(v.currentSrc || v.getAttribute('src'))).map(v=>v.currentSrc || v.src).sort();
      if(JSON.stringify(actual)!==JSON.stringify(expectedMedia))throw new Error('Component changed its media after preparation. Use declared media variables and update the clip before playback.');
    };
    const timeline=()=>window.__timelines?.main||Object.values(window.__timelines||{})[0];
    const runtimeMode=${!!runtime || !!m.package};
    const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const decoded=new WeakMap();
    const seek=async(time)=>{
      if(!Number.isFinite(time)||time<0)throw new Error('Invalid motion time');
      if(runtimeMode){
        if(!window.__playerReady)throw new Error('Motion runtime is not ready');
        await window.__player.seek(time);
        await window.__hfWaitForSeekCompletion?.(time);
      }else{
        const tl=timeline();
        if(typeof tl?.seek!=='function')throw new Error('Composition must register a seekable window.__timelines entry');
        tl.seek(time,false);
      }
      syncClips(time);
      await document.fonts.ready;
      checkMedia();
      if(document.querySelectorAll){
        // Decode each picture once, and again only when its source changes (not on every seek).
        // One broken or empty image must not fail the frame: log it and draw the rest.
        const images=[...document.querySelectorAll('img[src]')].filter(img=>(img.getAttribute('src')||'').trim()&&decoded.get(img)!==img.getAttribute('src'));
        await Promise.all(images.map(img=>{const src=img.getAttribute('src');return img.decode().catch(error=>console.warn('Composition image could not be decoded: '+(img.currentSrc||src)+' ('+(error?.message||error)+')')).then(()=>{decoded.set(img,src)})}));
        const media=[...document.querySelectorAll('video,audio')];
        for(const el of media)if(el.error)throw new Error('Composition media failed: '+el.currentSrc);
        const started=performance.now();
        while(media.some(el=>el.tagName==='VIDEO' && (el.currentSrc || el.src) && (el.seeking || el.readyState<2))){
          if(performance.now()-started>8000)throw new Error('Composition video did not decode');
          await new Promise(r=>setTimeout(r,10));
        }
      }
      await paint();
    };
    ${m.checkWalkthroughText ? checkWalkthroughText : ""}const fail=(error,requestId)=>parent.postMessage({kind:'nami:motion-error',message:String(error),requestId},'*');
    window.addEventListener('message',async e=>{
      if(e.source!==parent)return;
      if(e.data?.kind==='nami:inspect-media'){
        try {
          const start=performance.now();
          while([...document.querySelectorAll('video,audio')].some(el=>(el.currentSrc || el.getAttribute('src')) && el.readyState<1)){
            if(performance.now()-start>10000)throw new Error('Media metadata unavailable');
            await new Promise(r=>setTimeout(r,10));
          }
          if(typeof window.__namiMedia!=='function')throw new Error('Media runtime unavailable');
          parent.postMessage({kind:'nami:media',media:window.__namiMedia()},'*');
        }catch(error){fail(error)}
        return;
      }
      if(e.data?.kind==='nami:parameters'){
        try{window.__setParameters?.(resolveParameters(e.data.parameters||{}));}catch(error){fail(error,e.data.requestId)}
        return;
      }
      if(e.data?.kind!=='nami:seek')return;
      try{
        window.__setParameters?.(resolveParameters(e.data.parameters||{}));
        await seek(e.data.time);
        ${m.checkWalkthroughText ? "checkText(e.data.time, " + (m.duration / 1e6) + ");" : ""}parent.postMessage({kind:'nami:frame',requestId:e.data.requestId,time:e.data.time},'*');
      }catch(error){fail(error,e.data.requestId)}
    });
    const init=async()=>{
      try{
        if(runtimeMode){
          const start=performance.now();
          while(!window.__playerReady){
            if(performance.now()-start>5000)throw new Error('Motion runtime did not initialize');
            await new Promise(resolve=>setTimeout(resolve,10));
          }
        }
        window.__setParameters?.(${initial});
        checkMedia();
        if(expectedMedia){const observer=new MutationObserver(()=>{try{checkMedia()}catch(error){fail(error)}});
        observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});}
        // Readiness must not depend on a paint in a still-hidden editor panel.
        // Every requested frame separately waits for fonts and compositor turns.
        if(!runtimeMode){
          const tl=timeline();
          if(typeof tl?.seek!=='function')throw new Error('No seekable timeline was registered');
          tl.seek(0,false);
        }
        const root=document.querySelector?.('[data-composition-id]');
        parent.postMessage({kind:'nami:ready',width:runtimeMode?Number(root?.getAttribute('data-width')):undefined,height:runtimeMode?Number(root?.getAttribute('data-height')):undefined},'*');
      }catch(error){fail(error)}
    };
    void init();
  })();</script>`;
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${motionCsp(m)}">` +
    '<meta http-equiv="x-dns-prefetch-control" content="off"><meta name="color-scheme" content="dark"><style>:root{color-scheme:dark}html,body{background:transparent!important;overflow:hidden}</style>' +
    bootstrap + source +
    (runtime && !m.package ? bindTimeline(m) + `<script>${runtime.replace(/<\/script/gi, "<\\/script")}</script>` : "") + (mediaRuntime ? `<script>${mediaRuntime.replace(/<\/script/gi,"<\\/script")}</script>` : "") + bridge;
}
