'use client';
import {useEffect, useRef, useState, type ComponentProps, type ReactNode} from 'react';
import {ArrowRight, CalendarClock, ChevronLeft, ChevronRight, Copy, FileClock, HandCoins,
  PencilLine, Phone, RefreshCw, Trash2, X} from 'lucide-react';
import type {Customer} from '@/lib/domain';
import type {Cashier} from './mobile-customers';
import {DesktopHeading, DesktopNavigation, filterAccounts, groupAccounts, pageOf,
  pageSize, QuickFilters, type Quick} from './desktop-overview';
import {Avatar, DesktopTable, dueLabel, packageLabel, PaymentLabel} from './desktop-table';
import {Empty, fmt, Modal, ServiceBadge} from './ui';
import CopyPhone from './copy-phone';
import s from './desktop.module.css';

type Actions = {
  onDetails:(c:Customer)=>void;
  onEdit:(c:Customer)=>void;
  onRenew:(c:Customer)=>void;
  onDelete?:(c:Customer)=>void;
};
type Common = {
  now:string;
  busy:boolean;
  onPay:(c:Customer)=>Promise<void>;
  cashier?:Cashier;
  actions?:Actions;
};
type Props = Common & {
  customers:Customer[]; total:number; page:number; onPage:(page:number)=>void;
  loading:boolean;
  filters:ComponentProps<typeof QuickFilters>;
  selection?:ComponentProps<typeof DesktopTable>['selection'];
  toolbar?:ReactNode;
  emptyAssignments?:boolean;
  rail?:ReactNode;
  onCustomers?:()=>void;
};

function Facts({values}:{values:[string,ReactNode][]}) {
  return <dl className={s.facts}>{values.map(([label,value])=>
    <div key={label}><dt>{label}</dt><dd>{value===''||value==null?'—':value}</dd></div>)}</dl>;
}

