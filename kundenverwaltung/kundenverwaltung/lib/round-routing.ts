import {spawn} from 'node:child_process';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {z} from 'zod';
import {AppError,fail} from './domain';
import {resolveAddresses,type Coordinates} from './round-address';
import {optimizeOrder} from './round-optimizer';
import {currentMap,mapRequest,mapRoot,routerHome} from './round-settings';
import {destination,type AreaMap,type Draft,type Round,type RoutePlan} from './round';

const rendered=z.object({meters:z.number().nonnegative(),image:z.string().startsWith('data:image/png;base64,'),
  markers:z.array(z.tuple([z.number().min(0).max(1),z.number().min(0).max(1)]))});
const colors={paid:'128654',skipped:'738378',missed:'c32938',open:'145943'};
type Location={address:string;label:string};
let running=false;

export function javaArgs(task:'Router'|'Extract'|'Roads',dir:string){
  const home=routerHome();
  const heap={Router:320,Extract:368,Roads:460}[task];
  const background=task==='Router'?[]:['-Xms48m','-XX:+UseSerialGC'];
  return ['-Djava.awt.headless=true','-XX:ActiveProcessorCount=2',...background,'-Xmx'+heap+'m',
    '-cp',home+path.delimiter+path.join(home,'graphhopper.jar'),task,dir];
}
export async function renderRoute(dir:string,points:Coordinates[],mode:'area'|'map'|'plan',inks:string[],draft?:Draft){
  const child=spawn('java',javaArgs('Router',dir),{windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:90000});
  child.on('error',()=>child.stdout.destroy());
  child.stdin.on('error',()=>child.kill());
  const output=createInterface({input:child.stdout,crlfDelay:Infinity});
  const messages=output[Symbol.asyncIterator]();
  async function receive(){
    const row=await messages.next();
    if(row.done)throw Error('Router stopped');
    return JSON.parse(row.value);
  }
  try{
    child.stdin.write(JSON.stringify({points,area:mode==='area',optimize:!!draft,colors:inks})+'\n');
    let plan;
    if(draft){
      const seconds=z.array(z.array(z.number())).parse((await receive()).seconds);
      const solution=optimizeOrder(draft,seconds);
      plan=solution.plan;
      child.stdin.write(JSON.stringify(solution.order)+'\n');
    }
    child.stdin.end();
    const response=await receive();
    if(typeof response.unreachable==='number'){
      const i=response.unreachable;
      const place=i===0?'Start':i>inks.length?'Ziel':'Stopp '+i;
      fail(place+' liegt zu weit vom befahrbaren Straßennetz entfernt. Bitte die Adresse prüfen.',422);
    }
    const result=rendered.parse(response);
    if(result.markers.length!==points.length)throw Error('Incomplete map');
    return {...result,plan};
  }catch(e){
    if(e instanceof AppError)throw e;
    return fail('Lokale Routenberechnung fehlgeschlagen. Kartenstand in den Einstellungen prüfen.',503);
  }finally{output.close();child.kill()}
}
async function draw(entries:Location[],mode:'area'|'map'|'plan',inks:string[],draft?:Draft){
  if(running)fail('Eine Route wird gerade berechnet. Bitte gleich erneut versuchen.',429);
  running=true;
  try{
    const active=await currentMap();
    if(!active||!await mapRequest())fail('Regionale Karten sind noch nicht installiert.',503);
    const dir=path.join(mapRoot(),active.folder);
    const points=resolveAddresses(dir,entries);
    return await renderRoute(dir,points,mode,inks,draft);
  }finally{running=false}
}
function locations(d:Draft){
  return [{address:d.start,label:'Start'},...d.stops.map((s,i)=>({address:s.address,label:'Stopp '+(i+1)})),
    ...(destination(d)?[{address:destination(d),label:'Ziel'}]:[])];
}
export async function localPlan(d:Draft):Promise<RoutePlan>{
  const {plan,image,meters}=await draw(locations(d),'plan',d.stops.map(()=>colors.open),d);
  return {...plan!,meters,image};
}
export async function roundMap(r:Round){
  return (await draw(locations(r),'map',r.stops.map(s=>colors[s.result]))).image;
}
export async function areaMap(stops:{id:number;address:string}[]):Promise<AreaMap>{
  const {markers,image}=await draw(stops.map((s,i)=>({address:s.address,label:'Adresse '+(i+1)})),'area',[]);
  return {image,points:markers.map(([x,y],i)=>({id:stops[i].id,x,y}))};
}
