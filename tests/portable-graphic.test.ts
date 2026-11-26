import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { scanLibrary, loadTemplate, saveInlineTemplate } from "../packages/motion/library";
import { connectRoot, updateRoot } from "../packages/motion/catalogue";
import { template } from "../packages/motion/index";
import { loadSourcePackage, packageAsset } from "../packages/motion/source-package";
import { loadGraphic, saveGraphic } from "../packages/motion/portable-graphic";

async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-portable-")));
  const source = path.join(root, "source"), project = path.join(root, "A"), library = path.join(root, "library");
  for (const dir of ["compositions", "assets/css", "assets/js", "assets/images", "assets/fonts", "assets/audio"]) await fs.mkdir(path.join(source, dir), {recursive:true});
  await fs.mkdir(library);
  await fs.writeFile(path.join(source, "index.html"), '<html><head><link rel="stylesheet" href="assets/css/theme.css"><script src="assets/js/theme.js"></script></head><body><div data-composition-src="compositions/card.html" data-duration="2"></div></body></html>');
  await fs.writeFile(path.join(source, "assets/css/theme.css"), '@font-face{font-family:Test;src:url(../fonts/test.woff2)} .card{color:red}');
  await fs.writeFile(path.join(source, "assets/js/theme.js"), 'window.theme="red";');
  await fs.writeFile(path.join(source, "assets/fonts/test.woff2"), 'font dependency bytes');
  await fs.writeFile(path.join(source, "assets/audio/tone.wav"), 'audio dependency bytes');
  await fs.writeFile(path.join(source, "assets/images/mark.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await fs.writeFile(path.join(source, "secret.txt"), 'must never copy');
  await fs.writeFile(path.join(source, "compositions/card.html"), `<html data-composition-variables='[{"id":"title","type":"string","default":"Default"},{"id":"image","type":"string","default":"assets/images/mark.svg"}]'><body><template><div data-composition-id="card" data-width="640" data-height="360" data-duration="2"><img src="assets/images/mark.svg"><audio src="assets/audio/tone.wav"></audio><b data-var-text="title"></b></div><script>window.__timelines.card={seek(){}};</script></template></body></html>`);
  const motion = await loadSourcePackage({entry:path.join(source, "compositions/card.html"), projectRoot:source, destination:project, roots:[{id:"fixture",name:"Fixture",path:source}], variables:{title:"Edited"}});
  return {root, source, project, library, motion};
}

test("portable graphics preserve nested dependencies, current/source values and survive source/project removal", async()=>{
  const f = await fixture();
  try {
    const saved = await saveGraphic({motion:f.motion, projectRoot:f.project, parent:f.library});
    const defaults = await saveGraphic({motion:f.motion, projectRoot:f.project, parent:f.library, values:"source"});
    assert.equal(saved.manifest.parameters.title, "Edited");
    assert.equal(defaults.manifest.parameters.title, "Default");
    assert.equal(saved.manifest.width, 640);
    assert.equal(saved.manifest.files.some(file=>file.path.endsWith("secret.txt")), false);
    for (const file of saved.manifest.files.filter(file=>/\.(html|css|js)$/.test(file.path))) {
      const text = await fs.readFile(path.join(saved.directory,file.path),"utf8");
      assert.doesNotMatch(text, /nami-motion:|file:\/\//);
      assert.ok(!text.includes(f.root));
    }
    await fs.rename(f.source, f.source+"-unavailable");
    await fs.rename(f.project, f.project+"-unavailable");
    const destination=path.join(f.root,"B");
    const listed = (await scanLibrary(f.library)).templates.find(t=>t.directory===saved.directory)!;
    assert.equal(listed.format,"graphic");
    const loaded = await loadTemplate(listed,destination);
    assert.equal(loaded.parameters.title,"Edited");
    assert.match(loaded.source,/nami-motion:\/\/asset/);
    assert.ok(loaded.source.includes("font-family:Test"));
    assert.match(loaded.source, /window\.theme\s*=\s*"red"/);
    const resaved = await saveGraphic({motion:loaded,projectRoot:destination,parent:f.library});
    assert.equal(resaved.manifest.files.some(file=>file.path.includes("source/source/")),false);
    assert.equal((await loadGraphic(resaved.directory,path.join(f.root,"C"))).parameters.title,"Edited");
  } finally {await fs.rm(f.root,{recursive:true,force:true});}
});

test("cancelled, missing and linked-footage saves publish nothing and retry after repair",async()=>{
  const f=await fixture();
  try {
    const signal=AbortSignal.abort();
    await assert.rejects(saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library,signal}),/cancelled/);
    await assert.rejects(saveGraphic({motion:{...f.motion,package:{...f.motion.package!,files:[...f.motion.package!.files,{path:"private.mov",hash:"",bytes:1}]}},projectRoot:f.project,parent:f.library}),/footage/);
    const file=path.join(f.project,"motion-sources",f.motion.package!.id,"assets/images/mark.svg");
    await fs.rename(file,file+".missing");
    await assert.rejects(saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library}));
    assert.deepEqual(await fs.readdir(f.library),[]);
    await fs.rename(file+".missing",file);
    await saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library});
    assert.equal((await fs.readdir(f.library)).length,1);
  }finally{await fs.rm(f.root,{recursive:true,force:true});}
});

