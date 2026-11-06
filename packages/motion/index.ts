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
export function template(id: string): Motion {
  const t = TEMPLATES.find((t) => t.id === id);
  if (!t) throw new Error("Template not found");
  const lower = id === "lower-third",
    stat = id === "stat-card";
  const source = `<!doctype html><html><head><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font-family:Arial,sans-serif}.card{position:absolute;${lower ? "left:6%;bottom:9%;padding:2.5% 3.5%;border-radius:18px;background:#16181e;" : "left:12%;right:12%;top:27%;padding:4%;text-align:center;border-radius:28px;background:#16181ef0;"}color:#fff;box-shadow:0 22px 80px #0004}.eyebrow{font-size:2vw;letter-spacing:.15em;text-transform:uppercase;color:var(--accent);margin-bottom:1.3vw}h1{font-size:${stat ? "10" : "4.5"}vw;line-height:1.08;margin:0;letter-spacing:-.045em}p{font-size:2vw;opacity:.65;margin:1.3vw 0 0}.bar{height:5px;border-radius:4px;background:var(--accent);margin-top:2vw;transform-origin:left}</style></head><body><main id="root" data-composition-id="main" data-duration="5" data-width="1920" data-height="1080"><div id="card" class="card clip" data-start="0" data-duration="5" data-track-index="0"><div class="eyebrow" id="label"></div><h1 id="title"></h1><p id="subtitle"></p><div id="bar" class="bar"></div></div></main><script>let current=0;window.__setParameters=(p)=>{document.documentElement.style.setProperty('--accent',p.accent||'#ef6461');for(const k of ['title','subtitle','label'])document.getElementById(k).textContent=p[k]||''};window.__timelines={main:{seek(t){current=t;const a=Math.max(0,Math.min(1,t/.55));const b=Math.max(0,Math.min(1,(5-t)/.4));const ease=1-Math.pow(1-a,3);const card=document.getElementById('card');card.style.opacity=String(ease*b);card.style.transform='translateY('+((1-ease)*35)+'px)';document.getElementById('bar').style.transform='scaleX('+ease+')'},time(){return current}}};</script></body></html>`;
  return {
    id: uid(),
    name: t.name,
    engine: "hyperframes/1",
    revision: 1,
    source,
    templateId: id,
    templateVersion: t.version,
    duration: ticks(5),
    parameters: {
      label: lower ? "CREATOR" : "THE BIG IDEA",
      title: stat ? "10×" : lower ? "Your name" : "Make room for your ideas.",
      subtitle: lower
        ? "Founder & creator"
        : "A little clarity changes everything.",
      accent: "#ef6461",
    },
  };
}
export function frameDocument(m: Motion): string {
  // CSP is prepended, so template-supplied policies cannot loosen it. Opaque iframe origin, no native bridge.
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">`;
  const initial = JSON.stringify(m.parameters).replace(/</g, "\\u003c");
  const bridge = `<script>const getTimeline=()=>window.__timelines?.main||Object.values(window.__timelines||{})[0];window.addEventListener('message',e=>{if(e.source!==parent||e.data?.kind!=='nami:seek')return;try{window.__setParameters?.(e.data.parameters||{});const tl=getTimeline();if(typeof tl?.seek!=='function')throw new Error('Composition must register a seekable window.__timelines entry');tl.seek(e.data.time);requestAnimationFrame(()=>requestAnimationFrame(()=>parent.postMessage({kind:'nami:frame',requestId:e.data.requestId},'*')));}catch(error){parent.postMessage({kind:'nami:motion-error',message:String(error),requestId:e.data.requestId},'*')}});window.__setParameters?.(${initial});const tl=getTimeline();if(typeof tl?.seek==='function'){tl.seek(0);parent.postMessage({kind:'nami:ready'},'*')}else parent.postMessage({kind:'nami:motion-error',message:'No seekable timeline was registered'},'*');</script>`;
  return (
    policy +
    '<meta name="color-scheme" content="dark"><style>:root{color-scheme:dark}html,body{background:transparent!important;overflow:hidden}</style>' +
    m.source +
    bridge
  );
}
