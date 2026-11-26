import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({entryPoints:['tests/motion-isolation.electron.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'dist/motion-isolation.cjs'});
process.exit(spawnSync('node_modules/.bin/electron',['dist/motion-isolation.cjs'],{stdio:'inherit'}).status??1);