async function rewriteFile(folder:string, file:string, text:string) {
  await fs.writeFile(path.join(folder,file),text);
  const manifest=JSON.parse(await fs.readFile(path.join(folder,"graphic.json"),"utf8"));
  const item=manifest.files.find((f:{path:string})=>f.path===file);
  item.hash=createHash("sha256").update(text).digest("hex"); item.bytes=Buffer.byteLength(text);
  await fs.writeFile(path.join(folder,"graphic.json"),JSON.stringify(manifest));
}

test("portable import rejects tampering, unlisted dependencies, remote references and escaped paths",async()=>{
  const f=await fixture();
  try {
    const saved=await saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library});
    const entry=saved.manifest.entry, original=await fs.readFile(path.join(saved.directory,entry),"utf8");
    const destination=path.join(f.root,"B");
    await fs.writeFile(path.join(saved.directory,entry),"tampered");
    await assert.rejects(loadGraphic(saved.directory,destination),/changed/);
    await fs.writeFile(path.join(saved.directory,"secret.js"),'throw new Error("never copied")');
    for (const ref of ["../../outside.js", "secret.js", "https://example.com/script.js"]) {
      await rewriteFile(saved.directory,entry,original.replace("</body>",`<script src="${ref}"></script></body>`));
      await assert.rejects(loadGraphic(saved.directory,destination));
      assert.deepEqual((await fs.readdir(destination)).filter(name=>name.startsWith(".graphic-import-")),[]);
    }
    await rewriteFile(saved.directory,entry,original);
    const manifest={...saved.manifest,engine:"unsupported/1"};
    await fs.writeFile(path.join(saved.directory,"graphic.json"),JSON.stringify(manifest));
    await assert.rejects(loadGraphic(saved.directory,destination),/Unsupported/);
    await fs.writeFile(path.join(saved.directory,"graphic.json"),JSON.stringify({...saved.manifest,files:[{path:"../outside",hash:"0".repeat(64),bytes:1}]}));
    await assert.rejects(loadGraphic(saved.directory,destination),/path/);
  }finally{await fs.rm(f.root,{recursive:true,force:true});}
});

test("a late interrupted publication leaves no partial item; a successful retry is independently loadable",async()=>{
  const f=await fixture();
  try {
    await assert.rejects(saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library,beforePublish(){throw new Error("Injected interrupted write");}}),/interrupted/);
    assert.deepEqual(await fs.readdir(f.library),[]);
    await assert.rejects(saveGraphic({motion:f.motion,projectRoot:f.project,parent:path.join(f.root,"does-not-exist")}));
    assert.deepEqual(await fs.readdir(f.library),[]);
    await saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library});
    assert.equal((await scanLibrary(f.library)).templates.length,1);
  }finally{await fs.rm(f.root,{recursive:true,force:true});}
});

