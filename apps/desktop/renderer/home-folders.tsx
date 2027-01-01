import React, { useEffect, useRef, useState } from "react";
import { ActionIcon, type MenuAnchor } from "./project-menu";
import { HomePicture } from "./home-picture";
import { FolderMenu } from "./folder-menu";
import { dragProps, useFolderDrop } from "./folder-drag";
import { recentFirst, type Folder } from "./folder-tree";
import type { Folders } from "./use-folders";
import type { HomeNav } from "./home-place";
import type { ProjectRow } from "./workspace-home";
import "./home-folders.css";

/** What a pile can do besides opening. */
export type FolderActions = { busy: boolean; newVideoIn: (id: string) => void; remove: (id: string) => void };

/** The name box of a new or renamed folder. Enter or a click away saves; Esc or no name cancels. A failed save keeps the text. */
function FolderName({ name = "", save, onDone }: { name?: string; save: (name: string) => Promise<boolean>; onDone: () => void }) {
  const [value, setValue] = useState(name);
  const state = useRef<"open" | "saving" | "done">("open");
  async function finish(next: string) {
    if (state.current !== "open") return;
    next = next.trim();
    if (next && next !== name) {
      state.current = "saving";
      if (!await save(next)) { state.current = "open"; return; }
    }
    state.current = "done";
    onDone();
  }
  return (
    <input autoFocus aria-label={name ? "Rename folder" : "New folder name"} placeholder="Folder name" maxLength={120} value={value}
      onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} onBlur={() => void finish(value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") void finish(value);
        if (e.key === "Escape") void finish("");
      }} />
  );
}

/** Each folder is a small pile of its newest pictures. Hover fans it out; drop a video or folder on it to file it there. */
export function FolderPiles({ list, folders, nav, actions, naming }: {
  list: Folder[];
  folders: Folders;
  nav: HomeNav;
  actions: FolderActions;
  /** The parent a new folder is being named in. */
  naming?: string | null;
}) {
  const { tree } = folders, { busy } = actions;
  const { over, zone } = useFolderDrop(folders, busy);
  const [menu, setMenu] = useState<{ folder: Folder; anchor: MenuAnchor } | null>(null);
  const [renaming, setRenaming] = useState("");
  return (
    <div className="home-piles">
      {list.map((f) => {
        const videos = tree.all(f.id), seen = (p: ProjectRow) => Number(!!p.hasPreview && !p.unavailable);
        const top = recentFirst(videos, {}).sort((a, b) => seen(b) - seen(a)).slice(0, 3);
        const pictures = (
          <span className="home-pile-stage">
            {top.map((p, i) => (
              <span key={p.id} className={`home-pile-pic p${i}`}>
                <HomePicture id={p.id} has={!!seen(p)} kind={p.kind} version={`${p.updatedAt ?? ""}|${p.picture ?? ""}`} />
              </span>
            )).reverse()}
            {!top.length && <ActionIcon name="folder" size={28} />}
          </span>
        );
        if (renaming === f.id) return (
          <div key={f.id} className="home-pile">{pictures}<FolderName name={f.name} save={(name) => folders.rename(f.id, name)} onDone={() => setRenaming("")} /></div>
        );
        return (
          <button key={f.id} className={`home-pile ${over === f.id ? "drop" : ""}`} title={f.name} aria-label={`${f.name}, ${videos.length} ${videos.length === 1 ? "project" : "projects"}`}
            onClick={() => nav.go({ page: "folder", id: f.id })}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ folder: f, anchor: { x: e.clientX, y: e.clientY } }); }}
            {...dragProps({ kind: "folder", id: f.id }, busy)} {...zone(f.id)}>
            {pictures}
            <span className="home-pile-name"><span>{f.name}</span><span className="count-pill">{videos.length}</span></span>
          </button>
        );
      })}
      {naming !== undefined && (
        <div className="home-pile">
          <span className="home-pile-stage"><ActionIcon name="folder" size={28} /></span>
          <FolderName save={(name) => folders.create(name, naming)} onDone={() => nav.setNaming(undefined)} />
        </div>
      )}
      {menu && <FolderMenu folder={menu.folder} anchor={menu.anchor} folders={folders} busy={busy} onClose={() => setMenu(null)}
        onNewVideo={() => actions.newVideoIn(menu.folder.id)} onNewFolder={() => nav.nameFolderIn(menu.folder.id)}
        onRename={() => setRenaming(menu.folder.id)} onRemove={() => actions.remove(menu.folder.id)} />}
    </div>
  );
}

const STARTS = [["record", "rec", "New recording"], ["import", "imp", "Import video"], ["page", "page", "Plan on Page"]] as const;
/** The three start cards: big photos in an empty workspace, one short row once there are videos. */
export function StartCards({ big, disabled, create }: { big: boolean; disabled: boolean; create: (intent: string) => void }) {
  return (
    <div className={`home-start-actions start-cards ${big ? "" : "start-row"}`}>
      {STARTS.map(([intent, pic, title]) => (
        <button key={intent} className="start-card" disabled={disabled} onClick={() => create(intent)}>
          <span className="start-card-pic"><img src={`./start/start-${pic}.webp`} alt="" draggable={false} /></span>
          <strong>{title}</strong>
        </button>
      ))}
    </div>
  );
}

/** Search in the page: folders and videos as you type, the recent ones before that. */
export function SearchPage({ projects, opened, folders, nav, actions, card }: {
  projects: ProjectRow[];
  opened: Record<string, string>;
  folders: Folders;
  nav: HomeNav;
  actions: FolderActions;
  card: (p: ProjectRow) => React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const close = useRef(nav.closeSearch), typed = useRef(q);
  close.current = nav.closeSearch;
  typed.current = q;
  useEffect(() => {
    // Anything open on top (a menu, a dialog, the sidebar over the page) closes first.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || document.querySelector(".project-menu, .modal-backdrop, .sb-scrim")) return;
      e.preventDefault();
      close.current();
    };
    // A click on empty space leaves too, unless something is typed.
    const click = (e: MouseEvent) => {
      const at = e.target as Element;
      if (!typed.current && at.isConnected && at.closest(".document-area") && !at.closest("button, input, article, .home-search-field, .error, .capture-banner")) close.current();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("click", click);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("click", click); };
  }, []);
  const hits = recentFirst(projects.filter((p) => p.name.toLowerCase().includes(q)), opened);
  const found = q ? folders.tree.folders.filter((f) => f.name.toLowerCase().includes(q)) : [];
  const shown = q ? hits : hits.slice(0, 4);
  return (
    <>
      <div className="home-search-field">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
        <input autoFocus aria-label="Search projects" placeholder="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button aria-label="Close search" title="Close search" onClick={nav.closeSearch}><ActionIcon name="close" size={16} /></button>
      </div>
      {found.length > 0 && <>
        <div className="home-row-head"><h2>Folders<span className="count-pill">{found.length}</span></h2></div>
        <FolderPiles list={found} folders={folders} nav={nav} actions={actions} />
      </>}
      {shown.length > 0 && <>
        <div className="home-row-head"><h2>{q ? "Projects" : "Recent"}{q && <span className="count-pill">{hits.length}</span>}</h2></div>
        <div className="home-projects grid">{shown.map(card)}</div>
      </>}
      {q && !hits.length && !found.length && <div className="home-empty-state"><h2>No projects match “{query.trim()}”</h2></div>}
    </>
  );
}
