export type RecorderViews = {
  camera: boolean;
  prompt: boolean;
  /** "Page" when only the Page goes to the prompter, else "Teleprompter". */
  promptLabel?: string;
  microphone?: string;
  system?: string;
};

function escape(s: string) { return s.replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";"); }

export function barDocument(scene:string, views:RecorderViews) {
  const meter = (channel:string,label:string,name?:string) => name ?
    `<label title="${escape(name)}">${label}<span id="${channel}" role="meter" aria-label="${label} · ${escape(name)}" aria-valuemin="0" aria-valuemax="1"><i></i></span></label>` : "";
  const toggle = (id:string,label:string,extra="") =>
    `<div class="row"><span>${escape(label)}</span>${extra}<button class="sw" id="${id}" role="switch" aria-label="${escape(label)}"></button></div>`;
  const menu = (views.camera ? toggle("camera","Camera preview",'<div class="seg">'+["S","M","L"].map(s=>`<button aria-label="Camera size ${s}" data-size="${s}">${s}</button>`).join("")+'</div>') : "")
    + (views.prompt ? toggle("prompt",views.promptLabel || "Teleprompter") : "");
  const levels = meter("microphone","Mic",views.microphone) + meter("system","System",views.system);
  return `<style>
body{height:100vh;display:flex;flex-direction:column;justify-content:flex-end;overflow:hidden}
#warn{margin-bottom:4px;padding:6px 10px;border-radius:10px;background:#5a3b12;border:1px solid #a8742a;color:#ffe2b0;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hud{position:relative}.bar{height:54px;padding:8px;gap:8px;font:500 13px/18px -apple-system,Segoe UI,sans-serif}
#scene{min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#ddd}
.drag{padding:4px;white-space:nowrap;display:flex;gap:7px;align-items:center}
.grip{width:8px;height:12px;background:radial-gradient(circle,#aaa 1px,transparent 1.3px) 0 0/4px 4px}
.dot{width:7px;height:7px;flex:none;border-radius:50%;background:#ef6461}
#time{font-variant-numeric:tabular-nums;min-width:43px}
.bar>button{width:82px;padding:0 8px;flex:none}button:disabled{opacity:.55}
.levels{height:36px;width:116px;flex:none;padding:4px 8px;border-radius:8px;background:#19191c;border:1px solid #444;display:flex;flex-direction:column;justify-content:center}
label{display:grid;grid-template-columns:44px 1fr;align-items:center;font-size:11px;line-height:14px;color:#ddd}
label span{height:4px;border-radius:2px;background:#333338;overflow:hidden}
label i{display:block;width:100%;height:100%;transform:scaleX(0);transform-origin:left;background:#5ad18a;transition:transform .08s}
#system i{background:#5ca8f0}label .lost{background:#c68a36}
.pop{position:absolute;bottom:calc(100% + 10px);width:min(300px,100%);padding:8px 14px;border-radius:12px;background:#2a2a2a;border:1px solid #555;box-shadow:0 8px 16px #0009}
.pop::after{content:"";position:absolute;bottom:-6px;left:calc(var(--caret) - 6px);width:10px;height:10px;background:#2a2a2a;border-right:1px solid #555;border-bottom:1px solid #555;transform:rotate(45deg)}
.row{display:grid;grid-template-columns:1fr auto 32px;align-items:center;gap:12px;height:38px;color:#eee;font:500 13px/18px -apple-system,Segoe UI,sans-serif}
.row .sw{grid-column:3;justify-self:end}
.seg{display:flex;margin-left:auto;padding:2px;background:#191919;border-radius:7px}
.seg button{width:28px;height:24px;font-size:12px;border:0;padding:0;background:transparent;border-radius:5px;color:#ccc}
.seg button[aria-pressed=true]{background:#353535;color:white}
.pop .sw{width:32px;height:18px;padding:0;border:0;border-radius:999px;background:#444;position:relative}
.sw::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#eee}
.pop .sw[aria-checked=true]{background:#d95452}.sw[aria-checked=true]::after{left:16px}
@media(max-width:575px){.bar:has(.levels) .drag b,.bar:has(.levels) #scene{display:none}.bar:has(.levels) #time{margin-right:auto}}
@media(max-width:450px){
  .bar{gap:4px;font-size:12px}
  .bar:has(#views) .drag b,#scene{display:none}
  #time{margin-right:auto}
  .levels{width:90px}
  .bar:has(.levels)>button{width:64px;padding:0 4px}
}
</style>
<div id="warn" role="status" hidden></div>
<div class="hud"><div class="pop" id="pop" role="dialog" aria-label="Views" hidden>${menu}</div>
<div class="bar"><span class="drag"><i class="grip"></i><b>NamiCut</b></span><i class="dot"></i><b id="time">Ready…</b>
<span id="scene" title="${escape(scene)}">${escape(scene)}</span>
${levels ? '<div class="levels">'+levels+'</div>' : ""}
${menu ? '<button id="views" class="dropdown" aria-haspopup="dialog" aria-controls="pop" aria-expanded="false">Views</button>' : ""}
<button id="pause" disabled>Pause</button><button class="coral" id="stop">Finish</button></div></div>`;
}

