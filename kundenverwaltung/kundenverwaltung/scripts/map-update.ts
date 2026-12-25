import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setPriority} from 'node:os';
import {createWriteStream} from 'node:fs';
import {mkdir,readdir,readFile,rename,rm,stat,unlink,utimes,writeFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {availableBytes,currentMap,hour,mapFormat,mapRequest,mapRoot,regions,saved,staleAfter,week,
  type Progress,type Region,type Snapshot,type Sources} from '../lib/round-settings';
import {javaArgs,renderRoute} from '../lib/round-routing';
import {resolveAddresses} from '../lib/round-address';
import {AppError} from '../lib/domain';

const base='https://download.openstreetmap.fr/extracts/europe/austria/';
const names={wien:'Wien',niederosterreich:'Niederösterreich',burgenland:'Burgenland'};
const limit=700*1024**2;
type Report=(step:string)=>Promise<void>;
class UpdateError extends Error{}

async function source(file:string,timeout:number){
  const res=await fetch(base+file,{redirect:'error',signal:AbortSignal.timeout(timeout),headers:{'User-Agent':'Kundenraum Regional Maps/1.0'}});
  if(!res.ok||!res.body)throw new UpdateError('Die Kartenquelle ist gerade nicht erreichbar.');
  return res;
}
async function metadata(){
  const sources={} as Sources;
  for(const key of regions){
    const state=await (await source(key+'.state.txt',30000)).text();
    const timestamp=Date.parse(state.replaceAll('\\:',':').match(/^timestamp=(.+)$/m)?.[1]||'');
    const checksum=(await (await source(key+'.osm.pbf.md5',30000)).text()).split(/\s+/)[0];
    if(!Number.isFinite(timestamp)||timestamp>Date.now()+hour||!(/^[a-f0-9]{32}$/.test(checksum)))
      throw new UpdateError('Stand oder Prüfsumme der Quelldaten fehlt.');
    sources[key]={timestamp,checksum};
  }
  return sources;
}
async function download(dir:string,key:Region,expected:string){
  const file=key+'.osm.pbf',res=await source(file,15*60000);
  // Transport uses HTTPS. Check against the publisher's sidecar for truncated
  // transfers and snapshots that changed during a download.
  const hash=createHash('md5');
  let bytes=0;
  async function* chunks(){
    for await(const part of res.body!){
      bytes+=part.byteLength;
      if(bytes>limit)throw new UpdateError('Die Regionaldatei ist unerwartet groß.');
      hash.update(part);yield part;
    }
  }
  await pipeline(chunks(),createWriteStream(path.join(dir,file),{flags:'wx'}));
  if(bytes<10000000||hash.digest('hex')!==expected)throw new UpdateError('Download für '+names[key]+' unvollständig. Prüfsumme stimmt nicht.');
}
async function run(step:string,command:string,args:string[],failure='Verarbeitung fehlgeschlagen. Bitte die Installation erneut versuchen.'){
  await new Promise<void>((resolve,reject)=>{
    const child=spawn(command,args,{windowsHide:true,stdio:['ignore','ignore','pipe'],timeout:45*60000});
    // Let the web and database processes go first on a shared server.
    if(child.pid)try{setPriority(child.pid,10)}catch{ /* optional on restricted hosts */ }
    let previous='',outOfMemory=false;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',(text:string)=>{
      // Only classify the error. Never display or log raw subprocess output.
      const chunk=previous+text;
      if(/OutOfMemoryError|heap out of memory|not enough memory|Cannot allocate memory/i.test(chunk))outOfMemory=true;
      previous=chunk.slice(-48);
    });
    child.once('error',()=>reject(new UpdateError(step+' konnte nicht gestartet werden. Bitte den Hintergrunddienst prüfen.')));
    child.once('close',(code,signal)=>{
      if(code===0)return resolve();
      let problem=failure;
      if(outOfMemory)problem='Für die Verarbeitung war zu wenig Arbeitsspeicher verfügbar.';
      else if(signal==='SIGKILL'||code===137)problem='Der Server hat den Prozess beendet. Bitte den freien Arbeitsspeicher prüfen.';
      else if(child.killed)problem='Die Verarbeitung hat das Zeitlimit überschritten.';
      reject(new UpdateError(step+' · '+problem));
    });
  });
}
function checkRenderer(){
  return run('Kartendarstellung prüfen','java',javaArgs('Router','--check-renderer'),
    'Die Kartenbeschriftung oder PNG-Ausgabe funktioniert nicht. Bitte das Server-Image aktualisieren.');
}
async function diskUsage(dir:string):Promise<number>{
  let bytes=0;
  for(const file of await readdir(dir,{withFileTypes:true})){
    const name=path.join(dir,file.name);
    if(file.isDirectory())bytes+=await diskUsage(name);
    if(file.isFile())bytes+=(await stat(name)).size;
  }
  return bytes;
}
async function build(dir:string,sources:Sources,report:Report){
  if(await availableBytes()<3*1024**3)throw new UpdateError('Mindestens 3 GB freien Speicher für die Aktualisierung bereitstellen.');
  for(const key of regions){
    await report('Lade '+names[key]);
    await download(dir,key,sources[key].checksum);
  }
  await report('Verbinde die drei Regionen');
  await run('Regionen zusammenführen','java',javaArgs('Extract',dir));
  for(const key of regions)await unlink(path.join(dir,key+'.osm.pbf'));
  await report('Erstelle das Adressverzeichnis');
  await run('Adressverzeichnis erstellen',process.execPath,['--import','tsx','scripts/map-addresses.ts',dir]);
  await unlink(path.join(dir,'addresses.tsv'));
  await report('Berechne das Straßennetz');
  await run('Straßennetz berechnen','java',javaArgs('Roads',dir));
  await unlink(path.join(dir,'east.osm.gz'));
  await report('Prüfe Testadressen');
  let points;
  try{
    points=resolveAddresses(dir,['Wien Westbahnhof','St. Pölten','Eisenstadt'].map(address=>({address,label:'Test'})));
  }catch(error){
    if(error instanceof AppError&&error.status===422)
      throw new UpdateError('Wien Westbahnhof, St. Pölten oder Eisenstadt ist im neuen Adressverzeichnis nicht eindeutig zu finden.');
    throw new UpdateError('Das neue Adressverzeichnis konnte nicht gelesen werden.');
  }
  await report('Prüfe Teststrecke und Kartenbild');
  const test=await renderRoute(dir,points,'map',['145943','145943']).catch((error:unknown)=>{
    if(error instanceof AppError&&error.status===422)
      throw new UpdateError('Die Teststrecke zwischen Wien, St. Pölten und Eisenstadt ist im neuen Straßennetz nicht befahrbar.');
    throw new UpdateError('Die lokale Routenberechnung konnte keine Karte für die Teststrecke erstellen. Bitte das Kartenmodul im Server-Image prüfen.');
  });
  if(test.meters<100000||test.meters>300000)throw new UpdateError('Die Proberoute durch alle drei Bundesländer ist unplausibel.');
  const counts=JSON.parse(await readFile(path.join(dir,'counts.json'),'utf8'));
  return regions.reduce((total,key)=>total+counts[key],0);
}

