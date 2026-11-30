import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
await build({entryPoints:['tests/motion-isolation.export.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'dist/motion-isolation-export.mjs'});
process.exit(spawnSync(process.execPath,['dist/motion-isolation-export.mjs'],{stdio:'inherit'}).status??1);
