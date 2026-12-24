import {randomUUID} from 'node:crypto';
import {access,readFile,stat,statfs} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {rateLimit,type Actor} from './auth';
import {audit,businessTransaction,get,run} from './db';
import {fail} from './domain';
import {input,json} from './http';

export const mapRoot=()=>process.env.KUNDENRAUM_MAPS_DIR||path.resolve('data','round-maps');
export const routerHome=()=>process.env.KUNDENRAUM_ROUTER_HOME||path.resolve('.runtime','router');
export const hour=3600000;
export const week=168*hour;
export const staleAfter=14*24*hour;
export const mapFormat=1;
export const regions=['wien','niederosterreich','burgenland'] as const;
export type Region=typeof regions[number];
export type Sources=Record<Region,{timestamp:number;checksum:string}>;
export type Snapshot={format:number;folder:string;activated:number;dataAt:number;bytes:number;sources:Sources;addresses:number};
export type Progress={request:string;step:string;checked:number;next:number;error:string};
export async function saved<T>(name:string):Promise<T|undefined>{
  try{return JSON.parse(await readFile(path.join(mapRoot(),name+'.json'),'utf8'))}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
}
export const mapRequest=async()=>(await get<{request_id:string}>('SELECT request_id FROM round_maps WHERE id=1'))?.request_id;
export async function currentMap(){
  const data=await saved<Snapshot>('active');
  if(!data||data.format!==mapFormat||!/^set-[0-9a-f-]{36}$/.test(data.folder))return;
  const dir=path.join(mapRoot(),data.folder);
  try{
    await Promise.all(['addresses.sqlite','places.tsv','roads/properties','roads/edges','roads/shortcuts_car'].map(f=>access(path.join(dir,f))));
    return data;
  }catch{return}
}
export async function availableBytes(){
  try{const s=await statfs(mapRoot());return s.bsize*s.bavail}catch{return 0}
}
export async function capabilities(){
  if(!await mapRequest())return {maps:false,optimizer:false};
  const data=await currentMap().catch(()=>undefined);
  const old=data&&Date.now()-data.dataAt>staleAfter;
  return {maps:!!data,optimizer:!!data,mapDate:data?new Date(data.dataAt).toLocaleDateString('de-AT',{timeZone:'Europe/Vienna'}):undefined,
    mapWarning:old?'Kartenstand älter als 14 Tage. Bitte den Aktualisierungsstatus prüfen.':undefined};
}
async function status(){
  const [request,progress,active,free]=await Promise.all([mapRequest(),saved<Progress>('progress'),currentMap(),availableBytes()]);
  const configured=await access(path.join(routerHome(),'Router.class')).then(()=>true,()=>false);
  if(!request)return {configured,requested:false,free,step:'',error:''};
  const pending=progress?.request!==request;
  const since=Number(request.split(':')[0]);
  const lastBeat=await stat(path.join(mapRoot(),'.updating')).then(s=>s.mtimeMs,()=>0);
  const stale=Date.now()-10*60000;
  const stopped=pending ? since<stale : progress.step ? Math.max(lastBeat,progress.checked)<stale : progress.next<stale;
  const step=pending?'Wartet auf den Hintergrunddienst':progress.step;
  const error=stopped?'Die Kartenaktualisierung ist überfällig. Bitte den Hintergrunddienst prüfen und erneut versuchen.':pending?'':progress.error;
  return {configured,requested:true,free,
    step:stopped?'':step,error,
    checked:progress?.checked,next:pending?undefined:progress.next,bytes:active?.bytes,dataAt:active?.dataAt,addresses:active?.addresses,
    old:!!active&&Date.now()-active.dataAt>staleAfter};
}
export async function mapsSettings(request:Request,actor:Actor){
  if(actor.role!=='admin'||!actor.csrf)fail('Bitte persönlich als Administrator anmelden.',403);
  if(request.method==='GET')return json(await status());
  if(request.method!=='POST')fail('Methode nicht erlaubt.',405);
  await rateLimit('maps-config:'+actor.subject,5);
  z.object({action:z.literal('update')}).strict().parse(await input(request));
  await businessTransaction(async()=>{
    await run('INSERT INTO round_maps(id,request_id) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET request_id=excluded.request_id',Date.now()+':'+randomUUID());
    await audit(actor.subject,'maps.update','rounds',{});
  });
  return json(await status(),202);
}
