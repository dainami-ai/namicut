// The six-part check for a style folder: npm run check:style -- <folder> [<folder>...]
import {build} from 'esbuild';
const folders=process.argv.slice(2);
if(!folders.length)throw Error('Usage: npm run check:style -- <style-folder> [<style-folder>...]');
await build({entryPoints:['packages/motion/style-check.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'dist/style-check.mjs',logLevel:'error'});
const {checkStyles,describeCheck}=await import('../dist/style-check.mjs');
for(const folder of folders){
 const results=await checkStyles(folder);
 if(!results.length)throw Error(folder+' has no style');
 for(const r of results){console.log(describeCheck(r));if(!r.ok)process.exitCode=1;}
}
