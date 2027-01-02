import assert from "node:assert/strict";
import test from "node:test";
import { folderTree, recentFirst } from "../apps/desktop/renderer/folder-tree";
import { noteOpened, openedTimes, previousFolders, rememberFolders } from "../apps/desktop/renderer/home-memory";
import { updateCatalog } from "../packages/project-core/catalog";
import { homeIndex, planHome } from "../apps/desktop/agent-folders";
import type { ToolAccess } from "../packages/mcp/roles";

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const videos = ["a", "b", "c", "d", "loose"].map((id) => ({ id }));
const catalog = {
  folders: [
    { id: "yt", name: "YouTube", parentId: null },
    { id: "tut", name: "Tutorials", parentId: "yt" },
    { id: "deep", name: "Short ones", parentId: "tut" },
    { id: "work", name: "Work", parentId: null },
  ],
  projects: { a: "yt", b: "tut", c: "deep", d: "work", loose: null, archived: "yt" },
};

test("folders hold their own videos and count the ones in folders inside them", () => {
  const tree = folderTree(catalog, videos);
  assert.deepEqual(ids(tree.children(null)), ["yt", "work"]);
  assert.deepEqual(ids(tree.children("yt")), ["tut"]);
  assert.deepEqual(ids(tree.direct("yt")), ["a"]);
  assert.deepEqual(ids(tree.all("yt")), ["a", "b", "c"]);
  assert.deepEqual(ids(tree.direct(null)), ["loose"]);
  assert.deepEqual(ids(tree.trail("deep")), ["yt", "tut"]);
  assert.equal(tree.path("deep"), "YouTube / Tutorials / Short ones");
  assert.equal(tree.folderOf("b")?.name, "Tutorials");
  assert.equal(tree.folderOf("loose"), undefined);
});

test("a folder can only move where it makes sense", () => {
  const tree = folderTree(catalog, videos);
  const folder = (id: string) => ({ kind: "folder" as const, id });
  assert.equal(tree.canMove(folder("yt"), "yt"), false);
  assert.equal(tree.canMove(folder("yt"), "deep"), false);
  assert.equal(tree.canMove(folder("tut"), "yt"), false, "already there");
  assert.equal(tree.canMove(folder("tut"), null), true);
  assert.equal(tree.canMove(folder("work"), "deep"), true);
  assert.equal(tree.canMove({ kind: "project", id: "a" }, "yt"), false, "already there");
  assert.equal(tree.canMove({ kind: "project", id: "a" }, null), true);
  assert.equal(tree.canMove({ kind: "project", id: "a" }, "gone"), false);
  assert.equal(tree.canMove({ kind: "project", id: "unknown" }, "yt"), false);
});

test("a damaged folder list still shows every folder and every video", () => {
  const tree = folderTree({
    folders: [
      { id: "one", name: "One", parentId: "two" },
      { id: "two", name: "Two", parentId: "one" },
      { id: "self", name: "Self", parentId: "self" },
      { id: "orphan", name: "Orphan", parentId: "missing" },
    ],
    projects: { a: "one", b: "two", c: "missing", d: "self" },
  }, videos);
  const seen = new Set<string>(), shown: string[] = [];
  const walk = (id: string | null) => {
    shown.push(...ids(tree.direct(id)));
    for (const f of tree.children(id)) { assert.ok(!seen.has(f.id)); seen.add(f.id); walk(f.id); }
  };
  walk(null);
  assert.deepEqual([...seen].sort(), ["one", "orphan", "self", "two"]);
  assert.deepEqual(shown.sort(), ["a", "b", "c", "d", "loose"]);
  assert.equal(tree.children(null).find((f) => f.id === "orphan")?.parentId, null);
});

test("a folder with no id is left out and its videos show in no folder", () => {
  const tree = folderTree({ folders: [{ id: "", name: "Broken", parentId: null }, { id: "in", name: "In", parentId: "" }], projects: { a: "", b: "in" } }, videos);
  assert.deepEqual(ids(tree.folders), ["in"]);
  assert.deepEqual(ids(tree.trail("in")), []);
  assert.equal(tree.canMove({ kind: "folder", id: "in" }, null), false);
  assert.deepEqual(ids(tree.direct(null)), ["a", "c", "d", "loose"]);
});

test("any folder list, however broken, shows each folder and video once", () => {
  // Every list of three folders over these ids and parents: repeats, loops, missing and empty ones.
  const names = ["x", "y", ""], parents = ["x", "y", "", "gone", null];
  const any = names.flatMap((id) => parents.map((parentId) => ({ id, name: "F", parentId })));
  for (const a of any) for (const b of any) for (const c of any) {
    const list = [a, b, c], tree = folderTree({ folders: list, projects: { a: "x", b: "y", c: "", d: "gone" } }, videos);
    const folders: string[] = [], shown: string[] = [];
    const walk = (id: string | null) => { shown.push(...ids(tree.direct(id))); for (const f of tree.children(id)) { folders.push(f.id); assert.ok(folders.length < 4); walk(f.id); } };
    walk(null);
    assert.deepEqual(folders.sort(), [...new Set(ids(list).filter(Boolean))].sort(), JSON.stringify(list));
    assert.deepEqual(shown.sort(), ids(videos).sort(), JSON.stringify(list));
    for (const id of folders) { tree.all(id); tree.path(id); }
  }
});

test("removing a folder moves what it held up one level", () => {
  const next = updateCatalog(catalog, { type: "deleteFolder", id: "tut" }, ids(videos));
  const tree = folderTree(next, videos);
  assert.deepEqual(ids(tree.children("yt")), ["deep"]);
  assert.deepEqual(ids(tree.direct("yt")), ["a", "b"]);
});

