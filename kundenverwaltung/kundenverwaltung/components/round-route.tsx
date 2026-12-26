'use client';
import {useState} from 'react';
import {ZoomIn,ZoomOut,ArrowUpRight,Check,Flag,MapPin,Navigation,Route,Timer,X} from 'lucide-react';
import {clock,destination,mapAddress,routeLegs,type Draft,type Round,type RoutePlan,type Stop} from '@/lib/round';
import s from './rounds.module.css';

export type RoundApi=(path:string,method?:string,body?:unknown,signal?:AbortSignal)=>Promise<unknown>;
export const minutes=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3,5));
export function eta(d:Draft,plan:RoutePlan){
  return minutes(d.time)+plan.duration;
}
export function hhmm(n:number){
  return String(Math.floor(n/60)%24).padStart(2,'0')+':'+String(n%60).padStart(2,'0')+(n>=1440?' (+1 Tag)':'');
}
export function RouteButton({target,label='Route'}:{target:string;label?:string}){
  return <a className={s.route} href={mapAddress(target)} target="_blank" rel="noopener noreferrer"
    title="Adresse in Google Maps öffnen"><Navigation size={19} fill="currentColor"/>{label}<ArrowUpRight size={18}/></a>;
}
export function Legs({draft}:{draft:Draft}){
  const stops=draft.stops.map(st=>st.address);
  if(!stops.length||stops.some(a=>!a)||!draft.start.trim()||draft.mode==='custom'&&!draft.end.trim())return null;
  const legs=routeLegs(draft.start,stops,destination(draft));
  return <div className={s.legs}>{legs.map(({url,last},i)=>
    <a key={i} href={url} target="_blank" rel="noopener noreferrer" title={'Bis '+last}>
      <Route size={16}/>{legs.length===1?'Ganze Runde in Google Maps':'Etappe '+(i+1)+' von '+legs.length}<ArrowUpRight size={14}/>
    </a>)}</div>;
}

export function TravelSummary({draft,plan}:{draft:Draft;plan?:RoutePlan}){
  const onSite=draft.minutes*draft.stops.length;
  const finish=plan?eta(draft,plan):0;
  const left=draft.deadline?minutes(draft.deadline)-finish:null;
  return <>
    <div className={s.summary}>
      <span><b>{draft.stops.length}</b>Stopps</span>
      <span><b>{onSite} Min.</b>vor Ort</span>
      {plan?<><span><b>{(plan.meters/1000).toLocaleString('de-AT',{maximumFractionDigits:1})} km</b>{plan.travel} Min. Fahrt</span>
        <span><b>{hhmm(finish)}</b>Fertig um</span></>:
        <span><b>{draft.time}</b>Abfahrt</span>}
    </div>
    {plan&&left!==null&&<p className={left<0?s.warn:s.tip}><Timer size={16}/>{Math.abs(left)} Min. {left<0?'über dem Zeitlimit':'Puffer bis '+draft.deadline+' Uhr'}</p>}
  </>;
}

export function StopNumber({stop,index}:{stop?:Stop;index:number}){
  return <span className={s.number} data-result={stop?.result}>
    {stop?.result==='paid'?<Check size={17}/>:stop?.result==='missed'?<X size={17}/>:index+1}
  </span>;
}

export function MapCredit(){
  return <small><a className={s.credit} target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/copyright">© OpenStreetMap-Mitwirkende</a></small>;
}
function LocalMap({image}:{image:string}){
  const [zoom,set]=useState(1);
  return <div className={s.map}>
    <div className={s.viewport} tabIndex={0} aria-label="Kartenausschnitt">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt="Straßenkarte mit den Stopps der Runde" src={image} style={{width:zoom*100+'%'}}/>
    </div>
    <div className={s.between}>
      <MapCredit/>
      <div className={s.tools}>
        <button type="button" className={s.light} aria-label="Karte verkleinern" disabled={zoom===1} onClick={()=>set(zoom-1)}><ZoomOut size={18}/></button>
        <button type="button" className={s.light} aria-label="Karte vergrößern" disabled={zoom===4} onClick={()=>set(zoom+1)}><ZoomIn size={18}/></button>
      </div>
    </div>
    <small>Autostrecke nach Kartenstand · keine GPS-Aufzeichnung</small>
  </div>;
}
export function Journey({draft,round,image}:{draft:Draft;round?:Round;image?:string;plan?:RoutePlan}){
  const first=draft.stops.at(0),last=draft.stops.at(-1);
  const goal=draft.mode==='auto'?last?.address||'Letzter Stopp':destination(draft)||'Zieladresse eingeben';
  if(image)return <div className={s.stack}>
    <LocalMap image={image}/>
    <div className={s.between}>
      <span className={s.origin}><MapPin size={16}/>Start · {draft.start}</span>
      <span className={s.origin}><Flag size={16}/>Endziel · {goal}</span>
    </div>
  </div>;
  return <div className={s.journey}>
    <div className={s.eyebrow}><Route size={16}/>Reihenfolge</div>
    <div className={s.origin}><MapPin size={16}/>{draft.start||'Startadresse eingeben'}</div>
    <div className={s.track}>
      {draft.stops.map((st,i)=><span key={st.id} title={st.address}><StopNumber index={i} stop={round?.stops[i]}/></span>)}
      {!first&&<span>Noch keine Stopps</span>}
    </div>
    <div className={s.origin}><Flag size={16}/>Endziel · {goal}</div>
  </div>;
}
export function planTime(plan:RoutePlan|undefined,id:number){
  const value=plan?.arrivals[plan.ids.indexOf(id)];
  return value?clock(value):'';
}
