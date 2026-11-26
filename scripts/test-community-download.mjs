import {build} from 'esbuild';
import {spawnSync,execFileSync} from 'node:child_process';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'namicut-test-cert-'));
try{
 await fs.writeFile(path.join(dir,'openssl.cnf'),'[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:TRUE\n');
 execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config',path.join(dir,'openssl.cnf'),'-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem')],{stdio:'ignore'});
 await build({entryPoints:['tests/community-download.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:'dist/community-download.mjs'});
 const result=spawnSync(process.execPath,['dist/community-download.mjs'],{stdio:'inherit',env:{...process.env,NODE_EXTRA_CA_CERTS:path.join(dir,'cert.pem'),NAMI_TEST_CERT_DIR:dir}});process.exitCode=result.status??1;
}finally{await fs.rm(dir,{recursive:true,force:true});}
