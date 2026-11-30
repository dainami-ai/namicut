// Explicit file list prevents accidentally publishing neighboring private media.
import {build} from 'esbuild';
import {promises as fs} from 'node:fs';
import path from 'node:path';
const [folder,listFile,output]=process.argv.slice(2);
if(!folder||!listFile||!output)throw Error('Usage: node scripts/pack-collection.mjs <collection-folder> <files.json> <output.namicutpack>');
const root=await fs.realpath(folder),names=JSON.parse(await fs.readFile(listFile,'utf8'));
if(!Array.isArray(names)||names.length>1499||names.some(n=>typeof n!=='string'))throw Error('files.json must list at most 1499 relative file paths');
const files=[];let size=0;
for(const name of [...new Set(['collection.json',...names])]) {
 if(path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw Error('Files must be inside the collection');
 const file=await fs.realpath(path.resolve(root,name));if(!file.startsWith(root+path.sep))throw Error('File escapes the collection');
 const stat=await fs.stat(file);size+=stat.size;if(!stat.isFile()||size>128*1024**2)throw Error('Only regular files, up to 128 MB, can be packed');
 files.push({path:name,data:await fs.readFile(file)});
}
await build({entryPoints:['packages/motion/community.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'dist/archive-tools.mjs'});
const {encodeCommunityArchive}=await import('../dist/archive-tools.mjs');
await fs.writeFile(output,encodeCommunityArchive(files),{flag:'wx'});
console.log(`Created ${output} with ${files.length} explicitly selected files.`);
