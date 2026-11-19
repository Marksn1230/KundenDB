import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {get,databaseDriver} from './db';

export type ComponentVersion={name:string;version:string;group:string;source:string;direct:boolean;installed:boolean|null};
type LockEntry={version?:string;dev?:boolean;optional?:boolean};
const read=(file:string)=>readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(),file),'utf8');
export async function componentVersions(){
 const components:ComponentVersion[]=[];
 const add=(name:string,version:string,group:string,source:string,direct=true,installed:boolean|null=null)=>components.push({name,version,group,source,direct,installed});
 add('Node.js',process.versions.node,'Laufzeit','Gemessen');
 add('OpenSSL (Node.js)',process.versions.openssl,'Laufzeit','Gemessen');
 add('V8',process.versions.v8,'Laufzeit','Gemessen');
 for(const [name,version]of Object.entries(process.versions))if(!['node','openssl','v8'].includes(name)&&version)add(name,version,'Laufzeit · Node.js eingebettet','Gemessen');
 const osFile='/etc/os-release';
 const osName=existsSync(osFile)?readFileSync(osFile,'utf8').match(/^PRETTY_NAME="?([^"\n]+)/m)?.[1]:undefined;
 const alpine=existsSync('/etc/alpine-release')?readFileSync('/etc/alpine-release','utf8').trim():null;
 add('Betriebssystem',alpine?'Alpine Linux '+alpine:osName||os.type()+' '+os.release(),'Laufzeit','Gemessen');
 if(databaseDriver()==='postgres')add('PostgreSQL',String((await get<{server_version:string}>('SHOW server_version'))!.server_version),'Datenbank','Gemessen');
 else add('SQLite',String((await get<{version:string}>('SELECT sqlite_version() AS version'))!.version),'Datenbank','Gemessen');
 const pkg=JSON.parse(read('package.json')),lock=JSON.parse(read('package-lock.json')) as {packages:Record<string,LockEntry>};
 add('Anwendung',pkg.version,'Laufzeit','package.json');
 const npmBuild=read('Dockerfile').match(/npm install --global npm@(\S+)/);if(npmBuild)add('npm (nur Build)',npmBuild[1],'Build','Dockerfile');
 for(const [file,item]of Object.entries(lock.packages)){
  if(!file||!item.version)continue;
  const name=file.split('node_modules/').at(-1)!;
  const direct=!file.slice(13).includes('node_modules/')&&Boolean(pkg.dependencies?.[name]||pkg.devDependencies?.[name]);
  const installedFile=path.join(/* turbopackIgnore: true */ process.cwd(),file,'package.json'),installed=existsSync(installedFile);
  const version=installed?JSON.parse(readFileSync(installedFile,'utf8')).version:item.version;
  add(name,version,item.dev?'npm · Entwicklung':'npm · Laufzeit',installed?'Installiert':'Lockdatei (nicht installiert)',direct,installed);
 }
 const compose=JSON.parse(read('compose.server.yml'));
 for(const [name,service]of [['Caddy','caddy'],['Keycloak','keycloak'],['PostgreSQL-Container','db']])add(name,compose.services[service].image.split(':').at(-1),'Container','Build-Vorgabe');
 const jre=read('deploy/Keycloak.Dockerfile').match(/OpenJDK\d+U-jre_x64_alpine-linux_hotspot_([\d._]+)\.tar\.gz/);
 if(jre)add('Temurin Java',jre[1].replace(/_(\d+)$/,'+$1'),'Container','Build-Vorgabe');
 const patches=JSON.parse(read('deploy/keycloak-security.json')) as {keycloakVersion:string;artifacts:{coordinate:string;version:string}[]};
 const javaFile='deploy/keycloak-components.json';
 if(existsSync(path.join(/* turbopackIgnore: true */ process.cwd(),javaFile))){
  const inventory=JSON.parse(read(javaFile)) as {keycloakVersion:string;components:{name:string;version:string}[]};
  if(inventory.keycloakVersion===patches.keycloakVersion)for(const item of inventory.components)add(item.name,patches.artifacts.find(p=>p.coordinate===item.name)?.version||item.version,'Java · Keycloak','Build-Inventar',false);
 }
 for(const patch of patches.artifacts)if(!components.some(c=>c.group==='Java · Keycloak'&&c.name===patch.coordinate))add(patch.coordinate,patch.version,'Java · Keycloak','Sicherheitsmanifest');
 for(const [name,file]of [['Caddy','deploy/caddy/go.mod'],['PostgreSQL-Hilfsprozess','deploy/gosu/go.mod']]){
  const text=read(file),go=text.match(/^go\s+(\S+)/m);if(go)add('Go ('+name+')',go[1],'Build','Build-Vorgabe');
  for(const line of text.split('\n')){const m=line.trim().match(/^(?:require\s+)?(\S+\/\S+)\s+(v\S+)(?:\s|$)/);if(m)add(m[1],m[2],'Go · '+name,'go.mod',false);}
 }
 return {generated_at:new Date().toISOString(),components:components.sort((a,b)=>a.group.localeCompare(b.group)||a.name.localeCompare(b.name))};
}
