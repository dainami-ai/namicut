import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DragSource } from "../file-drag";
import "./file-drag.css";

// Keep the tray outside draggable cards and scrolling panels. The existing card
// gesture continues to carry only the internal material ID.
export function FileDrag({ source, className = "" }: { source: DragSource; className?: string }) {
  const [status, setStatus] = useState("");
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);
  const pending = useRef("");
  const label = source.kind === "range" ? "Prepare selection to drag" :
    source.kind === "asset" ? "Prepare original to drag" : "Prepare export to drag";

  function close() {
    if (pending.current) void window.nami.call("cancelDrag", { key: pending.current }).catch(() => {});
    pending.current = "";
    setStatus("");
    setToken("");
    setFailed(false);
  }
  useEffect(() => close, [JSON.stringify(source)]);

  useEffect(() => () => {
    if (token) void window.nami.call("discardDrag", { token }).catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!status) return;
    window.addEventListener("nami:another-drag", close);
    return () => window.removeEventListener("nami:another-drag", close);
  }, [status]);

  function error(e: unknown) {
    setStatus(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, ""));
    setFailed(true);
  }

  async function prepare() {
    if (pending.current || token) return;
    setToken("");
    setFailed(false);
    window.dispatchEvent(new Event("nami:another-drag"));
    setStatus(source.kind === "range" ? "Rendering selection…" : "Preparing file…");
    const key = pending.current = crypto.randomUUID();
    const off = window.nami.subscribe(e => {
      if (e.type === "dragProgress" && e.key === key && pending.current === key) setStatus(e.message);
    });
    try {
      const result = await window.nami.call("prepareDrag", { source, key });
      if (pending.current === key) setToken(result);
      else void window.nami.call("discardDrag", { token: result }).catch(() => {});
    } catch (e) {
      if (pending.current === key) error(e);
    } finally {
      off();
      if (pending.current === key) pending.current = "";
    }
  }

  return <>
    <button type="button" className={className + " file-drag"} aria-label={label} title={label}
      draggable onClick={e => { e.stopPropagation(); void prepare(); }}
      onDragStart={e => { e.preventDefault(); e.stopPropagation(); void prepare(); }}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3M8 8l6-6m-5 0h5v5"/>
      </svg>
    </button>
    {status && createPortal(<div className="drag-tray" role="status" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      {token ? <button draggable className="drag-ready" onDragStart={e => {
        e.preventDefault();
        e.stopPropagation();
        void window.nami.call("startDrag", { token }).then(close, e => { setToken(""); error(e); });
      }}><span aria-hidden>⠿</span> Drag {source.kind === "range" ? "selection" : "file"} out</button> : <span>{status}</span>}
      {failed && <button onClick={() => void prepare()}>Retry</button>}
      <button onClick={close}>{failed || token ? "Close" : "Cancel"}</button>
    </div>, document.body)}
  </>;
}
