import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Dialogs and menus of the Post tab, Posts page and Settings → Integrations are drawn on <body>, so nothing on the page
 * (the stuck send bar, a sticky column, a container that traps `position: fixed`) can sit over them or clip them.
 */
export function Layer({ children }: { children: React.ReactNode }) {
  return createPortal(children, document.body);
}

/** A dialog over the whole window: full-window scrim, closes on Escape (the top one only) or a click on the scrim. */
export function Dialog({ label, className = "", onClose, children }: { label: string; className?: string; onClose: () => void; children: React.ReactNode }) {
  const scrim = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || [...document.querySelectorAll(".layer-scrim")].at(-1) !== scrim.current) return;
      // Stops here: this dialog may be gone before the one under it hears the same key.
      e.stopImmediatePropagation();
      onClose();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <Layer>
      <div ref={scrim} className="modal-backdrop layer-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={className} role="dialog" aria-modal="true" aria-label={label}>{children}</div>
      </div>
    </Layer>
  );
}

/** A menu (or popover) that opens from a button: `anchor` goes on the button's wrapper, `<Pop>` draws it on <body>. */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [open]);
  return { open, setOpen, anchor, pop, toggle: () => setOpen((o) => !o), close: () => setOpen(false) };
}
export type Menu = ReturnType<typeof useMenu>;

/**
 * The menu itself, 6 px from its button: below it (or above with `up`, or when there's no room below),
 * left edges lined up (or right edges with `right`, or when it would run off the window). Follows scrolling.
 */
export function Pop({ m, up = false, right = false, className = "post-menu", role = "menu", label, children }: {
  m: Menu; up?: boolean; right?: boolean; className?: string; role?: string; label?: string; children: React.ReactNode;
}) {
  const [at, setAt] = useState<React.CSSProperties>({ visibility: "hidden", top: 0, left: 0 });
  useLayoutEffect(() => {
    if (!m.open) return;
    const place = () => {
      const a = m.anchor.current?.getBoundingClientRect(), el = m.pop.current;
      if (!a || !el) return;
      const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      const below = vh - a.bottom - 6, above = a.top - 6;
      const goUp = up ? !(above < h && below > above) : below < h && above > below;
      const toRight = right ? a.right - w >= 8 : a.left + w > vw - 8;
      setAt({
        minWidth: a.width,
        // It grows out of its button (the corner it hangs from), not from its own middle.
        transformOrigin: `${toRight ? "right" : "left"} ${goUp ? "bottom" : "top"}`,
        ...(goUp ? { top: "auto", bottom: vh - a.top + 6 } : { top: a.bottom + 6, bottom: "auto" }),
        ...(toRight ? { left: "auto", right: vw - a.right } : { left: Math.max(8, a.left), right: "auto" }),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [m.open, up, right]);
  if (!m.open) return null;
  return (
    <Layer>
      <div ref={m.pop} className={`${className} layer-pop`} role={role} aria-label={label} style={at}>{children}</div>
    </Layer>
  );
}

/**
 * One line of a picker menu: a picture tile (when it has one), its words, a value under them (when it has one) and the
 * round pick mark at the right. `on` left out: an action line, no pick mark.
 */
export function Opt({ pic, sub, on, role, children, ...rest }: {
  pic?: React.ReactNode; sub?: React.ReactNode; on?: boolean; role?: "menuitemradio" | "option";
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "role">) {
  const as = role ?? (on === undefined ? "menuitem" : "menuitemradio");
  const state = on === undefined ? {} : as === "option" ? { "aria-selected": on } : { "aria-checked": on };
  return (
    <button role={as} {...state} {...rest}>
      {pic !== undefined && <span className="post-tile">{pic}</span>}
      {sub !== undefined ? <span className="post-two"><span>{children}</span><small>{sub}</small></span> : <span>{children}</span>}
      {on !== undefined && <i className="post-radio" />}
    </button>
  );
}
