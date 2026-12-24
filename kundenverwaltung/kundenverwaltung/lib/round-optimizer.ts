import {fail} from './domain';
import {destination,type Draft} from './round';

export function viennaInstant(date:string,time:string){
  const wall=Date.parse(date+'T'+time+':00Z');
  const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Vienna',dateStyle:'short',timeStyle:'short'});
  for(const hours of [1,2]){
    const instant=new Date(wall-hours*3600000);
    if(fmt.format(instant)===date+' '+time)return instant.toISOString();
  }
  return fail('Diese Uhrzeit existiert wegen der Zeitumstellung nicht.');
}

type Candidate={path:number[];visited:number;end:number;drive:number};
const cost=(a:Candidate,b:Candidate)=>a.end-b.end||a.drive-b.drive;

// Matrix indices: departure, customers, optional destination. Times are asymmetric
// (e.g. one-way streets). Keep alternative prefixes so a nearby stop doesn't block
// a later appointment. For larger sets, refine the best sequence with relocations.
export function optimizeOrder(d:Draft,seconds:number[][]){
  const count=d.stops.length,target=destination(d)?count+1:0;
  const n=count+1+Number(!!target);
  if(seconds.length!==n||seconds.some(row=>row.length!==n||row.some(v=>!Number.isInteger(v))))fail('Ungültige Fahrzeitmatrix.',503);
  const start=Date.parse(viennaInstant(d.date,d.time));
  const relative=(v:string)=>(Date.parse(viennaInstant(d.date,v))-start)/1000;
  const windows=d.stops.map(s=>({from:s.from?relative(s.from):0,until:s.until?relative(s.until):86400}));
  const asIso=(value:number)=>new Date(start+value*1000).toISOString();
  const first:Candidate={path:[0],visited:0,end:0,drive:0};
  function insert(c:Candidate,i:number):Candidate|undefined{
    const travel=seconds[c.path.at(-1)!][i];
    if(travel<0)return;
    const window=windows[i-1],arrival=Math.max(c.end+travel,window?.from??0);
    const end=arrival+(window?d.minutes*60:0);
    if(end>86400||window&&arrival>window.until)return;
    return {path:[...c.path,i],visited:c.visited+2**i,end,drive:c.drive+travel};
  }
  let candidates=[first];
  for(let depth=0;depth<count;depth++){
    const layer=new Map<number,Candidate>();
    for(const c of candidates)for(let i=1;i<=count;i++){
      if(c.path.includes(i))continue;
      const next=insert(c,i);
      if(!next)continue;
      const key=next.visited*64+i,old=layer.get(key);
      if(!old||cost(next,old)<0)layer.set(key,next);
    }
    const sorted=[...layer.values()].sort(cost);
    // Keep an extra branch prioritizing customers with a deadline.
    candidates=sorted.slice(0,128);
    if(sorted.length>128&&windows.some(w=>w.until<86400)){
      const urgent=windows.map((w,i)=>({i:i+1,...w})).sort((a,b)=>a.until-b.until);
      const extra=sorted.slice(128).map(c=>({c,score:urgent.findIndex(w=>!c.path.includes(w.i))}));
      candidates.push(...extra.sort((a,b)=>b.score-a.score).slice(0,32).map(item=>item.c));
    }
  }
  function finish(c:Candidate){return target?insert(c,target):c}
  let best=candidates.map(finish).filter((c):c is Candidate=>!!c).sort(cost)[0];
  if(!best)fail('Keine vollständige Autoroute gefunden. Adressen und Besuchsfenster prüfen.',422);
  function evaluate(order:number[],arrivals?:string[]){
    let c=first;
    for(const i of order){
      const step=insert(c,i);
      if(!step)return;
      c=step;
      arrivals?.push(asIso(c.end-d.minutes*60));
    }
    return finish(c);
  }
  for(let pass=0;pass<6&&count>5;pass++){
    const previous=best,order=best.path.slice(1,count+1);
    for(let i=0;i<count;i++)for(let j=0;j<count;j++){
      if(i===j)continue;
      const trial=[...order];
      trial.splice(j,0,trial.splice(i,1)[0]);
      const next=evaluate(trial);
      if(next&&cost(next,best)<0)best=next;
    }
    if(previous===best)break;
  }
  const arrivals:string[]=[],order=best.path.slice(1,count+1);
  evaluate(order,arrivals);
  return {order:best.path,plan:{ids:order.map(i=>d.stops[i-1].id),arrivals,finish:asIso(best.end),
    travel:Math.ceil(best.drive/60),duration:Math.ceil(best.end/60)}};
}
