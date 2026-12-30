'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,CalendarDays,Check,Copy,Flag,Map as MapIcon,MapPin,MessageSquarePlus,Pencil,Phone,Plus,RefreshCw,RotateCcw,Route,Search,SkipForward,Trash2,X} from 'lucide-react';
import {today} from '@/lib/domain';
import {clock,destination,resultText,stopFor,stopLimit,type Board,type Draft,type Round,type RoutePlan,type Stop} from '@/lib/round';
import {CopyMac,CopyNumber,CopyPhone} from './copy-value';
import RoundEditor,{editRound,newDraft,type Editor} from './round-editor';
import {Journey,Legs,planTime,RouteButton,StopNumber,TravelSummary,type RoundApi} from './round-route';
import {fmt,Modal} from './ui';
import s from './rounds.module.css';

type Props={api:RoundApi;initialIds?:number[];consume?:()=>void;onCustomerChange:()=>void};
type Tab=Round['phase'];
const recordedDate=(r:Round)=>r.started?today(new Date(r.started)):r.date;
const tabs={planned:'Geplant',active:'Unterwegs',done:'Verlauf'};
function counts(r:Round){
  const n=(state:Stop['result'])=>r.stops.filter(st=>st.result===state).length;
  return {paid:n('paid'),missed:n('missed'),skipped:n('skipped'),open:n('open')};
}
function fromIds(board:Board,ids:number[]):Editor{
  const byId=new Map(board.customers.map(c=>[c.id,c]));
  const stops=ids.flatMap(id=>{
    const c=byId.get(id);
    return c&&c.payment_status!=='Bezahlt'?[stopFor(c)]:[];
  }).slice(0,stopLimit);
  return {draft:newDraft(stops),note:ids.length>stops.length?
    stops.length+' von '+ids.length+' übernommen. Nur offene Kunden, bis zu '+stopLimit+' pro Runde.':''};
}
function Results({round:r}:{round:Round}){
  const n=counts(r);
  return <div className={s.results}>
    <strong>{r.stops.length} {r.stops.length===1?'Stopp':'Stopps'}</strong>
    {!!n.open&&<span>{n.open} offen</span>}
    {!!n.paid&&<span data-result="paid">{n.paid} bezahlt</span>}
    {!!n.missed&&<span data-result="missed">{n.missed} nicht angetroffen</span>}
    {!!n.skipped&&<span>{n.skipped} übersprungen</span>}
  </div>;
}

function CommentField({name,value='',disabled,visit=false,onChange,onSave}:{
  name:string;value?:string;disabled:boolean;visit?:boolean;onChange:(text:string)=>void;onSave:()=>void;
}){
  return <div className={s.commentField}>
    <textarea rows={value?2:1} aria-label={'Kommentar zu '+name} placeholder="Kommentar zum Stopp …"
      disabled={disabled} maxLength={10000} value={value} onChange={e=>onChange(e.target.value)}/>
    {value.trim()&&<div className={s.between}>
      <small>{visit?'Beim Abschließen des Stopps wird der Kommentar mit Datum beim Kunden gespeichert.':'Mit Datum im Kundenkonto und an diesem Stopp.'}</small>
      <button type="button" className={s.light} disabled={disabled} onClick={onSave}>Kommentar speichern</button>
    </div>}
  </div>;
}

