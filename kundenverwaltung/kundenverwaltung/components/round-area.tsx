'use client';
import {useState,type MouseEvent} from 'react';
import {MapPinned,Plus,RotateCcw} from 'lucide-react';
import {addressIssue,areaLimit,stopFor,type AreaMap,type RoundCustomer} from '@/lib/round';
import {MapCredit,type RoundApi} from './round-route';
import s from './rounds.module.css';

type Corner={x:number;y:number};
type Props={options:RoundCustomer[];api:RoundApi;space:number;onAdd:(c:RoundCustomer[])=>void};
export default function RoundArea({options,api,space,onAdd}:Props){
  const [map,setMap]=useState<AreaMap>(),[corners,setCorners]=useState<Corner[]>([]);
  const [error,fail]=useState(''),[busy,lock]=useState(false);
  const candidates=options.filter(c=>!addressIssue(stopFor(c).address));
  const [a,b]=corners;
  const box=a&&b?{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)}:null;
  const selected=new Set(box&&map?map.points.filter(p=>p.x>=box.x&&p.x<=box.x+box.w&&p.y>=box.y&&p.y<=box.y+box.h).map(p=>p.id):[]);
  const customers=candidates.filter(c=>selected.has(c.id));
  async function load(){
    lock(true);fail('');
    try{setMap(await api('rounds/area','POST',{ids:candidates.map(c=>c.id)}) as AreaMap)}
    catch(e){fail((e as Error).message)}finally{lock(false)}
  }
  function mark(e:MouseEvent<HTMLButtonElement>){
    const bounds=e.currentTarget.getBoundingClientRect();
    const point={x:(e.clientX-bounds.left)/bounds.width,y:(e.clientY-bounds.top)/bounds.height};
    setCorners(corners.length===1?[a,point]:[point]);
  }
  if(!candidates.length)return null;
  return <details className={s.fold}>
    <summary>Gebiet auf der Karte markieren</summary>
    {error&&<p role="alert" className={s.warn}>{error}</p>}
    {!map?<div className={s.stack}>
      {candidates.length>areaLimit?<small>Suche oder PLZ auf höchstens {areaLimit} vollständige Adressen eingrenzen.</small>:<>
        <small>{candidates.length} Adressen lokal auf der Karte anzeigen.</small>
        <button className={s.light} disabled={busy} onClick={load}><MapPinned size={16}/>{busy?'Wird geladen …':'Gebiet auf Karte laden'}</button>
      </>}
    </div>:<div className={s.stack}>
      <small>{!a?'Tippe auf die erste Ecke des Gebiets.':!b?'Tippe auf die gegenüberliegende Ecke.':'Prüfe die ausgewählten Kunden.'}</small>
      <button className={s.region} onClick={mark} aria-label="Zwei Ecken auf der Karte markieren">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={map.image} alt="Kunden im gewählten Kartenausschnitt"/>
        {box&&<i style={{left:box.x*100+'%',top:box.y*100+'%',width:box.w*100+'%',height:box.h*100+'%'}}/>}
        {corners.map((p,i)=><b key={i} style={{left:p.x*100+'%',top:p.y*100+'%'}}/>)}
      </button>
      <MapCredit/>
      {!!customers.length&&<p>{customers.map(c=>c.name).join(' · ')}</p>}
      <div className={s.between}>
        <button className={s.text} onClick={()=>setCorners([])}><RotateCcw size={14}/>Neu markieren</button>
        <button className={s.primary} disabled={!customers.length||customers.length>space} onClick={()=>onAdd(customers)}><Plus size={16}/>{customers.length} übernehmen</button>
      </div>
      {customers.length>space&&<small>Es ist noch Platz für {space} Stopps.</small>}
    </div>}
  </details>;
}
