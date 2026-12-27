import { shortcuts } from "./shortcuts";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Page } from "../../../packages/project-core/page";
import type { MaterialTarget } from "../../../packages/project-core/material-place";
import { combineSpans, pageStyles, promptPage, type Span } from "../prompt-page";

type Cell = HTMLTableCellElement;
const column = (cell:Cell)=>Number(cell.dataset.col);
const row = (cell:Cell)=>Number(cell.closest("tr")!.dataset.row);

function cellRange(root:HTMLElement, target:HTMLElement, anchor?:HTMLElement) {
  const table=target.closest("section")!.querySelector("table")!;
  if (anchor && anchor.closest("section")!==target.closest("section")) {
    const tables=Array.from(root.querySelectorAll("table"));
    const a=tables.indexOf(anchor.closest("section")!.querySelector("table")!);
    const b=tables.indexOf(table);
    const between=tables.slice(Math.min(a,b),Math.max(a,b)+1);
    if (target.matches("th") && anchor.matches("th"))
      return between.flatMap(t=>columns(t,anchor as Cell,target as Cell));
    if (target.matches("td") && anchor.matches("td")) {
      const all=Array.from(root.querySelectorAll<Cell>("td"));
      const start=all.indexOf(anchor as Cell),end=all.indexOf(target as Cell);
      return all.slice(Math.min(start,end),Math.max(start,end)+1);
    }
    return between.flatMap(t=>Array.from(t.querySelectorAll("td")));
  }
  if (target.hasAttribute("data-table")) return Array.from(table.querySelectorAll("td"));
  const cell=target as Cell;
  if (cell.matches("th")) return columns(table,anchor?.matches("th") ? anchor as Cell : cell,cell);
  if (!anchor?.matches("td")) return [cell];
  const first=anchor as Cell;
  return columns(table,first,cell).filter(c=>row(c)<=Math.max(row(first),row(cell))
    && row(c)+c.rowSpan>Math.min(row(first),row(cell)));
}

function columns(table:HTMLTableElement,a:Cell,b:Cell) {
  const start=Math.min(column(a),column(b)), end=Math.max(column(a)+a.colSpan,column(b)+b.colSpan);
  return Array.from(table.querySelectorAll("td")).filter(c=>column(c)<end && column(c)+c.colSpan>start);
}

/** Keep the snapshot DOM stable so multiple disjoint highlights survive React renders. */
function pageSelection(root:HTMLElement) {
  const nodes:Text[]=[];
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
    const node=walker.currentNode as Text;
    if(node.data.trim() && !node.parentElement?.closest("[data-meta]"))nodes.push(node);
  }
  const tables=Array.from(root.querySelectorAll<HTMLButtonElement>("[data-table]"),button=>{
    const body=nodes.filter(n=>button.parentElement!.contains(n) && n.parentElement?.closest("td"));
    button.disabled=!body.length;
    return {button,body};
  });
  const spans=new Map<Text,Span[]>();
  let beforeRange:Map<Text,Span[]>|undefined;
  let anchor:HTMLElement|undefined;
  const whole=(n:Text)=>spans.get(n)?.some(([a,b])=>a===0 && b===n.length);
  function render() {
    const lines:string[]=[], marks=new Highlight();
    root.querySelectorAll(".chosen").forEach(e=>e.classList.remove("chosen"));
    for(const n of nodes) {
      for(const [start,end] of spans.get(n)??[]) {
        const text=n.data.slice(start,end).trim();
        if(!text)continue;
        lines.push(text);
        const cell=n.parentElement?.closest("td");
        if(cell && whole(n))cell.classList.add("chosen");
        else {
          const range=new Range();
          range.setStart(n,start); range.setEnd(n,end);
          marks.add(range);
        }
      }
    }
    CSS.highlights.set("script-excerpts",marks);
    tables.forEach(({button,body})=>{
      const active=body.length>0 && body.every(whole);
      button.setAttribute("aria-pressed",String(active));
      button.textContent=active?"Deselect table":"Select table";
    });
    return lines.join("\n\n");
  }
  function choose(target:Element,extend:boolean,toggle:boolean) {
    const selection=window.getSelection();
    const cell=target.closest<HTMLElement>("[data-col],[data-table]");
    if(!extend)beforeRange=undefined;
    if (selection?.rangeCount && !selection.isCollapsed && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
      const range=selection.getRangeAt(0);
      if(!toggle && !extend)spans.clear();
      for(const n of nodes) if(range.intersectsNode(n)) {
        const start=n===range.startContainer ? range.startOffset : 0;
        const end=n===range.endContainer ? range.endOffset : n.length;
        if(n.data.slice(start,end).trim())spans.set(n,combineSpans(spans.get(n)??[],[start,end]));
      }
      selection.removeAllRanges();
      anchor=undefined;
    } else if(cell) {
      if(extend && anchor) {
        // Repeated Shift-clicks can shrink the last range without losing earlier picks.
        beforeRange ??= new Map(spans);
        spans.clear();
        beforeRange.forEach((v,k)=>spans.set(k,v));
      }
      const cells=new Set(cellRange(root,cell,extend ? anchor : undefined));
      const selected=nodes.filter(n=>cells.has(n.parentElement!.closest("td")!));
      const additive=toggle || cell.hasAttribute("data-table");
      const remove=additive && !extend && selected.every(whole);
      if(!additive && !extend)spans.clear();
      for(const n of selected) {
        if(remove)spans.delete(n);
        else spans.set(n,[[0,n.length]]);
      }
      if(!extend || !anchor)anchor=cell;
    }
    return render();
  }
  return {choose,clear(){spans.clear();beforeRange=undefined;anchor=undefined;window.getSelection()?.removeAllRanges();return render()}};
}

