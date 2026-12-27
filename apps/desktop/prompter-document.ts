import { pageStyles } from "./prompt-page";

export const promptBody = `<style>
body{height:100vh;overflow:hidden;display:flex;flex-direction:column;border:1px solid #565659;border-radius:13px;background:#161619f7}
header,footer{display:flex;align-items:center;gap:5px;padding:6px 9px;background:#ffffff08;flex:none}
header{cursor:move;-webkit-app-region:drag}footer{border-top:1px solid #ffffff12}
button,select{font:12px -apple-system,Segoe UI,sans-serif;background:#ffffff0e;color:#eee;padding:4px 8px;border:0;border-radius:5px;-webkit-app-region:no-drag}
button[aria-pressed=true]{background:#ffffff20}
#grip{margin-right:3px;color:#999}#tools{margin-left:auto}
#read{overflow:hidden;position:relative;flex:1;margin:9px 14px}
#words{white-space:pre-line;font-size:23px;line-height:1.42;color:#96969e;transition:transform .25s ease;overflow-wrap:anywhere}
#words i{font-style:normal}#words .on{font-weight:600;color:white}
#page{padding:12px}footer[hidden]{display:none}
${pageStyles}
</style>
<header><span id="grip">⠿</span><button id="scriptTab">Script</button><button id="pageTab">Page</button>
<div id="tools"><button id="smaller" title="Smaller text">A−</button> <button id="larger" title="Larger text">A+</button>
<select id="wpm" aria-label="Words per minute"></select></div><button id="min" title="Minimize">—</button></header>
<div id="read"><div id="words"></div></div><div class="prompt-doc" id="page" hidden></div>
<footer><button id="restart" title="Restart script">↺</button><button id="prev">‹ Prev</button><button id="freeze">Pause scroll</button><button id="next">Next ›</button></footer>`;

// Keep the DOM bounded even for book-length scripts. Moving a window, switching tabs and
// pausing the take are independent of the author's own scroll pause.
export const promptScript = String.raw`
const el=id=>document.getElementById(id), l=el('words'),speed=el('wpm');
let pos=0,running=false,held=false,page=false,shown=true,last=performance.now(),words=[],first=-1,drawn=-1,font=23;
const starts=[],ends=[],lineStarts=new Set();
function draw(){
  if(page||!words.length)return;
  const i=Math.min(words.length-1,Math.floor(pos));
  if(i===drawn)return;
  const group=Math.floor(i/64)*64;
  if(group!==first){
    first=group;
    const nodes=[];
    for(let k=group;k<Math.min(words.length,group+192);k++){
      const node=document.createElement('i');node.textContent=words[k];nodes.push(node,document.createTextNode(lineStarts.has(k+1)?'\n':' '));
    }
    l.replaceChildren(...nodes);
  }
  const items=l.children;
  for(let k=0;k<items.length;k++)items[k].className=first+k>=starts[i]&&first+k<=ends[i]?'on':'';
  l.style.transform='translateY('+(-items[i-first].offsetTop)+'px)';
  drawn=i;
}
function tab(value){
  page=value;
  el('read').hidden=document.querySelector('footer').hidden=speed.hidden=page;
  el('page').hidden=!page;
  el('scriptTab').setAttribute('aria-pressed',!page);
  el('pageTab').setAttribute('aria-pressed',page);
  drawn=-1;draw()
}
function jump(direction){
  const i=Math.floor(pos);
  pos=direction>0?Math.min(words.length-1,(ends[i]??i)+1):direction<0?starts[Math.max(0,(starts[i]??i)-1)]??0:0;
  draw()
}
function size(delta){
  if(page){const p=el('page');p.style.fontSize=Math.max(11,Math.min(36,parseFloat(getComputedStyle(p).fontSize)+delta))+'px';return}
  font=Math.min(72,Math.max(14,font+delta));l.style.fontSize=font+'px';drawn=-1;draw()
}
el('pageTab').onclick=()=>tab(true);el('scriptTab').onclick=()=>tab(false);
el('smaller').onclick=()=>size(-2);el('larger').onclick=()=>size(2);
el('min').onclick=()=>window.captureUI.control('promptHide');
el('prev').onclick=()=>jump(-1);el('next').onclick=()=>jump(1);el('restart').onclick=()=>jump(0);
el('freeze').onclick=()=>{held=!held;el('freeze').textContent=held?'Resume scroll':'Pause scroll'};
addEventListener('resize',()=>{drawn=-1;draw()});
addEventListener('keydown',e=>{if(page||e.target===speed)return;if(e.key==='ArrowDown')jump(1);if(e.key==='ArrowUp')jump(-1)});
el('read').onwheel=e=>{pos=Math.max(0,Math.min(words.length-1,pos+e.deltaY/40));draw()};
setInterval(()=>{
 const t=performance.now();
 if(shown&&running&&!held&&!page)pos=Math.min(Math.max(0,words.length-1),pos+Math.min(250,t-last)/60000*Number(speed.value));
 last=t;draw()
},80);
window.captureUI.status(e=>{
 if(e.event==='prompt'){
   running=e.running;
   for(const v of [...new Set([e.wpm,...Array.from({length:17},(_,i)=>80+10*i)])].sort((a,b)=>a-b))speed.add(new Option(v+' wpm',v,false,v===e.wpm));
   el('page').innerHTML=e.html;
   for(const line of e.text.split(/\n+/)){
     const begin=words.length;lineStarts.add(begin);
     for(const w of line.split(/\s+/))if(w)words.push(w);
     let start=begin;
     for(let i=begin;i<words.length;i++){
       starts[i]=start;
       if(/[.!?。！？]$/.test(words[i])||i===words.length-1){
         for(let k=start;k<=i;k++)ends[k]=i;
         start=i+1;
       }
     }
   }
   el('scriptTab').hidden=!words.length;el('pageTab').hidden=!e.html;
   tab(!words.length);
 }
 if(e.event==='recording')running=true;
 if(e.event==='paused')running=false;
 if(e.event==='visible')shown=e.shown;
});`;
