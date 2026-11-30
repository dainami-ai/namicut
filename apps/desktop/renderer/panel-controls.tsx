// Shared parts for every editor side panel: one fixed 44 px header, one scroller, 14 px edges,
// 30 px controls, number rows (slider + box + reset), choice rows, switches and page tabs.
import React, { createContext, useContext, useRef, useState } from "react";
import { fit, fraction, nudge, parseTyped, snap, type NumberSpec } from "./panel-values";

/** The panel's ⤢ button, supplied by the editor so every header shows it in the same place. */
export const PanelExpand = createContext<React.ReactNode>(null);

export function Panel({ title, chip, actions, className = "", children, label, disabled }: {
  title: string; chip?: React.ReactNode; actions?: React.ReactNode; className?: string; children: React.ReactNode; label?: string; disabled?: boolean;
}) {
  const expand = useContext(PanelExpand);
  const [scrolled, setScrolled] = useState(false);
  return (
    <section className={"pc-panel " + className + (scrolled ? " pc-scrolled" : "")} aria-label={label || title}>
      <div className="pc-head">
        <h2>{title}</h2>
        {chip !== undefined && chip !== null && chip !== "" && <span className="pc-chip">{chip}</span>}
        <span className="pc-head-end">{actions}{expand}</span>
      </div>
      <div className="pc-body" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}><fieldset className="pc-fields" disabled={disabled}>{children}</fieldset></div>
    </section>
  );
}

/** A section: caps title (+ optional tag), divider above all but the first, greyed with one reason line when it doesn't apply. */
export function Section({ title, tag, reason, children, className = "" }: {
  title: React.ReactNode; tag?: React.ReactNode; reason?: string; children?: React.ReactNode; className?: string;
}) {
  return (
    <section className={"pc-sec " + (reason ? "pc-grey " : "") + className} title={reason} aria-label={typeof title === "string" ? title : undefined}>
      <h3>{title}{tag && <small>{tag}</small>}</h3>
      {reason && <p className="pc-why">{reason}</p>}
      <div className="pc-sec-body" inert={reason ? true : undefined}>{children}</div>
    </section>
  );
}

export function Note({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <p className={"pc-why " + className}>{children}</p>;
}

const ResetIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6a3.5 3.5 0 1 0 1.1-2.55M2.5 2v2h2" />
  </svg>
);

/**
 * Number row: label, reset (only when not default; space always kept), 56×24 value box, full-width slider.
 * The slider previews while dragging (onDraft) and saves one undo step on release. The box: type + Enter,
 * Esc reverts, ↑/↓ steps (⇧ ×10), drag sideways to scrub.
 */
export function NumberRow({ label, value, def, spec, show, scale = 1, onCommit, onDraft, reason, hint, className = "" }: {
  label: string; value: number; def: number; spec: NumberSpec; show: (v: number) => string; scale?: number;
  onCommit: (v: number) => unknown; onDraft?: (v: number | null) => void; reason?: string; hint?: React.ReactNode; className?: string;
}) {
  const [draft, setDraftState] = useState<number | null>(null);
  const [text, setText] = useState<string | null>(null);
  const draftRef = useRef<number | null>(null);
  const setDraft = (v: number | null) => { draftRef.current = v; setDraftState(v); onDraft?.(v); };
  const shown = draft ?? value;
  const commit = (v: number) => { const n = fit(v, spec); setDraft(null); if (Math.abs(n - value) > 1e-9) void onCommit(n); };
  const release = () => { if (draftRef.current !== null) commit(draftRef.current); };
  const scrub = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const off = !!reason;
  const changed = Math.abs(value - def) > 1e-9;
  // Typed text commits once (Enter or leaving the box); the box then shows the saved value again.
  const typed = () => { if (text !== null) { const n = parseTyped(text); if (n !== null) commit(n / scale); } setText(null); };
  return (
    <div className={"pc-row pc-num " + (off ? "pc-grey " : "") + className} title={reason}>
      <div className="pc-l1">
        <span className="pc-label">{label}</span>
        <button type="button" className={"pc-reset" + (changed ? "" : " pc-default")} aria-label={`Reset ${label}`} title={`Reset to ${show(def)}`}
          tabIndex={changed && !off ? 0 : -1} disabled={off} onClick={() => commit(def)}><ResetIcon /></button>
        <input className="pc-box" aria-label={`${label} value`} inputMode="decimal" disabled={off} spellCheck={false}
          value={text ?? show(shown)}
          onFocus={(e) => { setText(show(value)); requestAnimationFrame(() => e.target.select()); }}
          onChange={(e) => setText(e.target.value)}
          onBlur={typed}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); typed(); (e.target as HTMLInputElement).blur(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(null); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); }
            else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const n = nudge(value, e.key === "ArrowUp" ? 1 : -1, e.shiftKey, spec);
              setText(show(n)); if (Math.abs(n - value) > 1e-9) void onCommit(n);
            }
          }}
          onPointerDown={(e) => {
            if (off || document.activeElement === e.currentTarget || e.button !== 0) return;
            e.preventDefault();
            scrub.current = { x: e.clientX, v: value, moved: false };
            const el = e.currentTarget;
            const move = (ev: PointerEvent) => {
              const s = scrub.current!; const dx = ev.clientX - s.x;
              if (!s.moved && Math.abs(dx) < 3) return;
              s.moved = true; setDraft(fit(s.v + Math.round(dx / 2) * spec.step, spec));
            };
            const up = () => {
              window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
              const s = scrub.current; scrub.current = null;
              if (s?.moved) release(); else el.focus();
            };
            window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
          }} />
      </div>
      <input type="range" className="pc-range" aria-label={label} min={spec.min} max={spec.max} step="any" disabled={off}
        style={{ "--pc-fill": fraction(shown, spec) } as React.CSSProperties}
        value={shown}
        onChange={(e) => setDraft(snap(Number(e.target.value), spec))}
        onPointerUp={release} onKeyUp={release} onBlur={release} />
      {hint && <p className="pc-why">{hint}</p>}
    </div>
  );
}

