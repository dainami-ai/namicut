// Original redistributable examples; never copies private creator materials.
import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
await build({entryPoints:['packages/motion/community.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'dist/community-builder.mjs'});
const {encodeCommunityArchive}=await import('../dist/community-builder.mjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const out='assets/community';await fs.mkdir(out,{recursive:true});
const license='CC0 1.0 Universal. These original NamiCut example materials are dedicated to the public domain. https://creativecommons.org/publicdomain/zero/1.0/\n';
const entries=[];
for(const [id,name,kind] of [['studio-starter','Studio starter','graphic'],['shorts-method','Shorts editing method','instruction'],['source-reference','Source reference example','mixed']]){
 const files=[];const add=(p,v)=>files.push({path:p,data:Buffer.from(typeof v==='string'?v:JSON.stringify(v,null,2))});
 const items=[];const item=(id,kind,manifest)=>items.push({id,kind,version:'1.0.0',manifest});
 add('LICENSE.txt',license);
 const requirements=kind==='mixed'?['External video generation: check the provider in your agent.']:[];
 add('skills/edit/instruction.json',{schema:'namicut.instruction/1',id:'edit',version:'1.0.0',name:kind==='graphic'?'Using Studio starter':'Edit a short',entry:'SKILL.md',requirements:kind==='mixed'?[{id:'generation',kind:'external',label:requirements[0],required:true}]:[]});
 add('skills/edit/SKILL.md',`# ${name}\n\nRead the selected project context. Ask for the intended message and audience.\n\n1. Select footage and write a concise brief.\n2. Assemble the story in NamiCut using the editor tools.\n3. Add graphics only where they clarify the message.\n4. Review playback and export before handing over.\n\n${kind==='mixed'?'This example needs an external generation provider configured in your agent. Adding this collection does not configure or call that provider.':'Keep source footage unchanged. Edit copies in the project.'}\n`);
 item('edit','instruction','skills/edit/instruction.json');
 if(kind==='graphic'){
 const source=`<!doctype html><html><head><style>html,body{margin:0;background:transparent;font-family:Arial,sans-serif}#card{position:absolute;left:8%;right:8%;top:30%;padding:5%;background:#192b36;color:#fff;border-radius:28px;border-left:12px solid #a4dbc6}h1{margin:0;font-size:76px;line-height:1.15}p{font-size:26px;color:#a4dbc6;letter-spacing:5px}</style></head><body><main data-composition-id="main" data-width="1280" data-height="720" data-duration="3"><section id="card"><p>ONE CLEAR IDEA</p><h1>A little clarity<br>changes everything.</h1></section></main><script>let now=0;window.__timelines={main:{seek(t){now=t;const a=Math.max(0,Math.min(1,t/.6,(3-t)/.4));document.getElementById('card').style.opacity=String(a);document.getElementById('card').style.transform='translateY('+((1-a)*32)+'px)'},time(){return now},duration(){return 3}}};</script></body></html>`;
 add('graphics/focus/index.html',source);const data=Buffer.from(source);
 add('graphics/focus/graphic.json',{schema:'namicut.graphic/1',id:'focus',version:'1.0.0',name:'Focus card',engine:'hyperframes/1',entry:'index.html',width:1280,height:720,duration:3000000,parameters:{},variables:[],files:[{path:'index.html',bytes:data.length,hash:hash(data)}]});item('focus','graphic','graphics/focus/graphic.json');
 }
 if(kind==='mixed'){add('graphics/reference/graphic.json',{schema:'example.graphics/1',id:'reference',version:'1.0.0',name:'External runtime source',engine:'example/1',entry:'source.js'});add('graphics/reference/source.js','// Original compatibility fixture. This runtime is not executed by NamiCut.\nexport const layout = { title: "Adapt before using" };\n');item('reference','graphic','graphics/reference/graphic.json');}
 add('collection.json',{schema:'namicut.collection/1',id,version:'1.0.0',name,description:kind==='graphic'?'An animated focus card and a simple editing guide.':kind==='instruction'?'A portable method for shaping short videos.':'Instructions plus graphics that need adaptation.',items,provenance:{author:'NamiCut',source:'Bundled original example',license:'CC0-1.0'}});
 const bytes=encodeCommunityArchive(files);await fs.writeFile(`${out}/${id}.namicutpack`,bytes);
 entries.push({id,name,description:kind==='graphic'?'An animated focus card and editing guide.':kind==='instruction'?'A reusable editing method for your agent.':'Learn how unsupported sources are handled.',author:'NamiCut',version:'1.0.0',license:'CC0-1.0',source:`https://github.com/mrdainami/namicut-packs/tree/examples-v1.0.0/examples/${id}`,artifact:`https://github.com/mrdainami/namicut-packs/releases/download/examples-v1.0.0/${id}.namicutpack`,sha256:hash(bytes),bundled:false,fallbackArtifact:`${id}.namicutpack`,files:files.map(f=>({path:f.path,bytes:f.data.length})),requirements,compatibility:kind==='graphic'?'Editable graphics + instructions':kind==='instruction'?'Instructions for your agent':'Instructions + source requiring adaptation'});
}
for(const entry of entries)entry.description='Developer example: '+entry.description[0].toLowerCase()+entry.description.slice(1);
await fs.writeFile(`${out}/catalogue.json`,JSON.stringify(entries,null,2)+'\n');