export const barScript = `
const el=id=>document.getElementById(id),send=window.captureUI.control,views=el('views'),pop=el('pop');
let paused=false,started=false,elapsed=0,last=0,through=false;
function tick(){
  const now=performance.now();
  if(started&&!paused)elapsed+=now-last;
  last=now;const s=Math.floor(elapsed/1000);
  if(started)el('time').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}
setInterval(tick,200);
el('pause').onclick=()=>{el('pause').disabled=true;send(paused?'resume':'pause')};
el('stop').onclick=()=>{el('pause').disabled=el('stop').disabled=true;el('stop').textContent='Saving…';send('stop')};
function locate(){
  if(!views||pop.hidden)return;
  const center=views.offsetLeft+views.offsetWidth/2,left=Math.min(innerWidth-pop.offsetWidth,Math.max(0,center-pop.offsetWidth/2));
  pop.style.left=left+'px';pop.style.setProperty('--caret',(center-left-1)+'px');
  pop.style.bottom='calc(100% + '+(el('warn').hidden?10:44)+'px)'
}
function menu(open){
  if(!views||open===!pop.hidden)return;
  pop.hidden=!open;views.setAttribute('aria-expanded',open);locate();send(open?'popoverOpen':'popoverClose')
}
if(views)views.onclick=()=>menu(pop.hidden);
addEventListener('resize',locate);
for(const button of pop.querySelectorAll('.sw'))button.onclick=()=>send(button.id+(button.getAttribute('aria-checked')==='true'?'Hide':'Show'));
for(const b of pop.querySelectorAll('[data-size]'))b.onclick=()=>send('camera'+b.dataset.size);
addEventListener('mousedown',e=>{if(!pop.contains(e.target)&&e.target!==views)menu(false)},true);
addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)});
addEventListener('blur',()=>menu(false));
addEventListener('mousemove',e=>{
  const solid=!!document.elementFromPoint(e.clientX,e.clientY)?.closest('.bar,.pop:not([hidden]),#warn:not([hidden])');
  if(solid===through){through=!solid;send(through?'pass':'hit')}
});
const timers={};
function meter(id,v){
  const track=el(id);if(!track)return;
  const level=paused||track.classList.contains('lost')?0:Math.min(1,Math.max(0,v));
  track.firstChild.style.transform='scaleX('+Math.sqrt(level)+')';track.setAttribute('aria-valuenow',level);
  clearTimeout(timers[id]);if(level)timers[id]=setTimeout(()=>meter(id,0),240)
}
window.captureUI.status(e=>{
  if(e.event==='level')meter(e.channel,e.level);
  if(e.event==='micDevice'&&el('microphone')){el('microphone').parentNode.title=e.name;el('microphone').setAttribute('aria-label','Mic · '+e.name)}
  if(e.event==='camera'){
    for(const key of ['camera','prompt'])el(key)?.setAttribute('aria-checked',key==='camera'?e.shown:e[key]);
    for(const b of pop.querySelectorAll('[data-size]'))b.setAttribute('aria-pressed',b.dataset.size===e.size);
  }
  if(e.event==='warnings'){
    const messages=e.messages.map((msg,i)=>{
      const id=['microphone','system'].find(id=>e.codes[i].startsWith(id));
      return id&&el(id)?el(id).parentNode.title+' · '+msg:msg;
    });
    const w=el('warn');w.textContent=messages.length?'⚠ '+messages.join(' · '):'';w.title=w.textContent;w.hidden=!e.messages.length;locate();
    for(const id of ['microphone','system']){
      const lost=e.codes.some(c=>c.startsWith(id)&&c!=='microphoneSilent');
      el(id)?.classList.toggle('lost',lost);if(lost)meter(id,0)
    }
  }
  if(e.event==='countdown')el('time').textContent=e.remaining+'…';
  if(e.event==='recording'||e.event==='paused'){
    tick();started=true;paused=e.event==='paused';
    if(paused){meter('microphone',0);meter('system',0)}
    el('pause').disabled=false;el('pause').textContent=paused?'Resume':'Pause'
  }
});`;
