'use client';
import {useState} from 'react';
import {ArrowDown,ArrowLeft,ArrowUp,ArrowRight,Check,ChevronDown,Clock,Flag,MapPin,Plus,RotateCcw,Route,Search,Sparkles,X} from 'lucide-react';
import {today} from '@/lib/domain';
import {addressIssue,clock,destination,remaining,routeDraft,stopFor,stopLimit,type Board,type Draft,type Round,type RoutePlan,type RoundCustomer,type StopInput} from '@/lib/round';
import {Journey,Legs,planTime,StopNumber,TravelSummary,eta,hhmm,type RoundApi} from './round-route';
import RoundArea from './round-area';
import s from './rounds.module.css';

export type Editor={draft:Draft;round?:Round;note?:string};
const endModes=[
  ['return','Zurück zum Start',RotateCcw],
  ['custom','Anderes Ziel',Flag],
  ['auto','Letzter Stopp',MapPin],
] as const;
export function newDraft(stops:StopInput[]=[]):Draft{
  const now=new Date();
  return {name:'Meine Runde',date:today(now),start:'',time:clock(now.toISOString()),deadline:'',minutes:5,mode:'return',end:'',stops};
}
export function editRound(r:Round):Editor{
  const draft=remaining(r);
  if(r.phase==='active'){
    draft.date=today();draft.time=clock(new Date().toISOString());
    if(draft.deadline<=draft.time)draft.deadline='';
  }
  return {draft,round:r};
}
type Props={
  data:Editor;board:Board;api:RoundApi;busy:boolean;close:()=>void;
  save:(draft:Draft,start:boolean,plan?:RoutePlan)=>void;
};
type Suggestion={extra:number;customer:RoundCustomer;plan:RoutePlan;draft:Draft};
function normalized(str:string){return str.toLowerCase().replace(/[\s.:+-]/g,'')}
function ordered(d:Draft,p:RoutePlan):Draft{
  return {...d,stops:p.ids.map(id=>d.stops.find(st=>st.id===id)!)};
}

