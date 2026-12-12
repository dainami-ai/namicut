import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MaterialTarget } from "../../../packages/project-core/material-place";
import { Menu } from "./materials-grid";

/**
 * Quick capture: a small floating bar (like ⌘⇧5), not the Record studio.
 * `✕ | Display · Window · Area | Mic · Sound · Camera | ● Record`. The recording becomes one Material, placed
 * where it was started (a Page line or cell) or only in Materials (the ◉ in a Materials panel).
 */
type Open = { place?: MaterialTarget };
const listeners = new Set<(o: Open) => void>();
export function openQuickCapture(o: Open = {}) {
  for (const l of listeners) l(o);
}

type Mode = "display" | "window" | "area";
type Selection = { kind: "display" | "window"; sourceId: number; region?: { x: number; y: number; width: number; height: number } };
const MIC_KEY = "namicut.quickCapture.mic";
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };
const clean = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "");
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

const ICONS: Record<string, React.ReactNode> = {
  display: <><rect x="2.5" y="3.5" width="15" height="10" rx="1.5" /><path d="M7 16.5h6" /></>,
  window: <><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M2.5 7h15" /></>,
  area: <rect x="3" y="4" width="14" height="12" rx="1" strokeDasharray="2.2 2" />,
  mic: <><rect x="7.5" y="2.5" width="5" height="9" rx="2.5" /><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" /></>,
  sound: <><path d="M3.5 7.5h3l4-3.5v12l-4-3.5h-3z" /><path d="M13.5 7a4 4 0 0 1 0 6M15.5 5a7 7 0 0 1 0 10" /></>,
  camera: <><rect x="2.5" y="5.5" width="11" height="9" rx="1.5" /><path d="M13.5 9l4-2.5v7l-4-2.5" /></>,
};
const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[name]}</svg>
);