export type ChoiceOption<T> = [value: T, text: React.ReactNode, why?: string, off?: boolean];
/** Choice row: label line + full-width 30 px segmented control. Exactly one option lit; a greyed row lights none. */
export function ChoiceRow<T extends string | number | boolean>({ label, value, options, onPick, reason, note, className = "" }: {
  label?: string; value: T | null; options: ChoiceOption<T>[]; onPick: (v: T) => unknown; reason?: string; note?: React.ReactNode; className?: string;
}) {
  const off = !!reason;
  return (
    <div className={"pc-row pc-choice " + (off ? "pc-grey " : "") + className} title={reason}>
      {label && <div className="pc-l1"><span className="pc-label">{label}</span></div>}
      <div className="choice-tabs" role="group" aria-label={label}>
        {options.map(([v, text, why, no]) => (
          <button type="button" key={String(v)} aria-pressed={!off && value === v} title={why}
            className={no ? "pc-opt-off" : undefined} aria-disabled={no || off || undefined} tabIndex={off ? -1 : undefined}
            onClick={() => { if (!no && !off && value !== v) void onPick(v); }}>{text}</button>
        ))}
      </div>
      {note && <p className="pc-why">{note}</p>}
    </div>
  );
}

/** On/off row: label left, the Recording Studio switch (28×16, coral when on) right. */
export function ToggleRow({ label, checked, onChange, reason, note, className = "" }: {
  label: string; checked: boolean; onChange: (v: boolean) => unknown; reason?: string; note?: React.ReactNode; className?: string;
}) {
  const off = !!reason;
  return (
    <>
      <div className={"pc-toggle " + (off ? "pc-grey " : "") + className} title={reason}>
        <span className="pc-label">{label}</span>
        <button type="button" role="switch" aria-checked={checked} aria-label={label} className={"pc-sw" + (checked ? " on" : "")}
          disabled={off} onClick={() => void onChange(!checked)} />
      </div>
      {note && <p className={"pc-why" + (off ? " pc-grey" : "")}>{note}</p>}
    </>
  );
}

/** A labelled row holding any one 30 px control (select, button). */
export function FieldRow({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={"pc-row pc-field " + className}>
      <span className="pc-l1"><span className="pc-label">{label}</span></span>
      {children}
    </label>
  );
}

/** Timecode box for positions (Start, Duration, Source in): 30 tall, no slider or reset. Enter commits, Esc reverts. */
export function TimecodeBox({ label, value, format, parse, onCommit, disabled }: {
  label: string; value: number; format: (v: number) => string; parse: (s: string) => number | null; onCommit: (v: number) => unknown; disabled?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const typed = () => { if (text !== null) { const n = parse(text); if (n !== null && n !== value) void onCommit(n); } setText(null); };
  return (
    <label className="pc-tcbox">
      <span>{label}</span>
      <input aria-label={label} value={text ?? format(value)} disabled={disabled} spellCheck={false}
        onFocus={(e) => { setText(format(value)); requestAnimationFrame(() => e.target.select()); }}
        onChange={(e) => setText(e.target.value)}
        onBlur={typed}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); typed(); (e.target as HTMLInputElement).blur(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(null); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); }
        }} />
    </label>
  );
}

export type PageTab<T> = [id: T, icon: React.ReactNode, label: string, why?: string];
/** Page tabs (switch what the panel shows): icon tabs, exactly 44 px including the 3 px track. A greyed tab still opens. */
export function PageTabs<T extends string>({ tabs, value, onPick, label }: {
  tabs: PageTab<T>[]; value: T; onPick: (v: T) => void; label: string;
}) {
  return (
    <nav className="clip-property-tabs pc-ptabs" aria-label={label}>
      {tabs.map(([id, icon, text, why]) => (
        <button type="button" key={id} aria-pressed={value === id} className={why ? "pc-tab-off" : undefined} title={why}
          onClick={() => onPick(id)}>{icon}{text}</button>
      ))}
    </nav>
  );
}
