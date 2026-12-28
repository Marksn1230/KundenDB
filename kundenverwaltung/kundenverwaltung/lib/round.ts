import type {Customer} from './domain';

export type RoundCustomer=Pick<Customer,'id'|'name'|'customer_number'|'mac_address'|'mac_mode'|'phone'|'period_id'|
  'version'|'payment_status'|'service_end'|'address'|'postal_code'>;
export type StopInput={id:number;period:number;address:string;from:string;until:string};
export type Settings={
  name:string;date:string;time:string;start:string;mode:'auto'|'return'|'custom';end:string;minutes:number;deadline:string;
};
export type Draft=Settings & {stops:StopInput[]};
export type Stop=StopInput & {
  name:string;number:string;result:'open'|'paid'|'missed'|'skipped';at:string;misses:string[];
  comments?:{id?:string;at:string;text:string;author?:string}[];
};
export type Round=Settings & {
  id:string;revision:number;position?:string;phase:'planned'|'active'|'done';stops:Stop[];
  started:string;ended:string;
};
export type Board={rounds:Round[];customers:RoundCustomer[];maps:boolean;optimizer:boolean;mapDate?:string;mapWarning?:string};
export type RoutePlan={
  ids:number[];arrivals:string[];finish:string;duration:number;travel:number;meters:number;image?:string;
};
export const stopLimit=40;
export const areaLimit=25;
export type AreaMap={image:string;points:{id:number;x:number;y:number}[]};
export const resultText={open:'Offen',paid:'Bezahlt',missed:'Nicht angetroffen',skipped:'Übersprungen'};
export const clock=(iso:string)=>new Date(iso).toLocaleTimeString('de-AT',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Vienna'});
export function destination(r:Settings){return r.mode==='return'?r.start:r.mode==='custom'?r.end:''}
export function stopFor(c:RoundCustomer):StopInput{
  const postal=c.postal_code.trim(),street=c.address.trim();
  return {id:c.id,period:c.period_id,from:'',until:'',
    address:street&&postal&&!street.includes(postal)&&!isLocation(street)?(
      /,\s*[^,\d]+$/.test(street)?street.replace(/,\s*([^,\d]+)$/,', '+postal+' $1'):street+', '+postal
    ):street};
}
const isLocation=(address:string)=>/^4[6-9]\.\d{3,8}\s*,\s*1[4-7]\.\d{3,8}$/.test(address);
export function addressIssue(value:string){
  const address=value.trim();
  if(!address)return 'Adresse fehlt';
  if(isLocation(address))return '';
  if(!/\p{L}/u.test(address)||!/\d/.test(address.replace(/\b\d{4,5}\b/g,'')))return 'Straße und Hausnummer prüfen';
  return '';
}
// A single stop opens a place that can be shared from Maps. Only whole tours need directions.
export function mapAddress(target:string){
  const url=new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api','1');
  url.searchParams.set('query',target.trim());
  return url.href;
}
function directions(target:string,origin:string,via:string[]){
  const url=new URL('https://www.google.com/maps/dir/');
  const q=url.searchParams;
  q.set('api','1');q.set('travelmode','driving');q.set('destination',target);
  if(origin)q.set('origin',origin);
  if(via.length)q.set('waypoints',via.join('|'));
  return url.href;
}
// Split long tours at the common mobile browser limit. Each next leg begins at the previous destination.
export function routeLegs(start:string,addresses:string[],end:string){
  const points=[...addresses,...(end?[end]:[])];
  const legs:{url:string;last:string}[]=[];
  let origin=start;
  while(points.length){
    let n=Math.min(4,points.length);
    const link=()=>directions(points[n-1],origin,points.slice(0,n-1));
    while(n>1&&link().length>2048)n--;
    const last=points[n-1];
    legs.push({url:link(),last});
    origin=last;points.splice(0,n);
  }
  return legs;
}
export function stopInput(s:StopInput):StopInput{
  return {id:s.id,period:s.period,address:s.address,from:s.from,until:s.until};
}
export function draftOf(r:Draft):Draft{
  const {name,date,time,start,mode,end,minutes,deadline,stops}=r;
  return {name,date,time,start,mode,end,minutes,deadline,stops:stops.map(stopInput)};
}
export function lastLocation(r:Round){
  return r.position||[...r.stops].reverse().find(s=>s.result==='paid'||s.result==='missed')?.address||r.start;
}
export function remaining(r:Round):Draft{
  const draft=draftOf(r);
  draft.stops=r.stops.filter(s=>s.result==='open').map(stopInput);
  if(r.phase==='active')draft.start=lastLocation(r);
  return draft;
}
// Replanning starts at the last visit, but a return trip still ends at the original start.
export function routeDraft(draft:Draft,round?:Round):Draft{
  return round?.phase==='active'&&draft.mode==='return'
    ?{...draft,mode:'custom',end:round.start}:draft;
}