export function QuickCapture({ capturing, onError }: { capturing: boolean; onError: (message: string) => void }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [sources, setSources] = useState<any>(null);
  const [mode, setMode] = useState<Mode>("display");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [picking, setPicking] = useState(false);
  const [mic, setMic] = useState(() => read(MIC_KEY) !== "off");
  const [micId, setMicId] = useState(() => read(MIC_KEY + "Id") || "");
  const [sound, setSound] = useState(false);
  const [cameraId, setCameraId] = useState("");
  const [menu, setMenu] = useState<{ which: "mic" | "camera"; anchor: HTMLElement } | null>(null);
  const [countdown, setCountdown] = useState(0);
  const mine = useRef(false);
  const bubble = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const l = (o: Open) => { if (!capturing) setOpen(o); };
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, [capturing]);
  // Sources when the bar opens; the main display is ready to record straight away.
  useEffect(() => {
    if (!open) return;
    let live = true;
    window.nami.call("sources").then((v: any) => {
      if (!live) return;
      if (v?.event === "error") throw new Error(v.message);
      setSources(v);
      setSelection((s) => s && mode !== "display" ? s : v.displays?.[0] ? { kind: "display", sourceId: v.displays[0].id } : null);
      if (!v.displays?.length) onError(v.desktopError || "No display is available. Allow Screen Recording for NamiCut in System Settings, then try again.");
    }).catch((e: unknown) => live && onError(clean(e)));
    return () => { live = false; };
  }, [!!open]);
  // The 3-2-1 and the end of a capture this bar started.
  useEffect(() => window.nami.subscribe((e: any) => {
    if (!mine.current) return;
    if (e.type === "capture" && e.event === "countdown") setCountdown(e.remaining);
    if ((e.type === "capture" && ["recording", "stopped", "error"].includes(e.event)) || e.type === "error") setCountdown(0);
    if ((e.type === "capture" && ["stopped", "error"].includes(e.event)) || e.type === "error") mine.current = false;
  }), []);
  // Round live camera preview while the bar is open.
  useEffect(() => {
    if (!open || !cameraId || picking) return;
    const sessionId = uid();
    let alive = true;
    const off = window.nami.subscribe((e: any) => {
      if (!alive || e.type !== "preview" || e.sessionId !== sessionId) return;
      if (e.event === "frame") {
        const ack = () => void window.nami.call("previewAck", { sessionId, channel: e.channel, sequence: e.sequence }).catch(() => {});
        const img = bubble.current;
        if (!img || e.channel !== "camera") return ack();
        img.onload = ack;
        img.onerror = ack;
        img.src = e.image;
      }
    });
    void window.nami.call("preview", { kind: "camera", cameraId, fps: 30, cameraMirrored: false, sessionId }).catch(() => {});
    return () => { alive = false; off(); void window.nami.call("previewStop", { sessionId }).catch(() => {}); };
  }, [!!open, cameraId, picking]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !menu) { e.preventDefault(); e.stopPropagation(); setOpen(null); } };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [!!open, !!menu]);

  async function choose(next: Mode) {
    if (next === "display" && (sources?.displays?.length ?? 0) <= 1) {
      setMode("display");
      if (sources?.displays?.[0]) setSelection({ kind: "display", sourceId: sources.displays[0].id });
      return;
    }
    setPicking(true);
    try {
      const r = await window.nami.call("pickDesktop", { mode: next });
      if (r) { setSelection(r); setMode(next); }
    } catch (e) {
      onError(clean(e));
    } finally {
      setPicking(false);
    }
  }
  async function record() {
    if (!open || !selection) return;
    const place = open.place;
    setMenu(null);
    setOpen(null);
    mine.current = true;
    setCountdown(3);
    try {
      await window.nami.call("capture", {
        ...selection, fps: 30, cameraId, cameraMirrored: false, microphone: mic, microphoneId: micId, systemAudio: sound,
        countdownSeconds: 3, destination: "materials", ...(place ? { place } : {}),
      });
    } catch (e) {
      mine.current = false;
      setCountdown(0);
      onError(clean(e));
    }
  }
  const setMicOn = (on: boolean) => { setMic(on); write(MIC_KEY, on ? "on" : "off"); };
  const devices = menu?.which === "mic" ? sources?.microphones ?? [] : sources?.cameras ?? [];

  if (!open) return countdown ? createPortal(<div className="qc-count" aria-live="assertive">{countdown}</div>, document.body) : null;
  const modeButton = (m: Mode, label: string) => (
    <button key={m} className={mode === m ? "on" : ""} aria-pressed={mode === m} disabled={picking || !sources} onClick={() => void choose(m)}>
      <Icon name={m} />{label}
    </button>
  );
  return createPortal(
    <>
      <div className="qc-bar" role="toolbar" aria-label="Quick capture">
        <button className="qc-x" aria-label="Cancel" title="Cancel" onClick={() => setOpen(null)}>✕</button>
        <span className="qc-sep" />
        {modeButton("display", "Display")}{modeButton("window", "Window")}{modeButton("area", "Area")}
        <span className="qc-sep" />
        <button className={"qc-tog" + (mic ? " on" : "")} aria-pressed={mic} aria-haspopup="menu"
          onClick={(e) => setMenu({ which: "mic", anchor: e.currentTarget })}><Icon name="mic" />Mic</button>
        <button className={"qc-tog" + (sound ? " on" : "")} aria-pressed={sound} onClick={() => setSound(!sound)}><Icon name="sound" />Sound</button>
        <button className={"qc-tog" + (cameraId ? " on" : "")} aria-pressed={!!cameraId} aria-haspopup="menu" disabled={!sources?.cameras?.length}
          onClick={(e) => setMenu({ which: "camera", anchor: e.currentTarget })}><Icon name="camera" />Camera</button>
        <span className="qc-sep" />
        <button className="qc-go" disabled={!selection || picking} onClick={() => void record()}><i aria-hidden />Record</button>
      </div>
      {cameraId && <img className="qc-cam" ref={bubble} alt="" aria-hidden />}
      {menu && (
        <Menu anchor={menu.anchor} onClose={() => setMenu(null)}>
          {/* Choosing a device turns the toggle on; Turn off shows only while it is on. */}
          {menu.which === "mic" && <button role="menuitemradio" aria-checked={mic && !micId} onClick={() => { setMicId(""); write(MIC_KEY + "Id", ""); setMicOn(true); setMenu(null); }}><span>System default</span>{mic && !micId && <span className="page-menu-key">✓</span>}</button>}
          {devices.map((d: any) => {
            const on = menu.which === "mic" ? mic && micId === d.id : cameraId === d.id;
            return (
              <button key={d.id} role="menuitemradio" aria-checked={on}
                onClick={() => { if (menu.which === "mic") { setMicId(d.id); write(MIC_KEY + "Id", d.id); setMicOn(true); } else setCameraId(d.id); setMenu(null); }}>
                <span>{d.name}</span>{on && <span className="page-menu-key">✓</span>}
              </button>
            );
          })}
          {(menu.which === "mic" ? mic : !!cameraId) && <>
            <hr />
            <button role="menuitem" onClick={() => { if (menu.which === "mic") setMicOn(false); else setCameraId(""); setMenu(null); }}>Turn off</button>
          </>}
        </Menu>
      )}
    </>,
    document.body,
  );
}
