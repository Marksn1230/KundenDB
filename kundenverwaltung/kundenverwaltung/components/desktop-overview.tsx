'use client';
import {useEffect, useRef, type ReactNode} from 'react';
import {ArrowDownToLine, ArrowRight, ArrowUpRight, CalendarClock, CalendarDays, ChartNoAxesColumn, Check,
  Clock3, Fingerprint, HandCoins, House, ListChecks, LogOut, Plus, Route, Search, Settings2, Users, Wallet, X, Zap} from 'lucide-react';
import type {Actor} from '@/lib/auth';
import type {reports} from '@/lib/customers';
import {customerFilter} from '@/lib/customer-filter';
import {addDays, type Customer} from '@/lib/domain';
import {initials, registerPasskey, type View} from './mobile-navigation';
import {fmt} from './ui';
import {CopyNumber} from './copy-value';
import s from './desktop.module.css';

export type Report = Awaited<ReturnType<typeof reports>>;
const labels = {
  all:'Alle',unpaid:'Unbezahlt',paid:'Bezahlt',unknown:'Unbekannt',
  late:'Überfällig',today:'Heute fällig',end:'Serviceende',later:'Später',undated:'Ohne Datum',
};
export type Quick = keyof typeof labels;
export type Choose = (id:Quick)=>void;
export const pageSize = 15;

export function currentAccounts(report:Report|null) {
  // History can include many periods for a single customer.
  return (report?.periods||[]).filter(p=>p.id===p.customer.period_id)
    .map(p=>p.customer).sort((a,b)=>b.id-a.id);
}

export function groupAccounts(rows:Customer[], now:string) {
  const through = now&&addDays(now,15);
  const unpaid = rows.filter(c=>c.payment_status==='Unbezahlt');
  const byDue = (a:Customer,b:Customer)=>(a.due_date||'9999').localeCompare(b.due_date||'9999');
  return {
    all:rows,unpaid:unpaid.sort(byDue),paid:rows.filter(c=>c.payment_status==='Bezahlt'),
    unknown:rows.filter(c=>c.payment_status==='Unbekannt'),
    late:unpaid.filter(c=>c.due_date&&c.due_date<now),
    today:unpaid.filter(c=>c.due_date===now),
    later:unpaid.filter(c=>c.due_date&&c.due_date>now),
    undated:unpaid.filter(c=>!c.due_date),
    end:rows.filter(c=>c.service_end&&c.service_end<=through)
      .sort((a,b)=>a.service_end!.localeCompare(b.service_end!)),
  };
}
type Groups = ReturnType<typeof groupAccounts>;
export function pageOf(groups:Groups, quick:Quick, page:number) {
  const total = groups[quick].length;
  const current = Math.max(1,Math.min(page,Math.ceil(total/pageSize)));
  return {page:current,total,customers:groups[quick].slice((current-1)*pageSize,current*pageSize)};
}
export function filterAccounts(rows:Customer[],now:string,search:string,filters:Record<string,string>) {
  return groupAccounts(rows.filter(customerFilter(new URLSearchParams({...filters,q:search}),now)),now);
}
type Filters = {groups:Groups;quick:Quick;choose:Choose;cashier?:boolean};
export function QuickFilters({groups,quick,choose,cashier}:Filters) {
  const keys:Quick[] = cashier ? ['all','late','today','later','undated','unknown'] : ['all','unpaid','paid','late','today','end','unknown'];
  return <div className={s.quickFilters} role="group" aria-label="Kunden filtern">
    {keys.map(key=>{
      const n = groups[key].length;
      if (!n && quick!==key && ['undated','unknown'].includes(key)) return null;
      return <button key={key} aria-pressed={quick===key} onClick={()=>choose(key)}>
        {key==='all'&&cashier?'Alle offenen':labels[key]} <span>{n}</span>
      </button>;
    })}
  </div>;
}

const dateText = (date:string, options:Intl.DateTimeFormatOptions)=>
  new Date(date+'T12:00:00Z').toLocaleDateString('de-DE',{...options,timeZone:'Europe/Vienna'});
