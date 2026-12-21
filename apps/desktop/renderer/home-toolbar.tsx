import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StageDot } from "./home-stage";

const Chevron = () => (
  <svg className="home-pick-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
);

/** A select-look button that hugs its label and opens a small menu (Stage ▾, Recently edited ▾). */
export function HomePick<T extends string>({ label, value, options, onPick, shown }: {
  label: string;
  value: T;
  /** dot: a stage dot before the label. */
  options: { value: T; label: string; divider?: boolean; dot?: string }[];
  onPick: (value: T) => void;
  /** What the button says; defaults to the picked option's label. */
  shown?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!open) return;
    const r = button.current!.getBoundingClientRect(), m = menu.current!.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - m.width, window.innerWidth - m.width - 8));
    let top = r.bottom + 4;
    if (top + m.height > window.innerHeight - 8) top = Math.max(8, r.top - m.height - 4);
    setPlace({ left, top, minWidth: r.width });
    menu.current!.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (button.current?.contains(e.target as Node) || menu.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); button.current?.focus(); } };
    window.addEventListener("mousedown", outside, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", () => setOpen(false), { once: true });
    return () => { window.removeEventListener("mousedown", outside, true); window.removeEventListener("keydown", key, true); };
  }, [open]);
  const picked = options.find((o) => o.value === value);
  const dotted = options.some((o) => o.dot);
  return (
    <>
      <button ref={button} className="home-pick" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {picked?.dot && <StageDot stage={picked.dot} />}
        {shown ?? picked?.label}
        <Chevron />
      </button>
      {open && createPortal(
        <div ref={menu} className="project-menu home-pick-menu" role="menu" aria-label={label} style={place}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
          }}>
          {options.map((o) => (
            <React.Fragment key={o.value}>
              {o.divider && <hr />}
              <button role="menuitemradio" aria-checked={o.value === value} onClick={() => { setOpen(false); onPick(o.value); }}>
                {dotted && <span className="home-pick-dot">{o.dot && <StageDot stage={o.dot} />}</span>}
                <span>{o.label}</span>
                {o.value === value && <svg className="home-pick-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
              </button>
            </React.Fragment>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Home views. Add a view here (and its icon) to put it in the switch. */
export const HOME_VIEWS = [
  { id: "grid", label: "Grid", icon: <><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></> },
  { id: "list", label: "List", icon: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" /> },
  { id: "board", label: "Board", icon: <><rect x="2" y="2.5" width="3.4" height="11" rx="1" /><rect x="6.3" y="2.5" width="3.4" height="7.5" rx="1" /><rect x="10.6" y="2.5" width="3.4" height="9" rx="1" /></> },
] as const;
export type HomeView = (typeof HOME_VIEWS)[number]["id"];
const VIEW_KEY = "homeView";
export function useHomeView() {
  const [view, setView] = useState<HomeView>(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    return HOME_VIEWS.some((v) => v.id === saved) ? (saved as HomeView) : "grid";
  });
  return [view, (next: HomeView) => { localStorage.setItem(VIEW_KEY, next); setView(next); }] as const;
}

/** One segmented control: an icon per view, its name as the tooltip. */
export function ViewSwitch({ value, onPick }: { value: HomeView; onPick: (v: HomeView) => void }) {
  return (
    <div className="home-view-switch" role="radiogroup" aria-label="View">
      {HOME_VIEWS.map((v) => (
        <button key={v.id} role="radio" aria-checked={value === v.id} aria-label={`${v.label} view`} title={v.label}
          className={value === v.id ? "on" : ""} onClick={() => onPick(v.id)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{v.icon}</svg>
        </button>
      ))}
    </div>
  );
}
