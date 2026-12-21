import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {copyLocalRealm,patchIdentity,identityPatchNeeded} from '../scripts/patch-keycloak.mjs';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
async function fixture(t:TestContext){
 const home=await mkdtemp(path.join(tmpdir(),'kundenraum-security-'));
 t.after(async()=>{if(path.dirname(home)!==path.resolve(tmpdir())||!path.basename(home).startsWith('kundenraum-security-'))throw new Error('Invalid test directory');await rm(home,{recursive:true,force:true});});
 const dir=path.join(home,'lib/lib/main');await mkdir(dir,{recursive:true});
 const artifacts=['a','b'].map(name=>({file:name+'.jar',coordinate:'test:'+name,version:'2',originalSha256:hash('old-'+name),sha256:hash('new-'+name),url:'https://repo.maven.apache.org/maven2/test/'+name}));
 for(const a of artifacts)await writeFile(path.join(dir,a.file),'old-'+a.coordinate.slice(5));
 return{home,dir,artifacts};
}
test('Identity-Sicherheitsupdate prüft alle Downloads vor der ersten Änderung und ist wiederholbar',async t=>{
 const {home,dir,artifacts}=await fixture(t);let downloads=0;
 const download:typeof fetch=async url=>{downloads++;return new Response('new-'+String(url).at(-1));};
 assert.equal(await identityPatchNeeded(home,artifacts),true);
 assert.equal(await patchIdentity(home,{artifacts,download}),2);
 assert.equal(await identityPatchNeeded(home,artifacts),false);
 assert.equal(await readFile(path.join(dir,'a.jar'),'utf8'),'new-a');
 assert.equal(await patchIdentity(home,{artifacts,download}),0);assert.equal(downloads,2);
});
test('Falscher Downloadhash oder unerwartete Eingabebibliothek verändert keine JAR-Datei',async t=>{
 const {home,dir,artifacts}=await fixture(t);
 await assert.rejects(patchIdentity(home,{artifacts,download:async url=>new Response(String(url).endsWith('/a')?'new-a':'corrupt')}),/checksum mismatch/);
 assert.equal(await readFile(path.join(dir,'a.jar'),'utf8'),'old-a');assert.equal(await readFile(path.join(dir,'b.jar'),'utf8'),'old-b');
 await writeFile(path.join(dir,'b.jar'),'unexpected');
 await assert.rejects(patchIdentity(home,{artifacts,download:async()=>new Response('new-a')}),/Unexpected Keycloak library/);
 assert.equal(await readFile(path.join(dir,'a.jar'),'utf8'),'old-a');
});
test('Lokales Keycloak-Update übernimmt H2 erst nach dem Stopp und bewahrt beide Datenbanken',async t=>{
 const {home}=await fixture(t);
 const previous={keycloakHome:home,keycloakVersion:'26.8.2'},next=path.join(home,'next');
 const h2='data/h2/keycloakdb.mv.db',source=path.join(home,h2),target=path.join(next,h2);
 await mkdir(path.dirname(source),{recursive:true});
 await writeFile(source,'running');
 await assert.rejects(copyLocalRealm(previous,next,async()=>{throw new Error('still running');}),/still running/);
 await assert.rejects(readFile(target),{code:'ENOENT'});
 await copyLocalRealm(previous,next,async()=>{await writeFile(source,'stopped');});
 assert.equal(await readFile(target,'utf8'),'stopped');
 await writeFile(target,'newer');
 await assert.rejects(copyLocalRealm(previous,next,async()=>{}),{code:'EEXIST'});
 assert.equal(await readFile(target,'utf8'),'newer');
 assert.equal(await readFile(source,'utf8'),'stopped');
 await assert.rejects(copyLocalRealm({...previous,keycloakVersion:'26.99.0'},next,async()=>{}),/neuere lokale/);
});
