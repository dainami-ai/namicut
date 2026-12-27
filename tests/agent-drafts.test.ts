import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, realpath, rm, writeFile, rename, symlink } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { readLocalDraft, writeLocalDraft } from "../apps/desktop/agent-drafts";
import { readDraft, readPack, savePack } from "../packages/project-core/project-home";
import { emptyPack } from "../packages/project-core/publish-pack";

async function fixture(t: TestContext) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(),"nami-post-")));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const media = path.join(directory,"media");
  await mkdir(media);
  const image = path.join(media,"PRIVATE.png");
  await sharp({create:{width:16,height:16,channels:3,background:"blue"}}).png().toFile(image);
  const ctx: Parameters<typeof writeLocalDraft>[0] = {
    directory, projectId:"video", client:"Editor", verify(){}, waiting:()=>false,
    roots:async () => [{id:"media",name:"media",path:media}],
    pick:async () => [image],
    frame:async () => assert.fail("No frame expected"),
  };
  return {ctx, directory, image};
}

test("local platform edits target one current row and preserve account controls", async t => {
  const {ctx, directory} = await fixture(t);
  const pack = await savePack(directory,{...emptyPack(),apps:[
    {app:"youtube",account:"PRIVATE-a",text:"One",on:true,privacy:"Private",aiLabel:true},
    {app:"youtube",account:"PRIVATE-b",text:"Two",on:false,extra:{tags:"existing"}},
  ]},0);
  const view = await readLocalDraft(ctx);
  assert.ok(!/PRIVATE|account|privacy|aiLabel|"on"/.test(JSON.stringify(view)));
  const edit = {op:"app.set",app:"youtube",text:"Updated"};
  const write = (op:object,version=1) => writeLocalDraft(ctx,{version,ops:[op]});
  await assert.rejects(write(edit),/rowRef/);
  for (const fields of [{on:true},{account:null},{privacy:"Public"},{aiLabel:false},{extra:{account:"A"}},{op:"app.copy"},{op:"app.remove"}])
    await assert.rejects(write({...edit,...fields}),/Publishing requests/);
  await assert.rejects(writeLocalDraft(ctx,{stage:"Posted"}),/Publishing requests/);
  const rowRef = view.apps[1].rowRef;
  await writeLocalDraft(ctx,{version:1,stage:"Ready",ops:[
    {...edit,rowRef,extra:{comment:"First"}},{op:"app.set",app:"x",text:"Test #clip"}]});
  const saved = (await readPack(directory,[])).pack;
  assert.equal((await readDraft(directory)).stageOverride,"Ready");
  assert.deepEqual(saved.apps,[pack.apps[0],{...pack.apps[1],text:"Updated",extra:{tags:"existing",comment:"First"}},
    {app:"x",text:"Test #clip",on:false}]);
  await assert.rejects(write({...edit,rowRef},2),/rowRef/);
  await assert.rejects(write(edit),/Draft changed/);
});

test("selected covers copy only valid images, with rollback on error, cancellation and review", async t => {
  const {ctx, directory, image} = await fixture(t);
  const sibling = path.join(directory,"sibling.png");
  await writeFile(sibling,"broken");
  const pick = {op:"cover.add",pick:true};
  const save = () => writeLocalDraft(ctx,{version:0,ops:[{op:"title.set",text:"Title"},pick]});
  await assert.rejects(writeLocalDraft(ctx,{version:0,ops:[{op:"cover.add",source:sibling}]}),/project file/);
  ctx.pick = async () => [];
  await assert.rejects(save(),/cancelled/);
  ctx.pick = async () => [image,sibling];
  await assert.rejects(save(),/PNG/);
  const copies = () => readdir(path.join(directory,"publish-files"));
  assert.deepEqual(await copies(),[]);
  ctx.pick = async () => [image];
  let checks = 0;
  ctx.waiting = () => ++checks >= 6;
  await assert.rejects(save(),/review is waiting/);
  assert.deepEqual(await copies(),[]);
  assert.equal((await readLocalDraft(ctx)).version,0);
  ctx.waiting = () => false;
  await writeLocalDraft(ctx,{version:0,ops:[{op:"cover.add",source:"media/PRIVATE.png"},pick]});
  assert.equal((await copies()).length,2);
  assert.ok(!JSON.stringify(await readLocalDraft(ctx)).includes("PRIVATE"));
});

test("a save or revocation during image selection wins before any copy", async t => {
  const {ctx, directory, image} = await fixture(t);
  const save = () => writeLocalDraft(ctx,{version:0,ops:[{op:"cover.add",pick:true}]});
  ctx.pick = async () => {
    ctx.verify = () => { throw Error("Access changed"); };
    return [image];
  };
  await assert.rejects(save());
  ctx.verify = () => {};
  ctx.pick = async () => {
    await savePack(directory,{...emptyPack(),titles:[{id:"one",text:"Keep this"}]},0);
    return [image];
  };
  await assert.rejects(save(),/Draft changed/);
  assert.deepEqual((await readLocalDraft(ctx)).titles,[{id:"one",text:"Keep this"}]);
  assert.ok(!(await readdir(directory)).includes("publish-files"));
});

test("only project video exports can supply frames and no private delivery data is disclosed", async t => {
  const {ctx,directory} = await fixture(t);
  const meta = {revision:1,duration:1_000_000,width:400,height:300,fps:30,createdAt:new Date().toISOString()};
  await writeFile(path.join(directory,"delivery.nami.json"), JSON.stringify({schemaVersion:2,finalExportId:"v1",exports:[
    {...meta,id:"v1",path:"exports/PRIVATE.mp4",copyPath:"/PRIVATE"},
    {...meta,id:"a1",path:"exports/PRIVATE.wav",kind:"audio",format:"wav"},
  ]}));
  const draft = await readLocalDraft(ctx);
  assert.deepEqual(draft.exports.map(v=>v.id),["v1"]);
  assert.ok(!JSON.stringify(draft).includes("PRIVATE"));
  await assert.rejects(writeLocalDraft(ctx,{version:0,ops:[{op:"video",exportId:"a1"}]}));
  ctx.frame = async (dir,id,time) => {
    assert.deepEqual([dir,id,time],[directory,"v1",0.3]);
    return {path:"publish-files/frame.jpg"};
  };
  await writeLocalDraft(ctx,{version:0,ops:[{op:"video",exportId:"v1"},{op:"cover.add",time:0.3}]});
  assert.equal((await readLocalDraft(ctx)).covers.length,1);
});

test("a replaced cover parent cannot redirect an approved source during selection", async t => {
  const {ctx, directory, image} = await fixture(t);
  const media = path.dirname(image), original = media + "-old", outside = media + "-other";
  await mkdir(outside);
  await sharp({create:{width:16,height:16,channels:3,background:"red"}}).png().toFile(path.join(outside,"PRIVATE.png"));
  ctx.pick = async () => {
    await rename(media, original);
    await symlink(outside, media, "junction");
    return [path.join(original,"PRIVATE.png")];
  };
  await assert.rejects(writeLocalDraft(ctx,{version:0,ops:[
    {op:"cover.add",source:"media/PRIVATE.png"}, {op:"cover.add",pick:true}
  ]}), /project file|PNG/);
  assert.equal((await readLocalDraft(ctx)).version,0);
  assert.deepEqual(await readdir(path.join(directory,"publish-files")).catch(e => { if (e.code === "ENOENT") return []; throw e; }),[]);
});
