import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
await build({entryPoints:['tests/motion-preview.renderer.tsx'],bundle:true,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},outfile:'dist/motion-preview-test.js'});
await build({entryPoints:['tests/motion-paths.electron.ts'],bundle:true,platform:'node',format:'cjs',packages:'external',outfile:'dist/motion-paths.cjs'});
process.exit(spawnSync('node_modules/.bin/electron',['dist/motion-paths.cjs'],{stdio:'inherit'}).status??1);