type NavigationProps = Filters & {
  user:Pick<Actor,'name'|'role'>; now:string; view?:View; onNavigate?:(view:View)=>void;
  search:string; onSearch:(value:string)=>void; onLogout:()=>void;
};
export function DesktopNavigation({user,view,onNavigate,groups,quick,choose,search,onSearch,onLogout,now}:NavigationProps) {
  const input = useRef<HTMLInputElement>(null);
  const cashier = user.role==='cashier';
  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if ((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('[aria-modal=true]')) {
        e.preventDefault();
        input.current?.select();
      }
    }
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  const shortcuts:Quick[] = cashier?['late','today','later']:['late','today','end'];
  const nav = (id:View,label:string,icon:ReactNode,count?:number)=>
    <button className="nav-link" aria-current={id===view?'page':undefined} onClick={()=>onNavigate?.(id)}>
      {icon}{label}{count!==undefined&&<span>{count}</span>}
    </button>;
  return <>
    <aside className={s.sidebar}>
      <button className={s.logo} onClick={()=>cashier?choose('all'):onNavigate?.('Übersicht')}><span><Zap size={19} fill="currentColor"/></span>Kundenraum<b>.</b></button>
      <nav aria-label="Hauptnavigation">
        <h2>Arbeitsplatz</h2>
        {cashier?<button className="nav-link" aria-current="page" onClick={()=>choose('all')}>
          <ListChecks size={18}/>Meine Liste<span>{groups.all.length}</span>
        </button>:<>
          {nav('Übersicht','Heute',<House size={17}/>)}
          {nav('Kunden','Kunden',<Users size={17}/>,groups.all.length)}
          {nav('Runden','Runden',<Route size={17}/>)}
          {nav('Reports','Monatsreport',<ChartNoAxesColumn size={17}/>)}
        </>}
        <h2>Schnellzugriff</h2>
        {shortcuts.map(key=><button key={key} className={s.shortcut} aria-label={"Schnellzugriff "+labels[key]} aria-pressed={key===quick} onClick={()=>choose(key)}>
          {key==='late'?<Clock3 size={17}/>:key==='today'?<CalendarDays size={17}/>:<CalendarClock size={17}/>}
          {labels[key]}<span>{groups[key].length}</span>
        </button>)}
      </nav>
      <div className={s.bottom}>
        {!cashier&&<>
          {nav('Import','Import',<ArrowDownToLine size={17}/>)}
          {nav('Einstellungen','Einstellungen',<Settings2 size={17}/>)}
        </>}
        <a className="nav-link" href={registerPasskey}><Fingerprint size={17}/>Passkey einrichten</a>
        <div className={s.account}>
          <span>{initials(user.name)}</span><div><b>{user.name}</b>
            <small>{user.role==='admin'?'Administrator':cashier?'Kassierer':'Mitarbeiter'}</small>
          </div>
          <button aria-label="Abmelden" title="Abmelden" onClick={onLogout}><LogOut size={17}/></button>
        </div>
      </div>
    </aside>
    <header className={s.top}>
      <div className={s.search}>
        <Search size={18}/><input ref={input} aria-label="Kunden suchen" value={search}
          placeholder="Name, Kundennummer, MAC oder Telefonnummer"
          onKeyDown={e=>{if(e.key==='Escape'){onSearch('');input.current?.blur()}}}
          onChange={e=>onSearch(e.target.value)}/>
        {search?<button aria-label="Suche leeren" onClick={()=>{onSearch('');input.current?.focus()}}><X size={16}/></button>:<kbd>Strg K</kbd>}
      </div>
      <span className={s.date}><CalendarDays size={16}/>{dateText(now,{dateStyle:'long'})}</span>
    </header>
  </>;
}

type HeadProps = {
  user:Pick<Actor,'name'|'role'>;home:boolean; groups:Groups;now:string;onNew?:()=>void;
};
export function DesktopHeading({user,home,groups,now,onNew}:HeadProps) {
  const cashier = user.role==='cashier';
  return <div className={s.heading}>
    <div><h1>{home?'Guten Tag, '+user.name.trim().split(' ')[0]:cashier?'Meine offenen Kunden':'Kunden'}</h1>
      <p>{home?dateText(now,{dateStyle:'full'}):cashier?'Nur dir zugewiesene Kunden mit offenem oder unbekanntem Zahlungsstatus':
        groups.all.length+' Kunden · '+groups.unpaid.length+' unbezahlt · '+groups.late.length+' überfällig'}</p>
    </div>
    {onNew&&<button className="button primary" onClick={onNew}><Plus size={18}/>Kunde anlegen</button>}
  </div>;
}