function Sheet({c,now,busy,actions,cashier,onPay,previous,next,close}:Common & {
  c:Customer;previous?:()=>void;next?:()=>void;close:()=>void;
}) {
  const [copy,setCopy] = useState('');
  const [confirm,setConfirm] = useState<Customer|null>(null);
  const dirty = cashier&&(cashier.drafts[c.id]??c.comment)!==c.comment;
  const late = c.payment_status==='Unbezahlt'&&c.due_date&&c.due_date<now;
  const identifier = c.mac_mode==='identifier'?'Kennung':'MAC';
  async function copyMac() {
    try {await navigator.clipboard.writeText(c.mac_address);setCopy('Kopiert')}
    catch {setCopy('Bitte manuell kopieren')}
  }
  useEffect(()=>{
    if (copy) {
      const t = setTimeout(()=>setCopy(''),2500);
      return ()=>clearTimeout(t);
    }
  },[copy]);
  return <aside className={s.sheet} aria-label="Kundenblatt">
    <div className={s.sheetHeader}>
      <strong>Kundenblatt</strong>
      <button disabled={!previous||busy} aria-label="Vorheriger Kunde" onClick={previous}><ChevronLeft size={17}/></button>
      <button disabled={!next||busy} aria-label="Nächster Kunde" onClick={next}><ChevronRight size={17}/></button>
      <button aria-label="Kundenblatt schließen" disabled={busy} onClick={close}><X size={17}/></button>
    </div>
    <div className={s.sheetBody}>
      <div className={s.sheetName}>
        <Avatar customer={c}/><div><h2>{c.name}</h2><small>{c.customer_number}</small></div>
        <PaymentLabel status={c.payment_status}/>
      </div>
      <div className={s.due} data-late={!!late}>
        <CalendarClock size={16}/><span>{c.payment_status==='Unbezahlt'?dueLabel(c.due_date,now):'Fälligkeit '+fmt(c.due_date)}</span>
        <b>{c.payment_method}</b>
      </div>
      <div className={s.between}><h3>Kontakt</h3>
        {c.mac_address&&<button onClick={copyMac}><Copy size={14}/>{copy||identifier+' kopieren'}</button>}</div>
      <Facts values={[
        [identifier==='MAC'?'MAC-Adresse':identifier,<span key="mac" className={s.mac}>{c.mac_address}</span>],
        ['Telefon',c.phone?<span key="phone" className={s.contactPhone}>
          <CopyPhone phone={c.phone}/>
          <a href={'tel:'+c.phone} title="Anrufen" aria-label="Anrufen"><Phone size={15}/></a>
        </span>:null],
        ['Adresse',[c.address,c.postal_code].filter(Boolean).join(' · ')],
      ]}/>
      <div className={s.between}><h3>Service</h3><ServiceBadge date={c.service_end} now={now}/></div>
      <Facts values={[
        ['Zeitraum',fmt(c.service_start)+' – '+fmt(c.service_end)],['Fälligkeit',fmt(c.due_date)],
        ['Anbieter / Paket',(c.provider||'—')+' · '+packageLabel(c.package_months)],['Zuordnung',c.assignee],
        ['Punkte',c.points?.toLocaleString('de-AT',{maximumFractionDigits:4})],['Kassierer',c.cashier_name],
        ...(c.payment_method==='Konto'?[['Konto',c.payment_account] as [string,string]]:[]),
      ]}/>
      <div className={s.between}><h3>Kommentar</h3>
        {cashier&&dirty&&<button onClick={()=>cashier.onSave(c)} disabled={busy}>Kommentar speichern</button>}
        {cashier?.saved===c.id&&<small role="status">Kommentar gespeichert.</small>}
      </div>
      {cashier?<><textarea aria-label={'Kommentar zu '+c.name} rows={3} maxLength={10000} disabled={busy}
        value={cashier.drafts[c.id]??c.comment} onChange={e=>cashier.onDraft(c,e.target.value)}/>
        {dirty&&<small>Kommentar vor der Zahlung speichern.</small>}
      </>:<p className={s.comment}>{c.comment||'Kein Kommentar'}</p>}
      {actions&&<div className={s.sheetTools}>
        <button onClick={()=>actions.onDetails(c)}><FileClock size={15}/>Details & Verlauf</button>
        <button onClick={()=>actions.onEdit(c)} aria-label={c.name+' bearbeiten'}><PencilLine size={15}/>Bearbeiten</button>
        {actions.onDelete&&<button onClick={()=>actions.onDelete?.(c)} aria-label={c.name+' löschen'} title="Löschen"><Trash2 size={15}/></button>}
      </div>}
    </div>
    <div className={s.sheetActions}>
      {actions&&<button className="button secondary" onClick={()=>actions.onRenew(c)} disabled={busy}
        aria-label={c.name+' verlängern'}><RefreshCw size={15}/>Verlängern</button>}
      {c.payment_status!=='Bezahlt'&&<button className="button primary" disabled={busy||dirty} onClick={()=>setConfirm(c)}
        aria-label="Als bezahlt markieren"><HandCoins size={16}/>{cashier?'Als bezahlt markieren':'Kassieren'}</button>}
    </div>
    {confirm&&<Modal title="Zahlung bestätigen" subtitle={confirm.customer_number+' · '+confirm.name} onClose={()=>setConfirm(null)}>
      <div className="modal-content">
        <p>Den Servicezeitraum vom <b>{fmt(confirm.service_start)}</b> bis <b>{fmt(confirm.service_end)}</b> als bezahlt markieren?</p>
        {cashier&&<p>Danach verschwindet das Konto aus deiner Liste.</p>}
      </div>
      <div className="modal-actions"><button className="button secondary" onClick={()=>setConfirm(null)}>Abbrechen</button>
        <button className="button primary" onClick={()=>{setConfirm(null);void onPay(confirm)}} disabled={busy||dirty}>Zahlung buchen</button>
      </div>
    </Modal>}
  </aside>;
}