async function publish(name:string,value:unknown){
  const dest=path.join(mapRoot(),name+'.json');
  await writeFile(dest+'.new',JSON.stringify(value),{mode:0o644});
  await rename(dest+'.new',dest);
}
function removeSet(folder:string){
  if(!/^set-[0-9a-f-]{36}$/.test(folder))throw Error('Unexpected map folder');
  return rm(path.join(mapRoot(),folder),{recursive:true,force:true});
}
async function cleanup(active?:Snapshot){
  // The writer is exclusive. Keep old files available for in-flight 90s routing jobs.
  if(active&&Date.now()-active.activated<3*60000)return;
  for(const name of await readdir(mapRoot())){
    if(name!==active?.folder&&/^set-[0-9a-f-]{36}$/.test(name))await removeSet(name);
  }
}
function due(request:string,prior:Progress|undefined,snapshot:Snapshot|undefined){
  if(!prior||prior.request!==request||prior.step)return true;
  return prior.next<=Date.now()||(!snapshot&&!prior.error);
}
const jobs={metadata,checkRenderer,build};
export async function updateMaps(request:string,overrides:Partial<typeof jobs>={}){
  const deps={...jobs,...overrides};
  const root=mapRoot(),lock=path.join(root,'.updating');
  await mkdir(root,{recursive:true});
  // Compose runs one worker. The lease also protects a rolling restart.
  try{await mkdir(lock)}catch(e){
    if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;
    if(Date.now()-(await stat(lock)).mtimeMs<5*60000)return;
    await rm(lock,{recursive:true,force:true});
    await mkdir(lock);
  }
  const heartbeat=setInterval(()=>{
    const now=new Date();
    void utimes(lock,now,now).catch(()=>{});
  },30000);
  try{
    const active=await currentMap(),progress=await saved<Progress>('progress');
    await cleanup(active);
    if(!due(request,progress,active))return;
    if(progress?.request===request&&progress.step){
      // A stale lease leaves an unfinished job. Do not start a resource-intensive
      // download loop on every worker restart, especially after an out-of-memory kill.
      await publish('progress',{...progress,step:'',next:Date.now()+6*hour,
        error:'Kartenaktualisierung unterbrochen · '+progress.step+'. Bitte den Hintergrunddienst und den Arbeitsspeicher prüfen.'});
      return;
    }
    const state:Progress={request,step:'',checked:Date.now(),next:0,error:''};
    const report:Report=async step=>{state.step=step;await publish('progress',state)};
    let temporary='';
    try{
      await report('Prüfe neue Kartenstände');
      const sources=await deps.metadata();
      const dataAt=Math.min(...regions.map(k=>sources[k].timestamp));
      if(Date.now()-dataAt>staleAfter||regions.some(k=>sources[k].timestamp<(active?.sources[k].timestamp??0)))
        throw new UpdateError('Kartenquelle ist veraltet. Es wurde kein älterer Stand übernommen.');
      if(!active||regions.some(k=>sources[k].checksum!==active.sources[k].checksum)){
        await report('Prüfe Kartendarstellung und Schriftarten');
        await deps.checkRenderer();
        temporary='set-'+randomUUID();
        const dir=path.join(root,temporary);
        await mkdir(dir);
        const addresses=await deps.build(dir,sources,report);
        const snapshot:Snapshot={format:mapFormat,folder:temporary,activated:Date.now(),bytes:await diskUsage(dir),dataAt,sources,addresses};
        if(!(addresses>=500000)||active&&addresses<active.addresses*0.85)throw new UpdateError('Unvollständiges Adressverzeichnis.');
        await publish('active',snapshot);
        temporary='';
      }else if(active.dataAt!==dataAt){
        await publish('active',{...active,sources,dataAt});
      }
      state.next=Math.min(Date.now()+week,dataAt+staleAfter);
    }catch(error){
      state.error=error instanceof UpdateError?error.message:state.step+' fehlgeschlagen. Verbindung, Speicher und Hintergrunddienst prüfen.';
      state.next=Date.now()+6*hour;
      if(temporary)await removeSet(temporary);
    }
    await report('');
  }finally{clearInterval(heartbeat);await rm(lock,{recursive:true,force:true})}
}

let busy=false;
export async function mapTick(){
  if(busy)return;
  busy=true;
  try{
    const request=await mapRequest();
    if(request)await updateMaps(request);
  }catch{console.error('Regionale Karten: Status oder Arbeitsverzeichnis nicht verfügbar.')}
  finally{busy=false}
}
