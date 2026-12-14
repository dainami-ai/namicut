import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cellAt, type Page } from "../../../packages/project-core/page";
import type { MaterialTarget } from "../../../packages/project-core/material-place";
import { columnText, pageStyles, promptPage } from "../prompt-page";

export function ScriptPicker({page, place, add, close}: {
  page: Page; place?: MaterialTarget; add: (s:string) => void; close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const doc = useRef<HTMLDivElement>(null);
  const html = useMemo(() => ({__html: promptPage(page, true)}), [page]);
  const [text, setText] = useState("");
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    if (place) {
      const block = doc.current!.children[page.blocks.findIndex(b => b.id === place.blockId)];
      const row = place.kind === "cell" && block?.querySelector('[data-row="'+place.r+'"]');
      (row || block)?.scrollIntoView({block:"center"});
    }
    return () => dialog.close();
  }, []);
  function choose(target: Element) {
    const root = doc.current!;
    root.querySelectorAll(".chosen").forEach(e => e.classList.remove("chosen"));
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
      const content = selection.getRangeAt(0).cloneContents();
      content.querySelectorAll("[data-meta]").forEach(e => e.remove());
      content.querySelectorAll("div,section,td,th").forEach(e => e.append("\n"));
      setText((content.textContent || "").trim().replace(/\n{3,}/g, "\n\n"));
      return;
    }
    const cell = target.closest<HTMLElement>("[data-col]");
    if (!cell) { setText(""); return; }
    const block = page.blocks[Number(cell.closest("section")!.dataset.block)];
    const column = Number(cell.dataset.col);
    if (cell.tagName === "TH") {
      cell.closest("table")!.querySelectorAll<HTMLElement>("tr[data-row]").forEach(row => {
        const m = cellAt(block,Number(row.dataset.row),column);
        if (m.r === Number(row.dataset.row)) row.querySelector('[data-col="'+m.c+'"]')?.classList.add("chosen");
      });
      cell.classList.add("chosen");
      setText(columnText(block,column));
    } else {
      cell.classList.add("chosen");
      setText(block.rows?.[Number(cell.closest("tr")!.dataset.row)]?.[column]?.trim() ?? "");
    }
  }
  const count = text.split("\n").filter(x => x.trim()).length;
  return <dialog ref={modal} className="st-sheet st-picker" aria-label="Add from Page"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <style>{pageStyles}</style>
    <header><h2>Add from Page</h2><button aria-label="Close" onClick={close}>×</button></header>
    <div ref={doc} className="prompt-doc" dangerouslySetInnerHTML={html}
      onMouseUp={e => choose(e.target as Element)}
      onKeyUp={e => {if(e.key==="Enter" || e.key===" " || e.shiftKey) choose(e.target as Element);}}/>
    <footer><span>{count ? count+" "+(count===1?"line":"lines")+" selected" : "Select text or click a column heading"}</span>
      <button onClick={close}>Cancel</button><button className="primary" disabled={!text} onClick={() => add(text)}>Add to script</button></footer>
  </dialog>;
}