test("legacy inline templates retain their format, parameters and load path",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"namicut-legacy-"));
  try {
    const motion=template("clear-title"); motion.parameters.title="Saved title";
    const directory=await saveInlineTemplate(motion,root,()=>{});
    const listed=(await scanLibrary(root)).templates[0];
    assert.equal(listed.directory,directory);
    const loaded=await loadTemplate(listed);
    assert.equal(loaded.parameters.title,"Saved title");
    assert.equal(loaded.source,motion.source);
    await assert.rejects(saveInlineTemplate({...motion,source:'<img src="nami-motion://asset/old/image.png">'},root,()=>{}),/unresolved/);
    assert.equal((await fs.readdir(root)).length,1);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("denied dependency writes clean staging without overwriting earlier saves",async(t)=>{
  const f=await fixture();
  try {
    const earlier=await saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library});
    const copy=fs.copyFile;
    t.mock.method(fs,"copyFile",async (...args:Parameters<typeof fs.copyFile>)=>{
      if (String(args[1]).includes(".namicut-save-")) throw Object.assign(new Error("Permission denied writing graphic dependency"),{code:"EACCES"});
      return copy(...args);
    });
    await assert.rejects(saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library}),/Permission denied/);
    t.mock.restoreAll();
    assert.deepEqual(await fs.readdir(f.library),[path.basename(earlier.directory)]);
    assert.equal((await loadGraphic(earlier.directory,path.join(f.root,"B"))).parameters.title,"Edited");
    await saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library});
    assert.equal((await scanLibrary(f.library)).templates.length,2);
  }finally{t.mock.restoreAll();await fs.rm(f.root,{recursive:true,force:true});}
});

test("standalone composition sources round-trip without a template wrapper",async()=>{
  const f=await fixture();
  try {
    const entry=path.join(f.source,"standalone.html");
    await fs.writeFile(entry,`<html data-composition-variables='[{"id":"title","type":"string","default":"Hello"}]'><body><div data-composition-id="plain" data-width="320" data-height="240" data-duration="1"><img src="assets/images/mark.svg"></div><script>window.__timelines.plain={seek(){}};</script></body></html>`);
    const motion=await loadSourcePackage({entry,projectRoot:f.source,destination:f.project,roots:[{id:"source",name:"source",path:f.source}]});
    const saved=await saveGraphic({motion,projectRoot:f.project,parent:f.library});
    const loaded=await loadGraphic(saved.directory,path.join(f.root,"B"));
    assert.equal(loaded.package!.targetId,undefined);
    assert.equal(loaded.parameters.title,"Hello");
    assert.equal(loaded.duration,1000000);
    assert.equal(saved.manifest.width,320);
    const original=await fs.readFile(path.join(saved.directory,saved.manifest.entry),"utf8");
    await rewriteFile(saved.directory,saved.manifest.entry,original.replace(/data-composition-id="plain"/, ""));
    await assert.rejects(loadGraphic(saved.directory,path.join(f.root,"C")),/composition-id root/);
    await rewriteFile(saved.directory,saved.manifest.entry,original);
    const asset=saved.manifest.files.find(file=>file.path.endsWith("mark.svg"))!;
    const target=path.join(saved.directory,asset.path), outside=path.join(f.root,"outside.svg");
    await fs.copyFile(target,outside);await fs.unlink(target);await fs.symlink(outside,target);
    await assert.rejects(loadGraphic(saved.directory,path.join(f.root,"D")),/inaccessible/);
  }finally{await fs.rm(f.root,{recursive:true,force:true});}
});


test("hiding, relinking and disconnecting a library preserve existing project graphic copies",async()=>{
  const f=await fixture();
  try {
    await fs.mkdir(path.join(f.root,".nami-editor"));
    await fs.writeFile(path.join(f.root,".nami-editor/workspace.json"),JSON.stringify({libraryFolders:[]}));
    const saved=await saveGraphic({motion:f.motion,projectRoot:f.project,parent:f.library});
    const destination=path.join(f.root,"B");
    const motion=await loadGraphic(saved.directory,destination);
    const r=await connectRoot(f.root,f.library);
    await updateRoot(f.root,r.id,"hide");
    await fs.rename(f.library,f.library+"-moved");
    await connectRoot(f.root,f.library+"-moved",r.id);
    await updateRoot(f.root,r.id,"disconnect");
    await fs.rm(f.library+"-moved",{recursive:true});
    for (const file of motion.package!.files) {
      const pinned=await packageAsset(destination,[motion.package!],motion.package!.id,file.path);
      assert.equal(createHash("sha256").update(await fs.readFile(pinned)).digest("hex"),file.hash);
    }
    assert.equal(motion.parameters.title,"Edited");
    await fs.mkdir(f.library);
    const resaved=await saveGraphic({motion,projectRoot:destination,parent:f.library});
    assert.equal((await loadGraphic(resaved.directory,path.join(f.root,"C"))).parameters.title,"Edited");
  } finally {await fs.rm(f.root,{recursive:true,force:true});}
});
