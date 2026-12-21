import {readFile,writeFile,rename,copyFile,mkdir,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const manifest=JSON.parse(await readFile(new URL('../deploy/keycloak-security.json',import.meta.url),'utf8'));
const digest=data=>createHash('sha256').update(data).digest('hex');
// The portable Windows starter uses a file-backed H2 realm. Keep its original
// database in the old installation, even if the new Keycloak fails to start.
export async function copyLocalRealm(previous,home,stop){
 const version=previous.keycloakVersion;
 if(!/^26\.\d+\.\d+$/.test(version)||version.localeCompare(manifest.keycloakVersion,'en',{numeric:true})>0)
  throw new Error('Unbekannte oder neuere lokale Keycloak-Version. Automatische Übernahme abgebrochen.');
 const source=path.join(previous.keycloakHome,'data/h2/keycloakdb.mv.db');
 const target=path.join(home,'data/h2');
 if(!(await stat(source)).size)throw new Error('Die lokale Keycloak-Datenbank ist leer.');
 await stop();
 await mkdir(target,{recursive:true});
 await copyFile(source,path.join(target,'keycloakdb.mv.db'),constants.COPYFILE_EXCL);
}
export async function identityPatchNeeded(home,artifacts=manifest.artifacts){
 for(const artifact of artifacts){
  const data=await readFile(path.join(home,'lib/lib/main',artifact.file));
  if(digest(data)!==artifact.sha256)return true;
 }
 return false;
}
export async function patchIdentity(home,{download=fetch,artifacts=manifest.artifacts}={}){
 const pending=[];
 // Validate the complete input and all downloads before replacing any library.
 for(const artifact of artifacts){
  if(path.basename(artifact.file)!==artifact.file||!artifact.url.startsWith('https://repo.maven.apache.org/maven2/'))throw new Error('Invalid security manifest.');
  const file=path.join(home,'lib/lib/main',artifact.file),current=digest(await readFile(file));
  if(current===artifact.sha256)continue;
  if(current!==artifact.originalSha256)throw new Error('Unexpected Keycloak library: '+artifact.file);
  const response=await download(artifact.url,{signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw new Error('Security artifact download failed: HTTP '+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(digest(bytes)!==artifact.sha256)throw new Error('Security artifact checksum mismatch: '+artifact.coordinate);
  pending.push({file,bytes,artifact});
 }
 for(const {file,bytes,artifact} of pending){
  // Preserve Quarkus classpath filenames; actual Maven metadata is inside the new JAR.
  await writeFile(file+'.security.tmp',bytes,{mode:0o644});await rename(file+'.security.tmp',file);
  console.log('Security update: '+artifact.coordinate+' '+artifact.version);
 }
 return pending.length;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(!process.argv[2])throw new Error('Usage: node scripts/patch-keycloak.mjs KEYCLOAK_HOME');
 await patchIdentity(path.resolve(process.argv[2]));
}
