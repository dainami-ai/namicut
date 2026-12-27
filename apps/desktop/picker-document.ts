export function pickerDocument(
  mode: string,
  display: any,
  windows: any[],
  cursor: { x: number; y: number },
  sizes: AreaSize[] = [],
) {
  const body = `<style>html,body{overflow:clip}body{width:100vw;height:100vh;background:rgba(0,0,0,.08);cursor:crosshair;user-select:none}#box{position:absolute;border:3px solid #ef6461;box-shadow:0 0 0 9999px #0005;display:none;pointer-events:none}#box.adjust{pointer-events:auto;cursor:move}#grip{display:none;position:absolute;right:-3px;bottom:-3px;width:14px;height:14px;border:2px solid #fff;background:#ef6461;cursor:nwse-resize}#box.adjust #grip{display:block}#tools{max-width:calc(100vw - 24px);width:max-content;flex-wrap:wrap;justify-content:center;cursor:default;position:absolute;top:20px;left:50%;transform:translateX(-50%);z-index:2;white-space:nowrap}#hint{padding:0 10px}#size{position:absolute;bottom:20px;left:50%;transform:translateX(-50%);padding:10px 16px;background:#242424;border-radius:8px;pointer-events:none}#dimensions{display:none;align-items:center;gap:6px}#tools{font:500 13px/18px -apple-system,Segoe UI,sans-serif;gap:8px;padding:8px}
#tools [hidden]{display:none}
#tools input{background:#181818;color:white;border:1px solid #575757}
#dimensions input{width:68px;padding:0 6px;text-align:center;font-variant-numeric:tabular-nums}
#dimensions input::-webkit-inner-spin-button{appearance:none}
#dimensions small{font-size:12px;color:#ccc;padding:0 4px 0 1px}
#tools button:disabled{opacity:.55;cursor:default}
#tools button:focus-visible,#tools input:focus-visible{outline:2px solid #ff8885;outline-offset:1px}
#sizes{position:relative}
#save,#confirm,#cancel{width:94px}
#cancel kbd{font:11px/16px -apple-system,Segoe UI,sans-serif;color:#ccc;margin-left:8px}
.panel{position:absolute;top:calc(100% + 9px);padding:6px;border-radius:12px;background:#252527;border:1px solid #505053;box-shadow:0 10px 24px #0006}
#list{left:0;top:calc(100% + 17px);width:max-content;min-width:100%;max-width:min(220px,100vw - 48px);overflow:auto;max-height:min(318px,55vh);scrollbar-width:thin;scrollbar-color:#606064 transparent}
#list button{display:grid;grid-template-columns:minmax(0,1fr) 14px;column-gap:12px;text-align:left;width:100%;height:auto;min-height:34px;background:transparent;border:0;padding:7px 9px}
#list button[aria-pressed=true]{background:#ffffff0c}
#list button[aria-pressed=true]::after{content:"✓";color:#ff827e;grid-column:2;grid-row:1;justify-self:center}
#list button:not(:disabled):is(:hover,:focus-visible){background:#ffffff12}
#list span{min-width:0;font-variant-numeric:tabular-nums}
#list strong,#list small{display:block;overflow:hidden;text-overflow:ellipsis}
#list strong{font-weight:500}
#list small{color:#bbb;font-size:11px;line-height:15px}
#editor{width:min(264px,100vw - 48px);left:50%;transform:translateX(-50%);padding:14px}
#editor header,#editor footer{display:flex;align-items:center;gap:8px}
#editor header{justify-content:space-between;margin-bottom:12px}
#editor output{font-variant-numeric:tabular-nums;color:#bbb;font-size:12px}
#editor input{width:100%;margin-bottom:12px;font-weight:400}
#editor footer{justify-content:flex-end}
#editor footer button{height:32px}
#editor #remove{margin-right:auto;padding:0 4px;color:#ff928c;background:none;border:0}
#size{font-variant-numeric:tabular-nums;max-width:95vw;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
</style>
<div id="box"><span id="grip"></span></div>
<div class="bar" id="tools">
  <span id="hint">${mode === "area" ? "Drag to select an area" : mode === "window" ? "Choose a window" : "Choose a display"}</span>
  <div id="sizes" hidden>
    <button id="saved" class="dropdown" aria-expanded="false" aria-controls="list">Saved sizes</button>
    <div class="panel" id="list" role="group" aria-label="Saved sizes" hidden></div>
  </div>
  <span id="dimensions">
    <input id="width" aria-label="Area width in points" type="number" min="16"> ×
    <input id="height" aria-label="Area height in points" type="number" min="16"><small>pt</small>
  </span>
  <button id="save" hidden>Save size</button>
  <button id="confirm" class="coral" style="display:none">Use area</button>
  <button id="cancel">Cancel <kbd>Esc</kbd></button>
  <form id="editor" class="panel" role="dialog" aria-labelledby="editTitle" hidden>
    <header><strong id="editTitle">Save size</strong><output id="summary"></output></header>
    <input id="name" aria-label="Size name" placeholder="Name (optional)" maxlength="48" autocomplete="off">
    <footer>
      <button type="button" id="remove">Remove</button>
      <button type="button" id="back">Cancel</button>
      <button type="submit" class="coral">Save</button>
    </footer>
  </form>
</div><div id="size" role="status">Escape to cancel</div>`;
  const script = `const mode=${JSON.stringify(mode)},display=${JSON.stringify(display)},windows=${JSON.stringify(windows).replace(/</g, "\\u003c")},cursor=${JSON.stringify(cursor)};
let anchor=null,rect=null,selected=null,operation='draw',initial=null;
const box=document.getElementById('box'),size=document.getElementById('size'),confirm=document.getElementById('confirm'),width=document.getElementById('width'),height=document.getElementById('height');
const el=id=>document.getElementById(id),trigger=el('saved'),list=el('list'),save=el('save'),editor=el('editor');
let sizes=${JSON.stringify(areaSizes(sizes)).replace(/</g, "\\u003c")};
const dimensions=s=>s.width+' × '+s.height+' pt';
function saved(){return rect && sizes.find(s=>s.width===rect.width&&s.height===rect.height)}
function updateSave(){
  const item=saved();
  save.textContent=item?'Edit size':'Save size';
  if(rect)size.textContent=(item?.name?item.name+' · ':'')+dimensions(rect);
}
function closePanels(){
  list.hidden=editor.hidden=true;
  trigger.setAttribute('aria-expanded','false');
}
function applySize({width,height}){
  if(width>innerWidth||height>innerHeight)return;
  const x=Math.min(rect?.x??Math.round((innerWidth-width)/2),innerWidth-width);
  const y=Math.min(rect?.y??Math.round((innerHeight-height)/2),innerHeight-height);
  rect={x,y,width,height};show(rect);adjusting(true);
  closePanels();trigger.focus();
}
function listSizes(){
  el('sizes').hidden=mode!=='area'||!sizes.length;
  list.replaceChildren();
  for(const item of sizes){
    const button=document.createElement('button');
    button.disabled=item.width>innerWidth||item.height>innerHeight;
    button.setAttribute('aria-pressed',String(item===saved()));
    const text=document.createElement('span');
    const label=document.createElement('strong');
    label.textContent=item.name||dimensions(item);
    text.append(label);
    if(item.name||button.disabled){
      const detail=document.createElement('small');
      detail.textContent=[item.name && dimensions(item),button.disabled && 'Too large'].filter(Boolean).join(' · ');
      text.append(detail);
    }
    button.title=(item.name?item.name+' · ':'')+dimensions(item);
    button.append(text);
    button.onclick=()=>applySize(item);
    list.append(button);
  }
}
trigger.onclick=e=>{
  const open=list.hidden;
  closePanels();
  if(open){
    listSizes();list.hidden=false;
    trigger.setAttribute('aria-expanded','true');
    list.style.left='0px';
    list.style.left=Math.min(0,innerWidth-12-list.getBoundingClientRect().right)+'px';
    if(!e.detail)(list.querySelector('[aria-pressed=true]')||list.querySelector('button:enabled'))?.focus();
  }
};
trigger.onkeydown=e=>{
  if(e.key!=='ArrowDown')return;
  e.preventDefault();
  if(list.hidden)trigger.click();
  else list.querySelector('button:enabled')?.focus();
};
list.onkeydown=e=>{
  if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
  e.preventDefault();
  const rows=Array.from(list.querySelectorAll('button:enabled'));
  const index=rows.indexOf(document.activeElement)+(e.key==='ArrowUp'?-1:1);
  rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(index+rows.length)%rows.length]?.focus();
};
function adjusting(ready){
  box.className=ready?'adjust':'';
  confirm.style.display=ready?'':'none';
  save.hidden=!ready;
  document.getElementById('hint').hidden=ready;
  document.getElementById('dimensions').style.display=ready?'flex':'none';
  updateSave();
}
save.onclick=()=>{
  if(!rect)return;
  closePanels();
  const item=saved();
  el('editTitle').textContent=item?'Edit size':'Save size';
  el('summary').textContent=dimensions(rect);
  el('name').value=item?.name||'';
  el('remove').hidden=!item;
  editor.hidden=false;
  el('name').focus();el('name').select();
};
el('back').onclick=()=>{closePanels();save.focus()};
function storeSize(sizeAction){
  if(!rect||save.disabled)return;
  save.disabled=true;
  window.captureUI.pick({sizeAction,width:rect.width,height:rect.height,name:el('name').value});
  closePanels();
}
editor.onsubmit=e=>{e.preventDefault();storeSize('save')};
el('remove').onclick=()=>storeSize('remove');
if(mode==='area'){
  listSizes();
  window.captureUI.status(e=>{
    if(e.event!=='areaSizes')return;
    save.disabled=false;
    sizes=e.sizes;listSizes();updateSave();
    if(e.error)size.textContent='Could not save sizes. Try again.';
  });
}
function show(r){box.style.display='block';Object.assign(box.style,{left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'});size.textContent=Math.round(r.width)+' × '+Math.round(r.height)+' pt';if(mode==='area'){width.value=Math.round(r.width);height.value=Math.round(r.height)}}
function point(e){return{x:Math.max(0,Math.min(innerWidth,e.clientX)),y:Math.max(0,Math.min(innerHeight,e.clientY))}}
function candidate(p){if(mode==='display'){show({x:0,y:0,width:innerWidth,height:innerHeight});size.textContent=display.name+' · '+display.width+' × '+display.height+' px · Click to select'}else if(mode==='window'){selected=windows.find(w=>p.x>=w.x&&p.x<w.x+w.width&&p.y>=w.y&&p.y<w.y+w.height);if(selected){show(selected);size.textContent=selected.name+' · Click to select'}else{box.style.display='none';size.textContent='Move over a window · Esc to cancel'}}}
function pick(){if(mode==='display')window.captureUI.pick({kind:'display',sourceId:display.id});else if(mode==='window'&&selected)window.captureUI.pick({kind:'window',sourceId:selected.id});else if(rect&&rect.width>=16&&rect.height>=16)window.captureUI.pick({kind:'display',sourceId:display.id,region:rect})}
window.onmousedown=e=>{
  if(!e.target.closest('#sizes,#editor') && (!list.hidden||!editor.hidden)){
    closePanels();
    if(!e.target.closest('#tools'))return;
  }
  if(e.target.closest('#tools'))return;
  const p=point(e);if(mode==='area'){anchor=p;initial=rect&&{...rect};operation=e.target.id==='grip'?'resize':e.target.closest('#box')&&rect?'move':'draw';if(operation==='draw'){rect=null;box.style.display='none';adjusting(false)}}else{candidate(p);pick()}};
window.onmousemove=e=>{const p=point(e);if(mode!=='area'){candidate(p);return}if(!anchor)return;const dx=p.x-anchor.x,dy=p.y-anchor.y;if(operation==='move')rect={...initial,x:Math.max(0,Math.min(innerWidth-initial.width,initial.x+dx)),y:Math.max(0,Math.min(innerHeight-initial.height,initial.y+dy))};else if(operation==='resize')rect={...initial,width:Math.max(16,Math.min(innerWidth-initial.x,initial.width+dx)),height:Math.max(16,Math.min(innerHeight-initial.y,initial.height+dy))};else rect={x:Math.min(anchor.x,p.x),y:Math.min(anchor.y,p.y),width:Math.abs(dx),height:Math.abs(dy)};rect=Object.fromEntries(Object.entries(rect).map(([k,v])=>[k,Math.round(v)]));show(rect)};
window.onmouseup=()=>{if(!anchor)return;anchor=null;if(rect&&rect.width>=16&&rect.height>=16)adjusting(true);else{rect=null;box.style.display='none';adjusting(false);size.textContent='Drag an area at least 16 × 16 pt'}};
function resize(){
  if(!rect)return;
  rect.width=Math.max(16,Math.min(innerWidth,Math.round(Number(width.value)||16)));
  rect.height=Math.max(16,Math.min(innerHeight,Math.round(Number(height.value)||16)));
  rect.x=Math.min(rect.x,innerWidth-rect.width);
  rect.y=Math.min(rect.y,innerHeight-rect.height);
  show(rect);updateSave();
}
width.onchange=height.onchange=resize;
confirm.onclick=pick;document.getElementById('cancel').onclick=()=>window.captureUI.pick(null);
window.onkeydown=e=>{
  if(e.key==='Escape'){
    e.preventDefault();
    if(!editor.hidden){closePanels();save.focus()}
    else if(!list.hidden){closePanels();trigger.focus()}
    else window.captureUI.pick(null);
  }
  if(e.key==='Enter'&&!e.target.closest('button,#editor')){resize();pick()}
};
window.onmouseenter=e=>candidate(point(e));window.onmouseleave=()=>{if(mode!=='area')box.style.display='none'};
if(cursor.x>=0&&cursor.y>=0&&cursor.x<innerWidth&&cursor.y<innerHeight)candidate(cursor);`;
  return { body, script };
}

export type AreaSize = { width: number; height: number; name?: string };

/** Store logical dimensions and an optional label. Positions and display IDs are transient. */
export function areaSizes(input: unknown): AreaSize[] {
  const unique = new Map<string,AreaSize>();
  if (Array.isArray(input)) for (const item of input) {
    const {width,height} = item ?? {};
    if (![width,height].every(n=>Number.isSafeInteger(n) && n>=16)) continue;
    const name = typeof item.name === "string" ? item.name.replace(/[\r\n\t]+/g," ").trim().slice(0,48) : "";
    unique.set(width+"x"+height,name ? {width,height,name} : {width,height});
  }
  return Array.from(unique.values());
}
