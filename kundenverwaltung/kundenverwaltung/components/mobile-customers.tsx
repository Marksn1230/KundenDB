'use client';
import {useState, type ReactNode} from 'react';
import {ArrowUpRight, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, Clock3, FileClock,
  HandCoins, ListFilter, MousePointerClick, Network, PencilLine, Phone, Plus, RefreshCw, Search, X} from 'lucide-react';
import type {Customer,Payment} from '@/lib/domain';
import type {reports} from '@/lib/customers';
import {fmt, Modal, ServiceBadge} from './ui';
import CopyPhone from './copy-phone';
import {useSplit} from './pwa';
import {initials} from './mobile-navigation';
import s from './pwa.module.css';

type Common = {
  rows:Customer[];
  now:string;
  busy:boolean;
  onPay:(c:Customer)=>Promise<void>;
};
type Admin = {
  admin:boolean;
  onEdit:(c:Customer)=>void;
  onRenew:(c:Customer)=>void;
  onDetails:(c:Customer)=>void;
};
export type Cashier = {
  drafts:Record<number,string>;
  onDraft:(c:Customer,value:string)=>void;
  onSave:(c:Customer)=>void;
  saved:number|null;
  error:string;
};
type ListProps = Common & {empty:string; cashier?:Cashier; actions?:Admin};

function Status({value}:{value:Payment}) {
  const Icon=value==='Bezahlt'?CheckCircle2:value==='Unbezahlt'?Clock3:CircleHelp;
  return <span className={s.status} data-status={value}><Icon size={14}/>{value}</span>;
}

function SearchBox({value,change}:{value:string;change:(v:string)=>void}) {
  return <label className={s.search}>
    <Search size={19}/><input aria-label="Kunden suchen" value={value} onChange={e=>change(e.target.value)}
      placeholder="Name, Nummer, MAC oder Telefon" autoComplete="off" autoCapitalize="off" spellCheck={false}/>
    {value&&<button type="button" aria-label="Suche löschen" onClick={()=>change('')}><X size={17}/></button>}
  </label>;
}

function CustomerCard({c,active,open}:{c:Customer;active:boolean;open:()=>void}){
  return <article className={s.customer} data-active={active} data-customer={c.id}>
    <button type="button" className={s.identity} aria-expanded={active} onClick={open}>
      <span className={s.avatar} data-tone={c.id%5} aria-hidden>{initials(c.name)}</span>
      <span className={s.who}><b>{c.name}</b><span>{c.customer_number}</span></span>
      <Status value={c.payment_status}/>
    </button>
    <span className={s.facts}>
      <span><Network size={15}/><span>{c.mac_mode==='identifier'?'Kennung':'MAC'}</span><b className={s.mac}>{c.mac_address||'Fehlt'}</b></span>
      <span><Phone size={15}/><span>Telefon</span><b><CopyPhone phone={c.phone} empty="Nicht angegeben"/></b></span>
      <span><CalendarDays size={15}/><span>Serviceende</span><b>{c.service_end?fmt(c.service_end):'Fehlt'}</b></span>
    </span>
    <ChevronRight className={s.chevron} size={17} aria-hidden/>
  </article>;
}

function Facts({items}:{items:[string,ReactNode][]}){
  return <dl className={s.details}>{items.map(([label,value])=>
    <div key={label}><dt>{label}</dt><dd>{value===''||value==null?'—':value}</dd></div>)}</dl>;
}