export function ScriptPicker({page, place, add, close}: {
  page: Page; place?: MaterialTarget; add: (s:string) => void; close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const doc = useRef<HTMLDivElement>(null);
  const selection=useRef<ReturnType<typeof pageSelection>|null>(null);
  // Refreshing the window rereads the Page. Keep this picker on the snapshot it opened with.
  const html = useMemo(() => ({__html: promptPage(page, true)}), []);
  const [text, setText] = useState("");
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    selection.current=pageSelection(doc.current!);
    setText("");
    if (place) {
      const block = doc.current!.children[page.blocks.findIndex(b => b.id === place.blockId)];
      const row = place.kind === "cell" && block?.querySelector('[data-row="'+place.r+'"]');
      (row || block)?.scrollIntoView({block:"center"});
    }
    return () => {CSS.highlights.delete("script-excerpts");dialog.close()};
  }, [html]);
  function choose(e:React.MouseEvent|React.KeyboardEvent) {
    setText(selection.current!.choose(e.target as Element,e.shiftKey,e.metaKey||e.ctrlKey));
  }
  const count = text.split("\n").filter(x => x.trim()).length;
  return <dialog ref={modal} className="st-sheet st-picker" aria-label="Add from Page"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <style>{pageStyles}</style>
    <header><h2>Add from Page</h2><button aria-label="Close" onClick={close}>×</button></header>
    <div className="st-picker-help">Drag to highlight · Click a cell or column · Shift for a range · {shortcuts.mac ? "⌘ or Ctrl" : "Ctrl"} to add or remove</div>
    <div ref={doc} className="prompt-doc" dangerouslySetInnerHTML={html}
      onMouseDown={e=>{if(e.shiftKey && (e.target as Element).closest("[data-col]"))e.preventDefault()}}
      onContextMenu={e=>{if(e.ctrlKey)e.preventDefault()}}
      onMouseUp={e=>{if((e.button===0 || e.ctrlKey) && !(e.target as Element).closest("button"))choose(e)}}
      onClick={e=>{if((e.target as Element).closest("[data-table]"))choose(e)}}
      onKeyDown={e=>{if(e.key===" " && (e.target as Element).closest("[data-col]"))e.preventDefault()}}
      onKeyUp={e => {if((e.key==="Enter" || e.key===" ") && (e.target as Element).closest("[data-col]"))choose(e)}}/>
    <footer><span role="status">{count ? count+" "+(count===1?"line":"lines")+" selected" : "Nothing selected"}</span>
      {count>0 && <button onClick={()=>setText(selection.current!.clear())}>Clear</button>}
      <button onClick={close}>Cancel</button><button className="primary" disabled={!text} onClick={() => add(text)}>Add to script</button></footer>
  </dialog>;
}