export function TodayStats({report,groups,choose,onReport}:{report:Report;groups:Groups;choose:Choose;onReport:()=>void}) {
  const month = report.as_of.slice(0,7);
  const collected = report.months.find(m=>m.month===month)?.collected||0;
  const catchUp = report.periods.filter(p=>p.payment_status==='Bezahlt'&&p.paid_on?.startsWith(month)&&p.due_date&&p.due_date.slice(0,7)<month).length;
  const expired = groups.end.filter(c=>c.service_end!<report.as_of).length;
  const cards = [
    {label:'Kassiert im '+dateText(report.as_of,{month:'long'}),value:collected,info:catchUp+' davon nachgeholt',icon:HandCoins,open:onReport},
    {label:'Offene Zahlungen',value:groups.unpaid.length,info:groups.today.length+' heute fällig',icon:Wallet,open:()=>choose('unpaid')},
    {label:'Überfällige Zahlungen',value:groups.late.length,info:groups.late.length?'Älteste vom '+fmt(groups.late[0].due_date):'Keine überfällig',icon:Clock3,open:()=>choose('late')},
    {label:'Serviceende',value:groups.end.length,info:expired+' abgelaufen · '+(groups.end.length-expired)+' in Kürze',icon:CalendarClock,open:()=>choose('end')},
  ];
  return <div className={s.stats}>
    {cards.map(({label,value,info,icon:Icon,open})=><button key={label} onClick={open}>
      <span>{label}<i><Icon size={18}/></i></span>
      <strong>{value}</strong><small>{info}<ArrowUpRight size={15}/></small>
    </button>)}
  </div>;
}

export function MonthRail({report,onReport,onOpen}:{report:Report;onReport:()=>void;onOpen:(c:Customer)=>void}) {
  const month = report.as_of.slice(0,7);
  const totals = report.months.find(m=>m.month===month);
  const count = totals?.customer_ids.length||0;
  const paid = totals?.paid||0;
  const rate = count?paid/count*100:0;
  const latest = report.periods.filter(p=>p.payment_status==='Bezahlt'&&p.paid_on?.startsWith(month))
    .sort((a,b)=>b.paid_on!.localeCompare(a.paid_on!)||b.id-a.id).slice(0,5);
  return <aside className={s.rail}>
    <section className={s.card}>
      <div className={s.between}><h2>{dateText(report.as_of,{month:'long',year:'numeric'})}</h2>
        <button onClick={onReport}>Report <ArrowUpRight size={14}/></button></div>
      <div className={s.month}>
        <div className={s.ring}>
          <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44"/>
            {!!rate&&<circle cx="50" cy="50" r="44" pathLength="100" strokeDasharray={rate+' 100'}/>}</svg>
          <b>{!count?'–':paid<count&&rate>=99.5?'>99 %':Math.round(rate)+' %'}</b>
        </div>
        <div className={s.legend}>
          <div>Fällig<b>{count}</b></div><div>Bezahlt<b>{paid}</b></div>
          <div>Offen<b>{totals?.unpaid||0}</b></div>
          {!!totals?.unknown&&<div>Unbekannt<b>{totals.unknown}</b></div>}
        </div>
      </div>
      <p>{count?paid+' von '+count+' Fälligkeiten in diesem Monat sind bezahlt.':'Diesen Monat sind keine Zahlungen fällig.'}</p>
    </section>
    <section className={s.card}>
      <div className={s.between}><h2>Letzte Zahlungen</h2><span>{dateText(report.as_of,{month:'long'})}</span></div>
      {latest.length?latest.map(p=><div key={p.id} className={s.receipt}>
        <i><Check size={16}/></i><span>
          <button type="button" className={s.openCustomer} onClick={()=>onOpen(p.customer)}><b>{p.customer.name}</b></button>
          <small><CopyNumber number={p.customer.customer_number}/></small>
        </span>
        <time>{fmt(p.paid_on).slice(0,6)}</time><ArrowRight size={14}/>
      </div>):<p>Bisher keine Buchungen in diesem Monat.</p>}
    </section>
  </aside>;
}