function CustomerList({rows,now,busy,empty,cashier,actions,onPay}:ListProps) {
  const split=useSplit();
  const [selected,select]=useState<number|null>(null);
  const [confirm,setConfirm]=useState<Customer|null>(null);
  const c=rows.find(row=>row.id===selected);
  const close=()=>{if(!busy){select(null);setConfirm(null)}};
  const dirty=!!(cashier&&c&&(cashier.drafts[c.id]??c.comment)!==c.comment);
  const body=c&&<div className={s.content}>
    <div className={s.line}><ServiceBadge date={c.service_end} now={now}/><Status value={c.payment_status}/></div>
    <Facts items={[
      [c.mac_mode==='identifier'?'Kennung':'MAC-Adresse',c.mac_address],
      ['Telefon',<CopyPhone key="phone" phone={c.phone}/>],
      ['Servicebeginn',fmt(c.service_start)],['Serviceende',fmt(c.service_end)],
      ['Zahlung fällig',fmt(c.due_date)],['Zahlungsart',[c.payment_method,c.payment_method==='Konto'&&c.payment_account].filter(Boolean).join(' · ')],
    ]}/>
    <div className={s.actions}>
      {c.phone&&<a href={'tel:'+c.phone}><Phone size={17}/>Anrufen</a>}
      {actions&&<button onClick={()=>{close();actions.onRenew(c)}}><RefreshCw size={17}/>Verlängern</button>}
    </div>
    {cashier&&<div className={s.note}>
      <label>Kommentar<textarea aria-label="Kommentar" rows={2} maxLength={10000} disabled={busy} value={cashier.drafts[c.id]??c.comment}
        onChange={e=>cashier.onDraft(c,e.target.value)}/></label>
      {dirty?<button className="button secondary" disabled={busy} onClick={()=>cashier.onSave(c)}>Kommentar speichern</button>
        :cashier.saved===c.id&&<small role="status">Kommentar gespeichert.</small>}
      {cashier.error&&<p role="alert">{cashier.error}</p>}
    </div>}
    {c.payment_status!=='Bezahlt'&&<button className={s.primary} disabled={dirty||busy} onClick={()=>setConfirm(c)}>
      <HandCoins size={19}/>Als bezahlt markieren
    </button>}
    <Facts items={[
      ['Adresse',[c.address,c.postal_code].filter(Boolean).join(' · ')],['Punkte',c.points],
      ['Anbieter',c.provider],['Paket',c.package_months?c.package_months+' Monate':null],['Zuordnung',c.assignee],
      ...(actions?.admin?[['Kassierer',c.cashier_name] as [string,ReactNode]]:[]),
    ]}/>
    {actions&&<>
      {c.comment&&<p className={s.comment}>{c.comment}</p>}
      <div className={s.actions}>
        <button onClick={()=>{close();actions.onEdit(c)}}><PencilLine size={17}/>Bearbeiten</button>
        <button onClick={()=>{close();actions.onDetails(c)}}><FileClock size={17}/>Alle Details & Verlauf</button>
      </div>
    </>}
  </div>;
  return <div className={s.split}>
    <div className={s.list}>
      {rows.map(row=><CustomerCard c={row} key={row.id} active={selected===row.id} open={()=>select(row.id)}/>)}
      {!rows.length&&<p className={s.empty}>{empty}</p>}
    </div>
    {split&&<aside key={c?.id} className={s.side} aria-label="Kundendetails">
      {c?<><div className={s.sideHeading}><div><h2>{c.name}</h2><small>{c.customer_number}</small></div>
        <button aria-label="Details schließen" onClick={close}><X size={20}/></button></div>{body}</>
        :<div className={s.hint}><MousePointerClick size={32}/><b>Kunde auswählen</b><p>Tippe auf eine Karte, um weitere Angaben und Aktionen zu sehen.</p></div>}
    </aside>}
    {c&&!split&&!confirm&&<Modal title={c.name} subtitle={c.customer_number} onClose={close}>{body}</Modal>}
    {confirm&&<Modal title="Zahlung bestätigen" subtitle={confirm.customer_number+' · '+confirm.name} onClose={()=>{if(!busy)setConfirm(null)}}>
      <div className={s.content}>
        <Facts items={[[confirm.mac_mode==='identifier'?'Kennung':'MAC-Adresse',confirm.mac_address],['Servicebeginn',fmt(confirm.service_start)],['Serviceende',fmt(confirm.service_end)],['Zahlungsart',confirm.payment_method]]}/>
        <p>{cashier?'Der aktuelle Zeitraum wird bezahlt und verschwindet aus deiner offenen Liste.':'Diesen Servicezeitraum als bezahlt verbuchen?'}</p>
        <button className={s.primary} disabled={busy} onClick={async()=>{
          await onPay(confirm);
          setConfirm(null);
        }}><CheckCircle2 size={18}/>{busy?'Wird gebucht …':'Zahlung bestätigen'}</button>
        <button className={s.cancel} disabled={busy} onClick={()=>setConfirm(null)}>Abbrechen</button>
      </div>
    </Modal>}
  </div>;
}

