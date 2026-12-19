import {build} from 'esbuild';
import { runTest } from './scratch.cjs';
await build({entryPoints:['tests/motion-isolation.export.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'dist/motion-isolation-export.mjs'});
await runTest(['dist/motion-isolation-export.mjs']);
