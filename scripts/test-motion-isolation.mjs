import { build } from 'esbuild';
import { runTest } from './scratch.cjs';
await build({entryPoints:['tests/motion-isolation.electron.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/motion-isolation.cjs'});
await runTest(['dist/motion-isolation.cjs'], { electron: true });