export function DesktopList({customers,total,page,onPage,loading,filters,toolbar,selection,rail,onCustomers,emptyAssignments,...common}:Props) {
  const [selected,select] = useState<number|null>(null);
  const index = customers.findIndex(c=>c.id===selected);
  const current = customers[index];
  const list = useRef<HTMLElement>(null);
  useEffect(()=>{
    if (!current) return;
    function keys(e:KeyboardEvent) {
      if (common.busy||e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||document.querySelector('[aria-modal=true]')||
          (e.target as Element).closest('input,textarea,select,[contenteditable=true]')) return;
      if (e.key==='Escape') select(null);
      if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault();
        const c = customers[index+(e.key==='ArrowDown'?1:-1)];
        if (c) {
          select(c.id);
          list.current?.querySelector('[data-customer-id="'+c.id+'"]')?.scrollIntoView({block:'nearest'});
        }
      }
    }
    window.addEventListener('keydown',keys);
    return ()=>window.removeEventListener('keydown',keys);
  },[common.busy,current,customers,index]);
  function changePage(next:number) {
    select(null);
    onPage(next);
    list.current?.scrollIntoView({block:'start'});
  }
  return <div className={s.layout} data-side={!!(current||rail)} data-home={!!rail&&!current}>
    <section className={s.list} ref={list} aria-label="Kundenliste">
      {onCustomers&&<div className={s.between}><h2>Kunden im Überblick</h2>
        <button onClick={onCustomers}>Alle Kunden <ArrowRight size={15}/></button></div>}
      <QuickFilters {...filters} choose={key=>{select(null);filters.choose(key)}}/>
      {toolbar}
      {loading?<p className={s.loading} role="status">Kunden werden geladen …</p>:customers.length?
        <DesktopTable now={common.now} selected={current?.id} entries={customers.map(customer=>({customer}))}
          onOpen={c=>select(c.id===selected?null:c.id)} selection={selection}/>:
        <Empty title={emptyAssignments?'Keine offenen Kunden':'Keine passenden Konten'} text={emptyAssignments?'Alle dir zugewiesenen Zeiträume sind bezahlt oder es gibt noch keine Zuweisung.':'Prüfe deine Suche und Filter.'}/>}
      <div className={s.pagination}>
        <span>{total?(page-1)*pageSize+1+'–'+Math.min(page*pageSize,total)+' von '+total:'0 Treffer'}</span>
        {current&&<small>↑ ↓ Kunde wechseln · Esc schließen</small>}
        {total>pageSize&&<div>
          <button aria-label="Vorherige Seite" disabled={page===1} onClick={()=>changePage(page-1)}><ChevronLeft size={16}/></button>
          Seite {page}
          <button aria-label="Nächste Seite" disabled={page*pageSize>=total} onClick={()=>changePage(page+1)}><ChevronRight size={16}/></button>
        </div>}
      </div>
    </section>
    {current?<Sheet {...common} key={current.id} c={current} close={()=>select(null)}
      previous={index>0?()=>select(customers[index-1].id):undefined}
      next={index<customers.length-1?()=>select(customers[index+1].id):undefined}/>:rail}
  </div>;
}

export function DesktopCashier({name,rows,loading,onLogout,error,message,...common}:Common & {
  name:string;rows:Customer[];loading:boolean;onLogout:()=>void;error?:string;message:string;
}) {
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(1);
  const [quick,setQuick] = useState<Quick>('all');
  const groups = groupAccounts(rows,common.now);
  const filtered = search?filterAccounts(rows,common.now,search,{}):groups;
  const choose = (key:Quick)=>{setQuick(key);setPage(1)};
  const user = {name,role:'cashier'} as const;
  return <div className={s.shell}>
    <DesktopNavigation groups={groups} user={user} now={common.now} search={search} quick={quick}
      choose={key=>{setSearch('');choose(key);window.scrollTo(0,0)}} onSearch={v=>{setSearch(v);setPage(1)}} onLogout={onLogout}/>
    <main className={s.main}>
      <DesktopHeading user={user} groups={groups} now={common.now} home={false}/>
      {error&&<p className="alert danger" role="alert">{error}</p>}
      {message&&<div className="toast" role="status">{message}</div>}
      <DesktopList {...common} {...pageOf(filtered,quick,page)} onPage={setPage} loading={loading}
        emptyAssignments={!rows.length} filters={{groups:filtered,quick,choose,cashier:true}}/>
    </main>
  </div>;
}