type OverviewProps=Common&{
  actions:Admin; report:Awaited<ReturnType<typeof reports>>|null;
  home:boolean; total:number; page:number; search:string; filters:Record<string,string>;
  onPage:(page:number)=>void; onSearch:(search:string)=>void; onStatus:(status:string)=>void;
  onTools:()=>void; onNew:()=>void; onReport:()=>void; loading:boolean;
};

export function MobileOverview(p:OverviewProps){
  const month=p.report?.months.find(m=>m.month===p.now.slice(0,7));
  const monthName=p.now&&new Date(p.now+'T12:00:00Z').toLocaleDateString('de-DE',{month:'long',year:'numeric'});
  const filtered=Object.entries(p.filters).some(([k,v])=>k!=='payment_status'&&v);
  const page=(i:number)=>{p.onPage(i);window.scrollTo(0,0)};
  return <>
    {p.home&&<button className={s.summary} onClick={p.onReport}>
      <span><CalendarDays size={16}/>{monthName}</span>
      <span><b>{p.report?month?.collected??0:'–'}</b> kassiert</span>
      <span><b>{p.report?month?.unpaid??0:'–'}</b> offen</span><ArrowUpRight size={18}/>
    </button>}
    <div className={s.heading}>
      <h1>{p.home?'Übersicht':'Kunden'} <small>{p.total}</small></h1>
      <button className={s.new} onClick={p.onNew}><Plus size={17}/>Kunde anlegen</button>
    </div>
    <div className={s.find}>
    <SearchBox value={p.search} change={p.onSearch}/>
    <div className={s.filters} role="group" aria-label="Zahlungsstatus">
      {['','Unbezahlt','Bezahlt','Unbekannt'].map(status=><button key={status} aria-pressed={(p.filters.payment_status||'')===status&&!filtered}
        onClick={()=>p.onStatus(status)}>{status||'Alle'}</button>)}
    </div>
    </div>
    {(!p.home||filtered)&&<button className={s.tools} onClick={p.onTools}><ListFilter size={17}/>
      {filtered?'Weitere Filter aktiv':'Filter, Export & Sammelaktionen'}<ChevronRight size={17}/></button>}
    <CustomerList key={p.page} {...p} empty={p.loading?'Kunden werden geladen …':'Keine passenden Kunden.'}/>
    {(p.total>15||p.page>1)&&<div className={s.pages}>
      <button disabled={p.page===1} aria-label="Vorherige Seite" onClick={()=>page(p.page-1)}><ChevronLeft/></button>
      Seite {p.page} von {Math.max(1,Math.ceil(p.total/15))}
      <button disabled={p.page*15>=p.total} aria-label="Nächste Seite" onClick={()=>page(p.page+1)}><ChevronRight/></button>
    </div>}
  </>;
}

export function MobileCashier(p:Common & {cashier:Cashier;loading:boolean}){
  const [search,change]=useState('');
  const [filter,setFilter]=useState('Offen');
  const late=(c:Customer)=>!!c.due_date&&c.due_date<p.now;
  const today=(c:Customer)=>c.due_date===p.now;
  const groups=[['Offen',p.rows],['Überfällig',p.rows.filter(late)],['Heute',p.rows.filter(today)]] as const;
  const q=search.trim().toLocaleLowerCase('de');
  const list=(groups.find(([label])=>label===filter)?.[1]||[]).filter(c=>
    [c.name,c.customer_number,c.mac_address,c.phone,c.mac_address.replaceAll(':','')].some(v=>v.toLocaleLowerCase('de').includes(q))
  ).sort((a,b)=>(a.due_date||'9999').localeCompare(b.due_date||'9999'));
  return <>
    <div className={s.heading}><h1>Meine Liste</h1><span>Nach Fälligkeit</span></div>
    <div className={s.groups}>{groups.map(([label,rows])=><button key={label} aria-pressed={label===filter} onClick={()=>setFilter(label)}>
      <b>{rows.length}</b>{label}</button>)}</div>
    <div className={s.find}>
    <SearchBox value={search} change={change}/>
    <div className={s.count}>{list.length} {list.length===1?'Kunde':'Kunden'} · Mir zugewiesen</div>
    </div>
    <CustomerList {...p} rows={list} empty={p.loading?'Liste wird geladen …':p.cashier.error?'Liste nicht verfügbar.':p.rows.length?'Keine passenden Kunden.':'Keine offenen Kunden.'}/>
  </>;
}
