import {build} from 'esbuild';
import { runTest } from './scratch.cjs';
await build({entryPoints:['tests/motion-preview.renderer.tsx'],bundle:true,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},outfile:'dist/motion-preview-test.js'});
await build({entryPoints:['tests/motion-standalone.electron.ts'],bundle:true,platform:'node',format:'cjs',packages:'external',outfile:'dist/motion-standalone.cjs'});
await runTest(['dist/motion-standalone.cjs'], { electron: true });