export default function RoundEditor({data,board,api,busy,close,save}:Props){
  const [d,setDraft]=useState(data.draft);
  const [search,query]=useState(''),[postal,setPostal]=useState('');
  const [onlyUnpaid,filter]=useState(false),[near,nearby]=useState(false);
  const [plan,preview]=useState<RoutePlan>(),[suggestion,suggest]=useState<Suggestion>();
  const [planning,working]=useState(false),[problem,report]=useState('');
  const [picker,show]=useState(!data.draft.stops.length);
  const [limit,more]=useState(35);
  const [expanded,expand]=useState<number>();
  const active=data.round?.phase==='active';
  const route=routeDraft(d,data.round);
  const goal=d.mode==='auto'?d.stops.at(-1)?.address||'':destination(route);
  const fixed=data.round?.stops.filter(st=>st.result!=='open')??[];
  const byId=new Map(board.customers.map(c=>[c.id,c]));
  const chosen=new Set([...fixed,...d.stops].map(st=>st.id));
  const area=new Set(d.stops.map(st=>byId.get(st.id)?.postal_code).filter(Boolean));
  const options=board.customers.filter(c=>c.payment_status!=='Bezahlt'&&!chosen.has(c.id)
    &&(!onlyUnpaid||c.payment_status==='Unbezahlt')&&(!near||area.has(c.postal_code))
    &&c.postal_code.startsWith(postal.trim())&&normalized([c.name,c.customer_number,c.mac_address,c.phone,c.address,c.postal_code].join(' ')).includes(normalized(search)));
  const issue=d.stops.find(st=>addressIssue(st.address)||!byId.get(st.id)||byId.get(st.id)?.period_id!==st.period||byId.get(st.id)?.payment_status==='Bezahlt');
  const disabled=planning||busy,full=chosen.size>=stopLimit;
  function change(patch:Partial<Draft>){
    setDraft({...d,...patch});preview(undefined);suggest(undefined);report('');
  }
  function update(i:number,values:Partial<StopInput>){
    change({stops:d.stops.map((st,j)=>j===i?{...st,...values}:st)});
  }
  function move(i:number,dir:number){
    const stops=[...d.stops];
    stops.splice(i+dir,0,...stops.splice(i,1));change({stops});
  }
  function add(c:RoundCustomer){
    change({stops:[...d.stops,stopFor(c)]});
    if(addressIssue(stopFor(c).address)){expand(c.id);show(false)}
  }
  function ready(){
    const message=!d.name.trim()?'Gib der Runde einen Namen.':!d.start.trim()?'Bitte die Startadresse eingeben.':
      !d.date||!d.time?'Bitte Datum und Uhrzeit auswählen.':d.mode==='custom'&&!d.end.trim()?'Bitte das Ziel eingeben.':
      !d.stops.length?'Bitte mindestens einen Kunden hinzufügen.':issue?'Prüfe den markierten Stopp.':
      !Number.isInteger(d.minutes)||d.minutes<1||d.minutes>180?'Pro Besuch sind 1 bis 180 Minuten möglich.':'';
    report(message);
    if(message){show(!d.stops.length);if(issue)expand(issue.id);window.scrollTo(0,0)}
    return !message;
  }
  async function optimize(c?:RoundCustomer){
    if(!ready()||disabled)return;
    working(true);suggest(undefined);
    try{
      const request=async(draft:Draft)=>await api('rounds/plan','POST',routeDraft(draft,data.round)) as RoutePlan;
      const base=plan||await request(d);
      const current=ordered(d,base);
      preview(base);setDraft(current);
      if(!c){show(false);return}
      const alt={...current,stops:[...current.stops,stopFor(c)]};
      const next=await request(alt);
      suggest({extra:next.duration-base.duration,customer:c,plan:next,draft:ordered(alt,next)});
    }catch(error){report((error as Error).message);window.scrollTo(0,0)}
    finally{working(false)}
  }
  function submit(start:boolean){if(ready()&&!disabled)save(d,start,plan)}
  function actionBar(){return <div className={s.actions}>
    <button className={s.light} disabled={disabled} onClick={()=>submit(false)}>{active?'Reststrecke speichern':'Speichern'}</button>
    {!data.round&&<button className={s.primary} disabled={disabled} onClick={()=>submit(true)}>Runde starten <ArrowRight size={17}/></button>}
  </div>}
  return <>
    <div className={s.heading}>
      <div><button className={s.back} disabled={disabled} onClick={close}><ArrowLeft size={15}/> Runden</button>
        <h1>{active?'Reststrecke planen':data.round?'Runde bearbeiten':'Neue Runde'}</h1></div>
      <div className={s.topActions}>{actionBar()}</div>
    </div>
    {!!data.note&&<p className={s.warn}>{data.note}</p>}
    <fieldset className={s.fields} disabled={disabled}>
      <label>Name der Runde<input maxLength={100} value={d.name} onChange={e=>change({name:e.target.value})}/></label>
      <div className={s.schedule}>
        <label>Datum<input type="date" value={d.date} onChange={e=>change({date:e.target.value})}/></label>
        <label>Abfahrt<input type="time" value={d.time} onChange={e=>change({time:e.target.value})}/></label>
        <label>Min. je Besuch<input type="number" min={1} max={180} value={d.minutes||''} onChange={e=>change({minutes:Number(e.target.value)})}/></label>
        <label>Fertig bis · optional<input type="time" value={d.deadline} onChange={e=>change({deadline:e.target.value})}/></label>
      </div>
      <div className={s.endpoints}>
        <label>{active?'Weiter ab':'Startadresse'}<input value={d.start} maxLength={520} placeholder="Straße, Hausnummer, Ort" onChange={e=>change({start:e.target.value})}/></label>
        <fieldset className={s.endModes}>
          <legend>Endziel</legend>
          <div>{endModes.map(([mode,label,Icon])=><label key={mode}>
            <input type="radio" name="round-end" value={mode} checked={d.mode===mode} onChange={()=>change({mode,end:''})}/>
            <span><Icon size={16}/>{label}</span>
          </label>)}</div>
        </fieldset>
        <label>Zieladresse<input value={goal} readOnly={d.mode!=='custom'} required={d.mode==='custom'} maxLength={520}
          placeholder={d.mode==='custom'?'Straße, Hausnummer, Ort':d.mode==='return'?'Wie Startadresse':'Letzter Kunde'}
          onChange={e=>change({end:e.target.value})}/></label>
      </div>
    </fieldset>
    {problem&&<div className={s.warn} role="alert">{problem}</div>}
    <div className={s.editor}>
      <section className={s.panel}>
        <div className={s.between}><h2>{d.stops.length} {d.stops.length===1?'Stopp':'Stopps'}</h2>
          <button className={s.light} disabled={disabled} onClick={()=>show(!picker)}>{picker?<><Route size={16}/> Übersicht</>:<><Plus size={16}/> Kunden hinzufügen</>}</button>
        </div>
        {!d.stops.length&&<p className={s.muted}>Füge Kunden hinzu. Die Adressen werden aus den Kundenkonten übernommen.</p>}
        {d.stops.map((st,i)=>{
          const c=byId.get(st.id);
          const invalid=!c||c.period_id!==st.period||c.payment_status==='Bezahlt';
          return <div key={st.id} className={s.stop} data-invalid={invalid||!!addressIssue(st.address)}>
            <StopNumber index={i}/>
            <div className={s.flex}>
              <div className={s.between}><strong>{c?.name||'Kunde nicht verfügbar'}</strong><b>{planTime(plan,st.id)}</b></div>
              <small>{c?.customer_number}{st.from||st.until?' · '+(st.from||d.time)+' – '+(st.until||'offen'):''}</small>
              {invalid?<p className={s.error}>Nicht mehr offen oder Zeitraum geändert. Bitte entfernen.</p>:
                <details open={expanded===st.id}>
                  <summary onClick={e=>{e.preventDefault();expand(expanded===st.id?undefined:st.id)}}><MapPin size={14}/>{st.address||'Adresse ergänzen'}<ChevronDown size={14}/></summary>
                  <label>Adresse für diese Runde<input disabled={disabled} value={st.address} placeholder="Straße 1, PLZ Ort" onChange={e=>update(i,{address:e.target.value})}/></label>
                  <div className={s.times}>
                    <label>Besuch ab<input disabled={disabled} type="time" value={st.from} onChange={e=>update(i,{from:e.target.value})}/></label>
                    <label>Spätestens<input disabled={disabled} type="time" value={st.until} onChange={e=>update(i,{until:e.target.value})}/></label>
                  </div>
                </details>}
              {addressIssue(st.address)&&<div className={s.error}>{addressIssue(st.address)}</div>}
            </div>
            <div className={s.tools}>
              <button disabled={disabled||i===0} aria-label="Nach oben" onClick={()=>move(i,-1)}><ArrowUp size={15}/></button>
              <button disabled={disabled||i===d.stops.length-1} aria-label="Nach unten" onClick={()=>move(i,1)}><ArrowDown size={15}/></button>
              <button disabled={disabled} aria-label={(c?.name||'Stopp')+' entfernen'} onClick={()=>change({stops:d.stops.filter(x=>x!==st)})}><X size={16}/></button>
            </div>
          </div>;
        })}
        {d.stops.length>0&&<div className={s.planActions}>
          {board.mapWarning&&<p className={s.warn}>{board.mapWarning}</p>}
          {board.optimizer?<><button className={s.primary} disabled={disabled} onClick={()=>optimize()}><Sparkles size={16}/>{planning?'Plane …':'Route optimieren'}</button>
            <small>Fahrzeiten ohne Live-Verkehr · Karte vom {board.mapDate}.</small></>:
            <p className={s.muted}>Manuelle Reihenfolge · Mit den Pfeilen sortieren. Ein Admin kann die lokale Routenplanung unter Einstellungen → Regionale Karten aktivieren.</p>}
        </div>}
      </section>
      {picker?<section className={s.panel+' '+s.picker}>
        <div className={s.between}><h2>Kunden hinzufügen</h2><button className={s.text} onClick={()=>show(false)}>Fertig <Check size={16}/></button></div>
        <div className={s.filters}>
          <label><Search size={16}/><input aria-label="Kunden für Runde suchen" placeholder="Name, Nummer, MAC oder Adresse" value={search} onChange={e=>query(e.target.value)}/></label>
          <input aria-label="PLZ" value={postal} placeholder="PLZ" onChange={e=>setPostal(e.target.value)}/>
          <button aria-pressed={onlyUnpaid} onClick={()=>filter(!onlyUnpaid)}>Unbezahlt</button>
          <button aria-pressed={near} disabled={!area.size&&!near} onClick={()=>nearby(!near)}>Gleiche PLZ</button>
        </div>
        {board.maps&&!full&&<RoundArea key={options.map(c=>c.id).join('-')} api={api} options={options} space={stopLimit-chosen.size}
          onAdd={customers=>{change({stops:[...d.stops,...customers.map(stopFor)]});show(false)}}/>}
        {plan&&<small>„Umweg prüfen“ berechnet lokal eine zweite Route mit dem zusätzlichen Kunden.</small>}
        {suggestion&&<div className={s.proposal}>
          <h3>{suggestion.customer.name} · {suggestion.extra>=0?'+':''}{suggestion.extra} Min.</h3>
          <p>Neuer Stopp {suggestion.plan.ids.indexOf(suggestion.customer.id)+1} · fertig um {hhmm(eta(d,suggestion.plan))}</p>
          <TravelSummary draft={suggestion.draft} plan={suggestion.plan}/>
          <button className={s.primary} disabled={disabled} onClick={()=>{
            setDraft(suggestion.draft);preview(suggestion.plan);suggest(undefined);show(false);
          }}>Vorschlag übernehmen</button>
        </div>}
        {full?<p className={s.warn}>Maximal {stopLimit} Stopps pro Runde.</p>:<div className={s.choices}>
          {!options.length&&<p>Keine weiteren offenen Kunden für diese Auswahl.</p>}
          {options.slice(0,limit).map(c=><div key={c.id} className={s.candidate}>
            <button disabled={disabled} onClick={()=>add(c)} aria-label={c.name+' hinzufügen'}>
              <Plus size={18}/><span><strong>{c.name}</strong> <small>{c.customer_number} · {c.payment_status}</small>
              <span>{stopFor(c).address||'Adresse ergänzen'}</span></span>
            </button>
            {plan&&!addressIssue(stopFor(c).address)&&<button disabled={disabled} className={s.text} onClick={()=>optimize(c)}><Clock size={14}/> Umweg prüfen</button>}
          </div>)}
          {options.length>limit&&<button className={s.light} onClick={()=>more(limit+35)}>Weitere laden</button>}
        </div>}
      </section>:<div className={s.stack}>
        <Journey draft={route} image={plan?.image} plan={plan}/>
        <section className={s.panel}>
          <h2>{plan?'Optimierte Runde':'Deine Runde'}</h2>
          <TravelSummary draft={d} plan={plan}/>
          {plan&&!plan.image&&<small>Die Vorschaukarte ist nicht verfügbar.</small>}
          {!issue&&<Legs draft={route}/>}
          {plan&&<button className={s.lime} onClick={()=>show(true)}><Sparkles size={16}/> Passt noch jemand rein?</button>}
        </section>
      </div>}
    </div>
    <div className={s.editorEnd}>{actionBar()}</div>
  </>;
}