test("Recent puts the last opened or last edited video first", () => {
  const rows = [
    { id: "edited", updatedAt: "2027-01-02T10:00:00.000Z" },
    { id: "opened", updatedAt: "2026-12-01T10:00:00.000Z" },
    { id: "old", updatedAt: "2026-12-20T10:00:00.000Z" },
    { id: "missing" },
  ];
  assert.deepEqual(ids(recentFirst(rows, { opened: "2027-01-02T11:00:00.000Z" })), ["opened", "edited", "old", "missing"]);
  assert.deepEqual(ids(recentFirst(rows, {})), ["edited", "old", "opened", "missing"]);
});

test("Home remembers folders and opened times per workspace and survives bad storage", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  try {
    assert.equal(previousFolders("/one"), null);
    rememberFolders("/one", catalog);
    assert.deepEqual(previousFolders("/one"), catalog);
    assert.equal(previousFolders("/two"), null);
    noteOpened("/one", "a", "2027-01-01T00:00:00.000Z");
    noteOpened("/two", "a", "2027-01-02T00:00:00.000Z");
    assert.deepEqual(openedTimes("/one"), { a: "2027-01-01T00:00:00.000Z" });
    for (let i = 0; i < 80; i++) noteOpened("/one", "v" + i, new Date(Date.UTC(2027, 1, 1, 0, i)).toISOString());
    assert.equal(Object.keys(openedTimes("/one")).length, 50);
    assert.ok(openedTimes("/one").v79);
    assert.ok(!openedTimes("/one").a);
    for (const key of data.keys()) data.set(key, "{");
    assert.equal(previousFolders("/one"), null);
    assert.deepEqual(openedTimes("/one"), {});
    for (const key of data.keys()) data.set(key, JSON.stringify({ "/one": { a: 5 }, workspace: "/one", catalog: { folders: [{ id: 4 }], projects: {} } }));
    assert.equal(previousFolders("/one"), null);
    assert.deepEqual(openedTimes("/one"), {});
    storage.setItem = () => { throw Error("no storage"); };
    noteOpened("/one", "a");
    rememberFolders("/one", catalog);
  } finally {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});


const rows = [...videos,{id:"archived"}].map(({id})=>({id,name:id,updatedAt:"today",stage:id==="archived"?"Archived":"Editing"}));
const full:ToolAccess = {role:"full",projects:"workspace"};
const version = homeIndex(catalog,rows,full).listing.version;

test("Home previews, atomically files projects, rejects stale edits and replays one receipt",()=>{
  const request:Parameters<typeof planHome>[4]={version,requestId:"file",actions:[
    {type:"create",name:"Shorts",parentId:"yt",ref:"new"},
    {type:"moveProjects",ids:["a","b"],parentId:"new"},
    {type:"rename",id:"new",name:"Clips"},
  ]};
  const plan=planHome(catalog,rows,full,"agent",{...request,preview:true});
  assert.equal(plan.catalog,catalog);
  assert.equal(plan.result.created.length,1);
  const applied=planHome(catalog,rows,full,"agent",request), after=applied.catalog;
  const folder=applied.result.created[0];
  assert.equal(after.projects.a,folder);
  assert.equal(after.projects.b,folder);
  const index=homeIndex(after,rows,full);
  assert.equal(index.projects({folderId:folder,name:"A"})[0].folderPath,"YouTube / Clips");
  assert.deepEqual(ids(index.projects({folderId:null})),["loose"]);
  assert.equal(index.projects({folderId:"yt",descendants:true,stage:"Editing"}).length,3);
  assert.deepEqual(ids(index.projects({stage:"Archived"})),["archived"]);
  assert.equal(planHome(after,rows,full,"agent",request).catalog,after);
  assert.throws(()=>planHome(after,rows,full,"agent",{...request,actions:[]}),/requestId/);
  assert.throws(()=>planHome(after,rows,full,"other",request),/Home changed/);
  const lifted=planHome(after,rows,full,"agent",{version:index.listing.version,requestId:"lift",actions:[{type:"remove",id:folder}]}).catalog;
  assert.equal(lifted.projects.a,"yt");
  assert.equal(lifted.projects.b,"yt");
  assert.equal(catalog.projects.b,"tut");
});

test("Home rejects cycles, forged destinations, indirect access to private and archived projects",()=>{
  const limited:ToolAccess={role:"full",projects:["b","loose"]};
  const view=homeIndex(catalog,rows,limited);
  assert.deepEqual(ids(view.listing.folders),["yt","tut"]);
  assert.deepEqual(view.listing.actions,["moveProjects"]);
  const run=(access:ToolAccess, ...actions:Parameters<typeof planHome>[4]["actions"])=>planHome(catalog,rows,access,"x",{
    requestId:"move", version:homeIndex(catalog,rows,access).listing.version,actions});
  assert.equal(run(limited,{type:"moveProjects",ids:["loose"],parentId:"tut"}).catalog.projects.loose,"tut");
  assert.throws(()=>run(limited,{type:"moveProjects",ids:["b"],parentId:"work"}));
  assert.throws(()=>run(limited,{type:"moveProjects",ids:["loose","d"],parentId:"tut"}));
  assert.throws(()=>run(limited,{type:"create",name:"Secret",parentId:null}));
  assert.throws(()=>run(full,{type:"move",id:"yt",parentId:"deep"}));
  for(const role of ["none","viewer","editor"] as const){
    const access={...full,rules:[{id:"archived",role}]};
    assert.throws(()=>run(access,{type:"remove",id:"yt"}));
    assert.throws(()=>run(access,{type:"move",id:"yt",parentId:"work"}));
    assert.throws(()=>run(access,{type:"rename",id:"yt",name:"Other"}));
  }
  assert.equal(catalog.projects.loose,null);
});