export default function Rounds({api,initialIds,consume,onCustomerChange}:Props){
  const [board,setBoard]=useState<Board>();
  const [tab,setTab]=useState<Tab>('planned'),[id,select]=useState(''),[q,search]=useState('');
  const [editor,edit]=useState<Editor>(),[confirm,ask]=useState<'delete'|'finish'>();
  const [busy,lock]=useState(false),[error,fail]=useState(''),[notice,tell]=useState('');
  const [comments,setComments]=useState<Record<string,string>>({});
  const [map,setMap]=useState<{id:string;revision:number;image:string}>();
  const [plan,preview]=useState<{id:string;plan:RoutePlan}>();
  const first=useRef<{ids?:number[];consume?:()=>void}|null>({ids:initialIds,consume}),generation=useRef(0);
  const load=useCallback(()=>{
    const signal=++generation.current;
    return api('rounds').then(value=>{
      const data=value as Board;
      if(signal!==generation.current)return;
      setBoard(data);
      if(first.current?.ids?.length){
        edit(fromIds(data,first.current.ids));first.current.consume?.();
      }else if(first.current){
        const running=data.rounds.find(r=>r.phase==='active');
        if(running){select(running.id);setTab('active')}
      }
      first.current=null;
    }).catch(e=>{if(signal===generation.current)fail((e as Error).message)});
  },[api]);
  useEffect(()=>{
    void load();
    const generationRef=generation;
    return ()=>{generationRef.current++};
  },[load]);
  useEffect(()=>{
    const sync=()=>{if(!document.hidden&&!busy&&!editor&&!confirm)void load()};
    document.addEventListener('visibilitychange',sync);
    return ()=>document.removeEventListener('visibilitychange',sync);
  },[load,editor,busy,confirm]);
  useEffect(()=>{
    if(notice){const t=setTimeout(()=>tell(''),4000);return()=>clearTimeout(t)}
  },[notice]);
  if(!board)return <div className={s.root}>{error?<p role="alert">{error} <button className={s.light} onClick={()=>{fail('');void load()}}>Erneut versuchen</button></p>:'Runden werden geladen …'}</div>;
  const data=board;
  const byId=new Map(data.customers.map(c=>[c.id,c]));
  const results=data.rounds.filter(r=>r.phase===tab&&[r.name,r.start,destination(r),r.date,fmt(r.date),fmt(recordedDate(r)),...r.stops.flatMap(st=>[st.name,st.number,st.address])]
    .join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  const r=results.find(item=>item.id===id)??results[0];
  const next=r?.stops.find(st=>st.result==='open');
  const current=next&&byId.get(next.id);
  const canPay=!!current&&current.period_id===next?.period&&current.payment_status!=='Bezahlt';
  const active=tab==='active',done=tab==='done';
  const estimates=plan?.id===r?.id?plan?.plan:undefined;
  const visited=(r?.stops.length||0)-(r?counts(r).open:0);
  const target=r&&destination(r);
  const retryIds=r?.stops.filter(st=>['missed','skipped'].includes(st.result)&&
    byId.get(st.id)?.period_id===st.period&&byId.get(st.id)?.payment_status!=='Bezahlt').map(st=>st.id)??[];

  function choose(t:Tab,selected=''){
    setTab(t);select(selected);search('');ask(undefined);fail('');window.scrollTo(0,0);
  }
  function open(e?:Editor){
    fail('');tell('');edit(e);window.scrollTo(0,0);
  }
  function copy(missed:boolean){
    const fresh=fromIds(data,missed?retryIds:r.stops.map(st=>st.id));
    const draft={...fresh.draft,name:(r.name+(missed?' · Nachrunde':' · Kopie')).slice(0,100),start:r.start,
      mode:r.mode,end:r.end,minutes:r.minutes};
    open({...fresh,draft});
  }
  async function perform(task:()=>Promise<void>){
    if(busy)return;
    lock(true);fail('');tell('');ask(undefined);
    try{await task()}catch(e){fail((e as Error).message);window.scrollTo(0,0)}
    finally{lock(false)}
  }
  function save(draft:Draft,start:boolean,estimate?:RoutePlan){
    const previous=editor?.round;
    void perform(async()=>{
      const saved=await (previous?api('rounds/'+previous.id,'PATCH',{action:'edit',draft,revision:previous.revision}):
        api('rounds','POST',{plan:draft,start})) as {id:string};
      setMap(undefined);
      preview(estimate?{id:saved.id,plan:estimate}:undefined);
      open();choose(previous?.phase??(start?'active':'planned'),saved.id);await load();
      tell(start?'Runde gestartet.':'Runde gespeichert.');
    });
  }
  const commentKey=(id:number)=>r.id+':'+id;
  function change(action:'start'|'visit'|'finish'|'delete'|'retry'|'comment',extra:Record<string,unknown>={}){
    void perform(async()=>{
      const remove=action==='delete';
      await api('rounds/'+r.id,remove?'DELETE':'PATCH',{revision:r.revision,...(remove?{confirm:true}:{action,...extra})});
      if(action==='retry'||action==='finish'||remove)preview(undefined);
      if(action!=='start')setMap(undefined);
      if(action==='visit'||action==='comment'){
        const key=commentKey(Number(extra.id));
        setComments(previous=>{const updated={...previous};delete updated[key];return updated});
      }
      if(extra.result==='paid'||extra.comment)onCustomerChange();
      if(action!=='comment')choose(action==='start'?'active':action==='finish'?'done':tab,remove?'':r.id);
      await load();
      tell(action==='comment'?'Kommentar am Stopp und beim Kunden gespeichert.':remove?'Runde gelöscht.':action==='finish'?'Runde abgeschlossen.':action==='retry'?'Stopp am Ende der Runde eingeplant.':
        action==='visit'?next?.name+' · '+resultText[extra.result as Stop['result']]:'Runde gestartet.');
      // The next customer's payment control occupies the same spot. Ignore the second tap of a double tap.
      if(action==='visit')await new Promise(resolve=>setTimeout(resolve,500));
    });
  }
  function visit(result:'paid'|'missed'|'skipped'){
    if(next)change('visit',{id:next.id,result,version:current?.version,comment:comments[commentKey(next.id)]?.trim()||undefined});
  }
  function saveComment(st:Stop,version:number){
    change('comment',{id:st.id,version,comment:comments[commentKey(st.id)].trim()});
  }
  function finish(){
    const unsaved=r.stops.find(st=>comments[commentKey(st.id)]?.trim());
    if(unsaved){tell('Bitte zuerst den Kommentar zu '+unsaved.name+' speichern oder leeren.');return}
    if(next)ask('finish');else change('finish');
  }
  function requestMap(){
    void perform(async()=>{
      const {image}=await api('rounds/'+r.id+'/map','POST',{revision:r.revision}) as {image:string};
      setMap({id:r.id,revision:r.revision,image});
    });
  }
  const alert=error&&<p role="alert" className={s.warn}>{error} <button className={s.text} onClick={()=>{fail('');edit(undefined);void load()}}>Neu laden</button></p>;
  if(editor)return <div className={s.root}>{alert}
    <RoundEditor board={data} data={editor} busy={busy} api={api} save={save} close={()=>open()}/>
  </div>;
  const editing=()=>open(editRound(r));
  const mapImage=map&&map.id===r?.id&&map.revision===r.revision?map.image:!visited?estimates?.image:undefined;
  const overview=r&&<div className={s.stack}>
    <Journey draft={r} round={r} image={mapImage} plan={estimates}/>
    <div className={s.between}>
      <Legs draft={r}/>
      {data.maps&&!mapImage&&<button className={s.light} disabled={busy} onClick={requestMap}><MapIcon size={16}/>Karte laden</button>}
    </div>
  </div>;

  return <div className={s.root}>
    <div className={s.heading}><h1>Runden</h1>
      <button className={s.primary} disabled={busy} onClick={()=>open({draft:newDraft()})}><Plus size={18}/> Neue Runde</button>
    </div>
    <div className={s.tabs}>{(Object.keys(tabs) as Tab[]).map(t=>
      <button key={t} aria-pressed={tab===t} disabled={busy} onClick={()=>choose(t)}>{tabs[t]} <span>{data.rounds.filter(r=>r.phase===t).length}</span></button>)}</div>
    {alert}
    {notice&&<div role="status" className={s.notice}>{notice}</div>}
    <div className={s.layout}>
      <aside className={s.stack} data-single={!q&&results.length===1}>
        <label className={s.search}><Search size={17}/><input aria-label="Runde oder Kunde" placeholder="Runde oder Kunde" value={q} disabled={busy} onChange={e=>{select('');search(e.target.value)}}/></label>
        <div className={s.roundList}>
          {results.map(item=><button className={s.entry} key={item.id} aria-pressed={item===r} disabled={busy}
            onClick={()=>{select(item.id);fail('')}}>
            <small><CalendarDays size={15}/>{fmt(recordedDate(item))} · {item.started?clock(item.started):item.time}</small>
            <b>{item.name}</b>
            <Results round={item}/>
          </button>)}
        </div>
      </aside>
      {!r?<section className={s.empty}>
        <div className={s.sign}><Route size={34}/></div>
        <h2>{q?'Keine passende Runde':done?'Noch keine abgeschlossene Runde':active?'Keine laufende Runde':'Wen besuchst du heute?'}</h2>
        <p>{q?'Prüfe deine Suche oder wechsle den Bereich.':done?'Nach dem Abschließen findest du hier alle Stopps und Besuchsergebnisse.':
          'Wähle die Kunden, die Startadresse und das Endziel deiner Runde.'}</p>
        {!q&&!done&&<button className={s.primary} onClick={()=>open({draft:newDraft()})}>Runde planen <ArrowRight size={17}/></button>}
      </section>:<section className={s.panel}>
        <div className={s.heading}>
          <div><h2 className={s.title}>{r.name}</h2>
            <small>{fmt(recordedDate(r))} · {r.started?clock(r.started):r.time}{r.ended?' – '+(today(new Date(r.ended))!==recordedDate(r)?fmt(today(new Date(r.ended)))+' ':'')+clock(r.ended):''}{done?' · Abgeschlossen':''}</small>
          </div>
          <div className={s.actions}>
            {!done&&<button className={s.light} disabled={busy} onClick={editing}><Pencil size={15}/>{active?'Reststrecke':'Bearbeiten'}</button>}
            {!active&&!done&&<button className={s.primary} disabled={busy} onClick={()=>change('start')}>Runde starten <ArrowRight size={17}/></button>}
            <button className={s.delete} aria-label="Runde löschen" title="Runde löschen" disabled={busy} onClick={()=>ask('delete')}><Trash2 size={16}/></button>
          </div>
        </div>
        {active&&<div className={s.progress}><span style={{width:100*visited/r.stops.length+'%'}}/></div>}
        {active&&next&&<div className={s.current}>
          <div className={s.flex}>
            <div className={s.eyebrow}>Stopp {visited+1} von {r.stops.length} · <CopyNumber number={next.number}/></div>
            <h2>{next.name}</h2>
            <p><MapPin size={16}/>{next.address}</p>
            {(next.from||next.until)&&<small>Besuchszeit {next.from||r.time} – {next.until||'offen'}</small>}
            {canPay&&current?<dl>
              <dt>Telefon</dt><dd><CopyPhone phone={current.phone}/></dd>
              <dt>{current.mac_mode==='identifier'?'Kennung':'MAC'}</dt><dd><CopyMac customer={current}/></dd>
              <dt>Serviceende</dt><dd>{fmt(current.service_end)}</dd>
              <dt>Zahlung</dt><dd>{current.payment_status}</dd>
            </dl>:<p className={s.warn}>Zuweisung, Zahlung oder Zeitraum geändert. Bitte diesen Stopp überspringen.</p>}
            {canPay&&current&&<CommentField name={next.name} value={comments[commentKey(next.id)]} disabled={busy} visit
              onChange={text=>setComments({...comments,[commentKey(next.id)]:text})} onSave={()=>saveComment(next,current.version)}/>}
          </div>
          <div className={s.controls}>
            {canPay&&<>
              <RouteButton target={next.address}/>
              <small className={s.caption}>In Google Maps teilen oder selbst starten</small>
              {current?.phone&&<a href={'tel:'+current.phone} className={s.light}><Phone size={15}/>Anrufen</a>}
              <button disabled={busy} className={s.primary} onClick={()=>visit('paid')}><Check size={18}/>Erledigt · als bezahlt buchen</button>
              <button disabled={busy} className={s.danger} onClick={()=>visit('missed')}><X size={17}/>Nicht angetroffen</button>
            </>}
            <button disabled={busy} className={s.text} onClick={()=>visit('skipped')}><SkipForward size={15}/>Überspringen</button>
          </div>
        </div>}
        {active&&!next&&<div className={s.end}>
          <Flag size={20}/><div className={s.arrival}><b>Alle Stopps bearbeitet</b>{target&&<p>Endziel · {target}</p>}</div>
          {target&&<RouteButton target={target} label={r.mode==='return'?'Zurück zum Start':'Zum Ziel'}/>}
          <button className={s.primary} disabled={busy} onClick={finish}>Runde abschließen</button>
        </div>}
        {!active&&overview}
        {!active&&!done&&<TravelSummary draft={r} plan={estimates}/>}
        <Results round={r}/>
        {r.stops.map((st,i)=>{
          const c=byId.get(st.id),retry=retryIds.includes(st.id);
          return <div key={st.id} className={s.visit} data-result={st.result} aria-current={st===next?'step':undefined}>
            <StopNumber index={i} stop={st}/>
            <div className={s.flex}>
              <b>{st.name}</b> <small><CopyNumber number={st.number}/></small>
              <span>{st.address}</span>
              {!!st.misses.length&&(st.misses.length>1||st.result!=='missed')&&<small>Verpasst um {st.misses.map(clock).join(', ')}</small>}
              {st.result!=='paid'&&c?.period_id===st.period&&c.payment_status==='Bezahlt'&&<small>Inzwischen bezahlt</small>}
              {st.comments?.map((note,j)=><div className={s.comment} key={note.id??j}>
                <small>{note.author&&note.author+' · '}{fmt(today(new Date(note.at)))} · {clock(note.at)} Uhr</small>
                <p>{note.text}</p>
              </div>)}
              {!done&&!(active&&st===next&&canPay)&&c?.period_id===st.period&&<details className={s.addComment}>
                <summary><MessageSquarePlus size={14}/>Kommentar hinzufügen</summary>
                <CommentField name={st.name} value={comments[commentKey(st.id)]} disabled={busy}
                  onChange={text=>setComments({...comments,[commentKey(st.id)]:text})} onSave={()=>saveComment(st,c.version)}/>
              </details>}
              {active&&retry&&<button disabled={busy} className={s.text} onClick={()=>change('retry',{id:st.id})}><RotateCcw size={14}/>Später einplanen</button>}
            </div>
            <time>{st.at?clock(st.at):planTime(estimates,st.id)}</time>
            <strong>{st===next&&active?'Nächster Stopp':resultText[st.result]}</strong>
          </div>;
        })}
        {active&&<details className={s.fold}><summary>Karte und gesamte Runde</summary>{overview}</details>}
        {active&&next&&<button className={s.text} disabled={busy} onClick={finish}><Flag size={16}/>Runde vorzeitig abschließen</button>}
        {done&&<div className={s.between}>
          <button className={s.light} disabled={busy} onClick={()=>copy(false)}><Copy size={16}/>Als Vorlage nutzen</button>
          <button className={s.primary} disabled={busy||!retryIds.length} onClick={()=>copy(true)}><RefreshCw size={16}/>Verpasste neu einplanen ({retryIds.length})</button>
        </div>}
        {confirm&&<Modal title={confirm==='delete'?'Runde löschen?':'Vorzeitig abschließen?'} subtitle={r.name} onClose={()=>ask(undefined)}>
          <div className="modal-content">{confirm==='delete'?'Die Runde und ihr Besuchsverlauf werden gelöscht. Kundenkonten und gebuchte Zahlungen bleiben erhalten.':
            'Die '+counts(r).open+' offenen Stopps werden als übersprungen gespeichert. Ihr Zahlungsstatus bleibt unverändert.'}</div>
          <div className="modal-actions"><button className="button secondary" onClick={()=>ask(undefined)}>Abbrechen</button>
            <button className={confirm==='delete'?s.danger:s.primary} onClick={()=>change(confirm)}>{confirm==='delete'?'Endgültig löschen':'Abschließen'}</button></div>
        </Modal>}
      </section>}
    </div>
  </div>;
}
