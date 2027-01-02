import React from "react";
import { ActionIcon, MenuShell, SubmenuItem, type MenuAnchor } from "./project-menu";
import type { Folder, MoveItem } from "./folder-tree";
import type { Folders } from "./use-folders";

/** "Move to folder ▸": every folder with its full path. Places it can't go are off. */
export function MoveToItem({ item, folders, busy, onDone }: { item: MoveItem; folders: Folders; busy?: boolean; onDone: () => void }) {
  const { tree } = folders;
  const rows: Folder[] = [];
  const walk = (parentId: string | null) => { for (const f of tree.children(parentId)) { if (f.id === item.id) continue; rows.push(f); walk(f.id); } };
  walk(null);
  if (!tree.folders.length) return null;
  return (
    <SubmenuItem icon="move-folder" label="Move to folder" disabled={busy}>
      {[...rows.map((f) => ({ id: f.id as string | null, name: tree.path(f.id) })), { id: null, name: "Projects (no folder)" }].map((f) => (
        <button key={f.id ?? "none"} role="menuitem" title={f.name} disabled={!tree.canMove(item, f.id)}
          onClick={() => { onDone(); void folders.move(item, f.id); }}>
          <ActionIcon name="folder" /><span>{f.name}</span>
        </button>
      ))}
    </SubmenuItem>
  );
}

/** A folder's menu, the same from a pile on Home and from its sidebar row. */
export function FolderMenu({ folder, anchor, folders, busy, onClose, onNewVideo, onNewFolder, onRename, onRemove }: {
  folder: Folder;
  anchor: MenuAnchor;
  folders: Folders;
  busy?: boolean;
  onClose: () => void;
  onNewVideo: () => void;
  onNewFolder: () => void;
  onRename: () => void;
  onRemove: () => void;
}) {
  const act = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <MenuShell label={`${folder.name} options`} anchor={anchor} onClose={onClose}>
      <button role="menuitem" disabled={busy} onClick={act(onNewVideo)}><ActionIcon name="pencil" /><span>New video in folder</span></button>
      <button role="menuitem" disabled={busy} onClick={act(onNewFolder)}><ActionIcon name="folder" /><span>New folder inside</span></button>
      <button role="menuitem" disabled={busy} onClick={act(onRename)}><ActionIcon name="pencil" /><span>Rename</span></button>
      <MoveToItem item={{ kind: "folder", id: folder.id }} folders={folders} busy={busy} onDone={onClose} />
      <hr />
      <button role="menuitem" disabled={busy} title="Moves its projects and subfolders up one level. No files are deleted." onClick={act(onRemove)}>
        <ActionIcon name="folder" /><span>Remove folder, keep projects</span>
      </button>
    </MenuShell>
  );
}

/** Keep the nearest parents that fit beside the current folder. Measure the real
 * font in an off-flow row, so collapsing a label cannot trigger a resize loop. */
export function FolderPath({ trail, name, go, drop }: {
  trail: Folder[]; name: string; go: (id: string | null) => void;
  drop: ReturnType<typeof import("./folder-drag").useFolderDrop>;
}) {
  const row = React.useRef<HTMLSpanElement>(null);
  const ruler = React.useRef<HTMLSpanElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [hidden, setHidden] = React.useState(0);
  const [menu, setMenu] = React.useState<MenuAnchor | null>(null);
  const close = () => { setMenu(null); trigger.current?.focus(); };
  const open = () => setMenu({rect:trigger.current!.getBoundingClientRect(),align:"left"});
  const labels = JSON.stringify(trail.map(f=>f.name));
  React.useLayoutEffect(() => {
    const measure = () => {
      const [home, more, current, ...parents] = Array.from(ruler.current!.children, el=>el.getBoundingClientRect().width);
      const heading=row.current!.parentElement!, count=row.current!.nextElementSibling!;
      let remaining = heading.getBoundingClientRect().width - count.getBoundingClientRect().width - 8 - home - current;
      let n = parents.reduce((total,width)=>total+width,0)<=remaining ? 0 : parents.length;
      while (n && remaining >= parents[n-1] + (n > 1 ? more : 0)) remaining -= parents[--n];
      setHidden(n);
      setMenu(null);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(row.current!.parentElement!);
    observer.observe(row.current!.nextElementSibling!);
    observer.observe(ruler.current!);
    measure();
    return () => observer.disconnect();
  }, [labels,name]);
  const sep = <i aria-hidden="true">›</i>;
  const link = (f:Folder,inMenu=false) => {
    const zone = drop.zone(f.id);
    return <button key={f.id} title={f.name} role={inMenu?"menuitem":undefined}
      className={drop.over===f.id?"drop":""} {...zone}
      onDrop={e=>{zone.onDrop(e);setMenu(null);}}
      onClick={()=>{setMenu(null);go(f.id);}}>{inMenu?<span>{f.name}</span>:f.name}</button>;
  };
  return <span className="home-crumb" ref={row}>
    <span className="crumb-ruler" aria-hidden="true" ref={ruler}>
      <span>Home{sep}</span><span><b>•••</b>{sep}</span><span>{name}</span>
      {trail.map(f=><span key={f.id}>{f.name}{sep}</span>)}
    </span>
    <button className={drop.over===null?"drop":""} onClick={()=>go(null)} {...drop.zone(null)}>Home</button>{sep}
    {hidden>0 && <>
      <button ref={trigger} className="crumb-more" aria-label="Parent folders" aria-haspopup="menu" aria-expanded={!!menu}
        onClick={()=>menu?close():open()} onDragEnter={()=>{if(!menu)open();}}>•••</button>{sep}
      {menu && <MenuShell label="Parent folders" anchor={menu} onClose={close}>{trail.slice(0,hidden).map(f=>link(f,true))}</MenuShell>}
    </>}
    {trail.slice(hidden).map(f=><React.Fragment key={f.id}>{link(f)}{sep}</React.Fragment>)}
    <span className="home-crumb-folder" title={name} aria-current="page">{name}</span>
  </span>;
}
