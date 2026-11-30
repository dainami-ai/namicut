import {spawnSync} from 'node:child_process';
for(const script of ['test-motion-isolation','test-motion-export-isolation','test-motion-paths','test-community-download']) {
 const result=spawnSync(process.execPath,[`scripts/${script}.mjs`],{stdio:'inherit'});
 if(result.status!==0)process.exit(result.status??1);
}
