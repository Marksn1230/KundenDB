'use client';
import SecuritySettingsPanel from './security-settings';
import CashierTelegramSettings from './cashier-telegram-settings';
import MonthlyTelegram from './monthly-telegram';
import TelegramControl from './telegram-control';
import ComponentVersions from './component-versions';
import {MobileOverview} from './mobile-customers';
import {MobileNavigation, type View} from './mobile-navigation';
import {useCompact} from './pwa';
import mobile from './pwa.module.css';
import RoundSettings from './round-settings';
import Rounds from './rounds';
import {CustomerNotes,NotesProvider,useNotes} from './customer-notes';
import CashierView from './cashier-view';
import {addMonths} from '@/lib/domain';
import {currentAccounts, DesktopHeading, DesktopNavigation, filterAccounts, groupAccounts,
  MonthRail, pageOf, TodayStats, type Quick} from './desktop-overview';
import {DesktopList} from './desktop-list';
import desktop from './desktop.module.css';
import ReportsView from './reports-view';
import DatabaseBackupPanel from './database-backup';
import ServerUpdate from './server-update';
import {safeReturnTo} from '@/lib/return-to';
import CustomersPanel from './customers-panel';
import AccountsView from './accounts-view';
import UnifiedImport from './unified-import';
import {CopyMac,CopyNumber,CopyPhone} from './copy-value';
import {Badge,PaymentBadge,ServiceBadge,Empty,Field,Modal,fmt} from './ui';
import { useCallback, useMemo, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, Check, CheckCircle2, ChevronLeft, Clock3, Loader2, Plus, RefreshCw, ShieldCheck, Users, X, Zap, AlertCircle, Send, Trash2 } from 'lucide-react';
import type { Customer } from '@/lib/domain';
import type { Actor, PasskeyResult } from '@/lib/auth';
import type { Settings } from '@/lib/messages';
import type { reports } from '@/lib/customers';
type Report=Awaited<ReturnType<typeof reports>>;
type Api=(path:string,method?:string,body?:unknown,signal?:AbortSignal)=>Promise<any>; // The wire models are validated by the server.
const viewPaths:Record<View,string>={Übersicht:'/',Kunden:'/kunden',Runden:'/runden',Import:'/import',Reports:'/reports',Einstellungen:'/einstellungen'};
const pathView=(path:string):View=>path.startsWith('/kunden')?'Kunden':path==='/runden'?'Runden':path==='/import'?'Import':path==='/reports'?'Reports':path==='/einstellungen'?'Einstellungen':'Übersicht';

export default function Console({initialConfigured=false,authIssue}:{initialConfigured?:boolean;authIssue?:string}={}){
  const [user,setUser]=useState<Actor|null>(null),[configured,setConfigured]=useState(initialConfigured),[loading,setLoading]=useState(true),[view,setView]=useState<View>(()=>typeof window==='undefined'?'Übersicht':pathView(window.location.pathname)),[now,setNow]=useState('');
  const [notice,setNotice]=useState<{text:string;error?:boolean}|null>(authIssue?{text:authIssue,error:true}:null),[tick,setTick]=useState(0),[report,setReport]=useState<Report|null>(null),[customers,setCustomers]=useState<Customer[]>([]),[total,setTotal]=useState(0),[page,setPage]=useState(1),[search,setSearch]=useState(()=>typeof window==='undefined'?'':new URLSearchParams(window.location.search).get('q')||'');
  const [filters,setFilters]=useState<Record<string,string>>(()=>typeof window==='undefined'?{}:Object.fromEntries([...new URLSearchParams(window.location.search)].filter(([key])=>['provider','assignee','month','year','package_months','payment_status','service_status'].includes(key)))),[editor,setEditor]=useState<Customer|'new'|null>(null),[renew,setRenew]=useState<Customer|null>(null),[details,setDetails]=useState<Customer|null>(null),[deleting,setDeleting]=useState<Customer|null>(null),[busy,setBusy]=useState(false);
  const compact=useCompact();
  const [reportFailed,setReportFailed]=useState(false);
  const [chosen,setQuick]=useState<Quick>('all');
  const quick=filters.payment_status==='Bezahlt'?'paid':filters.payment_status==='Unbezahlt'?'unpaid':
    filters.payment_status==='Unbekannt'?'unknown':chosen;
  const desktopFilters=useMemo(()=>({...filters,payment_status:''}),[filters]);
  const accounts=useMemo(()=>currentAccounts(compact?null:report),[compact,report]);
  const groups=useMemo(()=>groupAccounts(accounts,now),[accounts,now]);
  const filtered=useMemo(()=>compact||(!search&&!Object.values(desktopFilters).some(Boolean))
    ?groups:filterAccounts(accounts,now,search,desktopFilters),[accounts,groups,now,compact,search,desktopFilters]);
  const [passkeyResult,setPasskeyResult]=useState<PasskeyResult>();
  const [tools,setTools]=useState(()=>typeof window!=='undefined'&&new URLSearchParams(location.search).has('google'));
  const [roundIds,setRoundIds]=useState<number[]>([]);
  const [listLoading,setListLoading]=useState(true);
  const cards=compact&&(view==='Übersicht'||(view==='Kunden'&&!tools));
  // Preserve open bulk operations and contact previews when resizing from desktop.
  useEffect(()=>{if(!compact&&user&&view==='Kunden')setTools(true)},[compact,user,view]);
  const csrf=useRef('');
  const flash=useCallback((text:string,error=false)=>setNotice({text,error}),[]);
  const api:Api=useCallback(async(path:string,method='GET',body?:unknown,signal?:AbortSignal)=>{
    const response=await fetch('/api/v1/'+path,{method,signal,headers:{...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...(method!=='GET'?{'X-CSRF-Token':csrf.current}:{})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
    if(response.status===401)setUser(null);
    const data=await response.json().catch(()=>null);
    // A proxy can return an empty body or HTML when the web process is unavailable.
    if(data===null)throw new Error('Keine gültige Serverantwort (HTTP '+response.status+').');
    if(!response.ok){throw new Error((data.error?.message||'Anfrage fehlgeschlagen (HTTP '+response.status+').')+(data.error?.details?.length?' '+data.error.details.map((d:{field:string;message:string})=>`${d.field}: ${d.message}`).join(' '):''));}return data;
  },[]);
  useEffect(()=>{api('me').then(d=>{setUser(d.user);csrf.current=d.user?.csrf||'';setConfigured(d.configured);setNow(d.today);setPasskeyResult(d.passkeyResult);}).catch(e=>flash(e.message,true)).finally(()=>setLoading(false));},[api,flash]);
  const reportView=compact&&view!=='Reports'?'mobile':view;
  useEffect(()=>{
    if(!user||user.role==='cashier')return;
    let live=true;
    const load=()=>api('reports').then((d:Report)=>{
      if(live){setReport(d);setNow(d.as_of);setReportFailed(false)}
    }).catch(e=>{if(live){setReportFailed(true);flash(e.message,true)}});
    const resume=()=>{if(!document.hidden)void load()};
    void load();
    document.addEventListener('visibilitychange',resume);
    return()=>{live=false;document.removeEventListener('visibilitychange',resume)};
  },[api,user,tick,flash,reportView]);
  useEffect(()=>{if(!compact||!user||user.role==='cashier')return;let live=true;setListLoading(true);const timeout=setTimeout(()=>{
    const p=new URLSearchParams(Object.fromEntries(Object.entries({...filters,q:search,page:String(page),per_page:'15'}).filter(([,v])=>v)));
    api('customers?'+p).then(d=>{if(live){setCustomers(d.data);setTotal(d.total);}}).catch(e=>{if(live)flash(e.message,true)}).finally(()=>{if(live)setListLoading(false)});
  },200);return()=>{live=false;clearTimeout(timeout);};},[api,user,filters,search,page,tick,flash,compact]);
  useEffect(()=>{if(!user)return;let last=0,tail:ReturnType<typeof setTimeout>|undefined;const send=()=>{last=Date.now();tail=undefined;void api('activity','POST',{}).catch(()=>{});};const activity=(event:Event)=>{if(!event.isTrusted)return;if(Date.now()-last>=15000){if(tail)clearTimeout(tail);send();}else if(!tail)tail=setTimeout(send,15000-(Date.now()-last));};const events=['pointerdown','pointermove','keydown','scroll','touchstart'];for(const name of events)window.addEventListener(name,activity,{passive:true});const check=setInterval(()=>{void api('me').then(d=>{if(!d.user)setUser(null);}).catch(()=>{});},30000);return()=>{if(tail)clearTimeout(tail);clearInterval(check);for(const name of events)window.removeEventListener(name,activity);};},[user,api]);
  useEffect(()=>{if(notice){const timeout=setTimeout(()=>setNotice(null),9000);return()=>clearTimeout(timeout);}},[notice]);
  const refresh=(message?:string)=>{setTick(t=>t+1);if(message)flash(message);};
  const openCustomer=async(id:number)=>{try{const data=await api('customers/'+id);setDetails(data.data);}catch(e){flash((e as Error).message,true);}};
  const changeFilter=(key:string,value:string)=>{setFilters(f=>({...f,[key]:value}));setPage(1);};
  const navigate=(next:View,query='')=>{setView(next);if(typeof window!=='undefined'&&window.location.pathname!==viewPaths[next])window.history.pushState(null,'',viewPaths[next]+query);};
  useEffect(()=>{const listener=()=>{setView(pathView(window.location.pathname));setQuick('all');setPage(1);setDetails(null);setTools(false);};window.addEventListener('popstate',listener);return()=>window.removeEventListener('popstate',listener);},[]);
  useEffect(()=>{if(!user||user.role==='cashier')return;const match=window.location.pathname.match(/^\/kunden\/([1-9]\d*)$/);if(match)api('customers/'+match[1]).then(result=>setDetails(result.data)).catch(e=>flash(e.message,true));},[user,api,flash]);
  if(loading)return <div className="boot"><div className="brand-icon"><Zap/></div><Loader2 className="spin"/><span>Kundenraum wird geladen …</span></div>;
  if(!user)return <div className="login"><div className="login-story"><a className="brand" href="/"><span className="brand-icon"><Zap size={23}/></span>Kundenraum<span className="brand-period">.</span></a><div className="login-copy"><span className="eyebrow">WENIGER VERWALTEN. MEHR ÜBERBLICK.</span><h1>Alle Konten.<br/>Ein guter Überblick.</h1><p>Kunden, Servicepakete und Zahlungen –<br/>alles an einem sicheren Ort.</p><div className="login-illustration"><div className="illustration-heading"><span className="mini-icon"><ShieldCheck size={20}/></span><span>Service im Blick<small>Gut organisiert. Jeden Tag.</small></span><CheckCircle2 className="green"/></div><div className="illustration-row"><span className="avatar">MK</span><div><b>Deine Kundenkonten</b><small>Laufzeiten und Zahlungen im Überblick</small></div><Badge tone="success">Aktiv</Badge></div><div className="illustration-progress"><span/></div><div className="illustration-foot"><CalendarDays size={17}/> Rechtzeitig erinnert. Nichts vergessen.</div></div></div><span className="login-footer">Für ein Servicegeschäft, das einfach läuft.</span></div><main className="login-form"><div className="login-panel"><span className="mini-icon"><ShieldCheck size={25}/></span><h2>Willkommen zurück</h2><p>Melde dich mit deinem persönlichen Verwaltungskonto an.</p>{typeof window!=='undefined'&&new URLSearchParams(window.location.search).has('auth_error')&&<div className="alert danger">{new URLSearchParams(window.location.search).get('auth_error')==='provider_unavailable'?'Der Anmeldedienst ist noch nicht erreichbar. Starte die vollständige Entwicklungsumgebung mit npm run dev:full und versuche es danach erneut.':new URLSearchParams(window.location.search).get('auth_error')==='rate_limit'?'Zu viele Anmeldeversuche. Bitte später erneut versuchen.':'Die Anmeldung ist fehlgeschlagen. Bitte Konto und MFA prüfen und erneut versuchen.'}</div>}{notice&&<div className="alert danger">{notice.text}</div>}
    {configured?<><a className="button primary login-button" href={'/api/auth/login?returnTo='+encodeURIComponent(safeReturnTo(typeof window==='undefined'?'/':new URLSearchParams(window.location.search).get('returnTo')||window.location.pathname+window.location.search))}>Sicher anmelden <ArrowRight size={19}/></a><div className="login-secure"><ShieldCheck size={15}/> Geschützt durch Mehrfaktor-Authentifizierung</div><p className="muted small">Noch kein Zugang? Dein Administrator kann ein persönliches Konto für dich anlegen.</p></>:<div className="setup-note"><b>Ersteinrichtung erforderlich</b><p>Die Anwendung ist bereit. Verbinde jetzt den Identity Provider und lege dein persönliches Administratorkonto an.</p><ol><li><code>.env.example</code> nach <code>.env</code> kopieren und Schlüssel erzeugen.</li><li>Keycloak mit Docker Compose starten.</li><li>Realm importieren, Administrator anlegen und MFA aktivieren.</li></ol><p>Die vollständigen Schritte stehen in der README im Projektverzeichnis.</p><button onClick={()=>window.location.reload()} className="button secondary"><RefreshCw size={16}/> Konfiguration erneut prüfen</button></div>}
    <div className="login-bottom">KUNDENRAUM <span>Dein Service. Organisiert.</span></div></div></main></div>;
  const logout=()=>api('logout','POST',{}).then(()=>setUser(null)).catch(e=>flash(e.message,true));
  const registration=passkeyResult&&<RegistrationNotice result={passkeyResult} onClose={()=>setPasskeyResult(undefined)}/>;
  if(user.role==='cashier')return <>{registration}<CashierView api={api} name={user.name} now={now} onLogout={logout} logoutError={notice?.error?notice.text:undefined}/></>;
  const mobileNavigate=(next:View)=>{
    setTools(false);setQuick('all');
    if(next==='Übersicht'){setFilters({});setPage(1);setSearch('');if(location.pathname==='/')history.replaceState(null,'','/')}
    navigate(next);
  };
  const book=async(c:Customer)=>{
    setBusy(true);
    try {
      const updated=await api('customers/'+c.id+'/payment','PATCH',{version:c.version,period_id:c.period_id,payment_status:'Bezahlt'});
      setCustomers(rows=>rows.map(row=>row.id===c.id?updated:row));
      refresh('Zahlung für '+c.name+' gespeichert.');
    }catch(error){flash((error as Error).message,true);refresh()}
    finally{setBusy(false)}
  };
  const heading:Record<Exclude<View,'Reports'|'Runden'>,[string,string]>={Übersicht:['Alles im Blick.','Dein Servicegeschäft auf einen Blick.'],Kunden:['Deine Kunden.','Konten verwalten, Laufzeiten im Blick behalten.'],Import:['Daten zusammenbringen.','Sicher einlesen. In Ruhe prüfen. Gezielt übernehmen.'],Einstellungen:['Gut eingerichtet.','Zugänge und Benachrichtigungen an einem Ort.']};
  const home=view==='Übersicht', isList=home||view==='Kunden';
  const listing=compact?{customers,total,page}:pageOf(filtered,quick,page);
  const choose=(key:Quick)=>{
    if(filters.payment_status)setFilters(desktopFilters);
    setQuick(key);setPage(1);
  };
  const go=(next:View)=>{
    setSearch('');setFilters({});setQuick('all');setPage(1);window.scrollTo(0,0);
    if(location.pathname===viewPaths[next]&&next!=='Reports')history.replaceState(null,'',viewPaths[next]);
    navigate(next);
  };
  const shortcut=(key:Quick)=>{
    go(isList?view:'Kunden');setQuick(key);
  };
  const desktopList={
    filters:{groups:filtered,quick,choose},loading:!report,busy,onPay:book,
    actions:{onEdit:setEditor,onDetails:setDetails,onRenew:setRenew,onDelete:user.role==='admin'?setDeleting:undefined},
  };
  function noteChanged(updated:Customer){
    setCustomers(rows=>rows.map(c=>c.id===updated.id?updated:c));
    setReport(previous=>previous&&({...previous,periods:previous.periods.map(p=>p.customer.id===updated.id?{...p,customer:updated}:p)}));
    setEditor(c=>c&&c!=='new'&&c.id===updated.id?updated:c);
    refresh();
  }
  return <NotesProvider api={api} admin={user.role==='admin'} onChange={noteChanged}>
    <div className={compact?mobile.shell:desktop.shell}>
    {registration}
    {compact&&<MobileNavigation user={user} view={view} onNavigate={mobileNavigate} onLogout={logout}/>}
    {!compact&&<DesktopNavigation user={user} groups={groups} view={view} now={now}
      quick={isList?quick:'all'} choose={shortcut} onNavigate={go} onLogout={logout}
      search={isList?search:''} onSearch={value=>{
        if(!isList)go('Kunden');
        setPage(1);setSearch(value);
      }}/>}

    <main className={compact?"main":desktop.main}>
    {reportFailed&&(!compact||view==='Reports')&&<div className="alert danger" role="alert">
      Die Kundendaten konnten nicht aktualisiert werden.
      <button className="text-button" onClick={()=>refresh()}>Erneut versuchen</button>
    </div>}
    {cards&&<MobileOverview home={view==='Übersicht'} now={now} report={report} rows={customers} total={total}
      loading={listLoading} busy={busy} onPay={book} page={page} search={search} filters={filters}
      onSearch={value=>{setSearch(value);setPage(1)}} onPage={setPage}
      onStatus={payment_status=>{setFilters(payment_status?{payment_status}:{});setPage(1)}}
      onTools={()=>{navigate('Kunden');setTools(true)}} onNew={()=>setEditor('new')} onReport={()=>navigate('Reports')}
      actions={{admin:user.role==='admin',onEdit:setEditor,onRenew:setRenew,onDetails:setDetails}}/>}
    {compact&&view==='Kunden'&&tools&&<button className={mobile.tools} onClick={()=>setTools(false)}><ChevronLeft size={17}/>Zur Kartenansicht</button>}
    {!cards&&view!=='Reports'&&view!=='Runden'&&(compact||!isList)&&<div className="page-heading"><div><div className="eyebrow">{view==='Übersicht'?'DEIN TÄGLICHER ÜBERBLICK':'KUNDENRAUM / '+view.toUpperCase()}</div><h1>{heading[view][0]}</h1><p>{heading[view][1]}</p></div>{['Übersicht','Kunden'].includes(view)&&<button className="button primary" onClick={()=>setEditor('new')}><Plus size={18}/> Kunde anlegen</button>}{view==='Import'&&<span className="pill"><ShieldCheck size={15}/> Daten bleiben bis zur Freigabe unverändert</span>}</div>}
    {!compact&&isList&&<DesktopHeading user={user} groups={groups} home={home} now={now} onNew={()=>setEditor('new')}/>}
    {!compact&&home&&report&&<TodayStats report={report} groups={groups} choose={shortcut} onReport={()=>navigate('Reports','?list=collected')}/>}
    {!compact&&home&&<DesktopList {...listing} {...desktopList} now={now} onPage={setPage}
      onCustomers={()=>go('Kunden')} rail={report&&<MonthRail report={report} onReport={()=>navigate('Reports')} onOpen={setDetails}/>}/>}

    {!cards&&view==='Kunden'&&<CustomersPanel onRound={ids=>{setRoundIds(ids);go('Runden')}} api={api} {...listing} desktop={compact?undefined:desktopList} search={search} filters={compact?filters:desktopFilters} now={now} admin={user.role==='admin'} onPage={setPage} onSearch={value=>{setSearch(value);setPage(1);}} onFilter={changeFilter} onReset={()=>{setFilters({});setPage(1);setQuick("all");}} onOpen={c=>{navigate('Kunden');setDetails(c);window.history.replaceState(null,'','/kunden/'+c.id);}} onEdit={setEditor} onRenew={setRenew} onUpdate={updated=>{setCustomers(list=>list.map(c=>c.id===updated.id?updated:c));refresh();}} refresh={()=>refresh()} flash={flash}/>}
    {view==='Runden'&&<Rounds api={api} initialIds={roundIds} consume={()=>setRoundIds([])} onCustomerChange={()=>refresh()}/>}
    {view==='Import'&&<UnifiedImport api={api} flash={flash} onDone={()=>refresh()} />}
    {view==='Reports'&&<ReportsView api={api} data={report} onOpen={openCustomer} onChanged={()=>refresh()} flash={flash}/>}
    {view==='Einstellungen'&&(user.role==='admin'?<SettingsView api={api} flash={flash}/>:<section className="panel"><Empty title="Dein persönlicher Zugang" text="Du bist als Mitarbeiter angemeldet. Login-Konten und Integrationen werden von einem Administrator verwaltet."/><div className="permission-note"><ShieldCheck size={18}/> Die Zuordnung Marko, Mirko oder Satem bezeichnet Servicekonten und verleiht keine Zugriffsrechte.</div></section>)}
    <footer className="main-footer"><span>Kundenraum <b>·</b> Dein Service. Organisiert.</span><a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">API-Dokumentation <ArrowUpRight size={13}/></a></footer></main>
    {notice&&<div role="status" className={'toast '+(notice.error?'error':'')}><span>{notice.error?<AlertCircle size={19}/>:<CheckCircle2 size={19}/>}</span>{notice.text}<button className="icon-button" aria-label="Meldung schließen" onClick={()=>setNotice(null)}><X size={17}/></button></div>}
    {editor&&<CustomerEditor api={api} value={editor} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);refresh('Kundenkonto gespeichert.');}} flash={flash}/>}
    {renew&&<RenewModal api={api} value={renew} now={now} onClose={()=>setRenew(null)} onSaved={()=>{setRenew(null);refresh('Service verlängert. Der bisherige Zeitraum bleibt in der Historie.');}} flash={flash}/>}
    {details&&<Details api={api} value={details} now={now} admin={user.role==='admin'} onClose={()=>setDetails(null)} onEdit={c=>{setDetails(null);setEditor(c);}} onRenew={c=>{setDetails(null);setRenew(c);}} onDelete={c=>{setDetails(null);setDeleting(c);}} refresh={()=>refresh()} flash={flash}/>}
    {deleting&&<Modal title="Kundenkonto löschen?" subtitle={`${deleting.customer_number} · ${deleting.name}`} onClose={()=>setDeleting(null)}><div className="modal-content"><div className="alert danger"><b>{deleting.customer_number} · {deleting.name}</b><br/>Das Konto und seine Servicezeiträume werden gelöscht. Diese Aktion kann nicht rückgängig gemacht werden. Das Änderungsprotokoll bleibt erhalten.</div></div><div className="modal-actions"><button className="button secondary" onClick={()=>setDeleting(null)}>Abbrechen</button><button className="button destructive" disabled={busy} onClick={async()=>{setBusy(true);try{await api('customers/'+deleting.id,'DELETE',{version:deleting.version,confirm:true});setDeleting(null);refresh('Kundenkonto gelöscht.');}catch(e){flash((e as Error).message,true);}finally{setBusy(false);}}}><Trash2 size={16}/> Verbindlich löschen</button></div></Modal>}
  </div></NotesProvider>;
}
function RegistrationNotice({result,onClose}:{result:PasskeyResult;onClose:()=>void}) {
  const messages={
    registered:['Passkey registriert','Kundenraum hat den neuen Passkey für dein Konto bestätigt. Wenn du 1Password gewählt hast, prüfe dort den Login und teste die Anmeldung in einem neuen privaten Tab in Safari.'],
    cancelled:['Einrichtung abgebrochen','Die Registrierung wurde abgebrochen. Bereits eingerichtete Passkeys bleiben erhalten.'],
    unconfirmed:['Passkey nicht bestätigt','Kundenraum konnte keinen neuen Passkey bestätigen. Prüfe deinen Eintrag in 1Password und teste „Mit vorhandenem Passkey anmelden“, bevor du einen weiteren Passkey erstellst.'],
  };
  const [title,message]=messages[result];
  return <Modal title={title} onClose={onClose}>
    <div className="modal-content"><p>{message}</p></div>
    <div className="modal-actions"><button className="button primary" onClick={onClose}>Verstanden</button></div>
  </Modal>;
}

function CustomerEditor({api,value,onClose,onSaved,flash}:{api:Api;value:Customer|'new';onClose:()=>void;onSaved:()=>void;flash:(s:string,e?:boolean)=>void}){
  const notes=useNotes();
  const initial={payment_method:'',payment_account:'',cashier_subject:'',name:'',phone:'',postal_code:'',address:'',mac_address:'',mac_mode:'mac',provider:'',assignee:'',points:'',package_months:'12',service_start:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Vienna'}).format(new Date()),service_end:'',due_date:'',payment_status:'Unbezahlt',comment:'',consent:false,consent_note:''};
  if(value!=='new')for(const k of Object.keys(initial)){if(k==='comment')continue;(initial as Record<string,unknown>)[k]=['points','package_months'].includes(k)?value[k as keyof Customer]==null?'':String(value[k as keyof Customer]):value[k as keyof Customer]??'';}
  const baseline=useRef(initial);
  const [cashiers,setCashiers]=useState<{subject:string;name:string;username:string}[]>([]),[collect,setCollect]=useState(Boolean(value!=='new'&&value.cashier_subject)),[discard,setDiscard]=useState(false);
  useEffect(()=>{api('cashiers').then(d=>setCashiers(d.data)).catch(e=>flash(e.message,true));},[api,flash]);
  const [data,setData]=useState(initial),[preview,setPreview]=useState<string|null>(null),[override,setOverride]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const dirty=JSON.stringify(data)!==JSON.stringify(baseline.current)||override||collect!==Boolean(value!=='new'&&value.cashier_subject);
  const close=()=>{if(saving||notes.busy)return;if(dirty)setDiscard(true);else onClose();};
  let due=value!=='new'&&data.service_start===value.service_start?value.due_date:'';try{if(data.service_start&&(value==='new'||data.service_start!==value.service_start))due=addMonths(data.service_start,1);}catch{}
  const set=(key:string,v:unknown)=>setData(d=>({...d,[key]:v}));
  useEffect(()=>{let live=true;if(data.service_start&&data.package_months){const t=setTimeout(()=>api('service-preview','POST',{service_start:data.service_start,package_months:Number(data.package_months)}).then(d=>{if(live)setPreview(d.service_end);}).catch(()=>{if(live)setPreview(null);}),200);return()=>{live=false;clearTimeout(t);};}else setPreview(null);},[api,data.service_start,data.package_months]);
  async function submit(e:FormEvent){e.preventDefault();if(notes.busy)return;setError('');setSaving(true);try{
    const body:Record<string,unknown>={...data,payment_method:data.payment_method||null,payment_account:data.payment_method==='Konto'?data.payment_account:'',cashier_subject:collect?data.cashier_subject:null,provider:data.provider||null,assignee:data.assignee||null,points:data.points===''?null:Number(data.points),package_months:data.package_months?Number(data.package_months):null,service_start:data.service_start||null,due_date:due||null};
    if(value!=='new'&&notes.drafts[value.id]?.trim())throw new Error('Bitte die neue Notiz zuerst mit „OK“ speichern oder das Kommentarfeld leeren.');
    if(collect&&!data.cashier_subject)throw new Error('Bitte einen Kassierer auswählen.');
    if(!override)delete body.service_end;
    if(value==='new'){if(!data.due_date)delete body.due_date;await api('customers','POST',body);}
    else {delete body.comment;const patch=Object.fromEntries(Object.entries(body).filter(([k,v])=>v!==value[k as keyof Customer]));await api('customers/'+value.id,'PATCH',{version:value.version,data:patch});}
    onSaved();
  }catch(e){setError((e as Error).message);flash((e as Error).message,true);}finally{setSaving(false);}}
  return <><Modal title={value==='new'?'Neues Kundenkonto':'Kundenkonto bearbeiten'} subtitle={value==='new'?'Die Kundennummer wird beim Speichern sicher erzeugt.':`${value.customer_number} · Service und Stammdaten`} onClose={close} wide><form onSubmit={submit}><div className="modal-content"><div className="form-section-title"><Users size={17}/> Stammdaten</div><div className="form-grid"><Field label="Kundennummer"><input readOnly value={value==='new'?'Wird automatisch erzeugt':value.customer_number}/></Field><Field label="Name / Benutzername *"><input required maxLength={160} value={data.name} onChange={e=>set('name',e.target.value)}/></Field><Field label="MAC-Adresse / Kennung *"><input required value={data.mac_address} onChange={e=>set('mac_address',e.target.value)} placeholder={data.mac_mode==='mac'?"AA:BB:CC:DD:EE:FF":"Service.Alpha"}/><label className="check-label"><input type="checkbox" checked={data.mac_mode==='mac'} onChange={e=>set('mac_mode',e.target.checked?'mac':'identifier')}/> MAC-Format prüfen</label></Field><Field label="Telefon"><input type="tel" placeholder="0676 1234567" value={data.phone} onChange={e=>set('phone',e.target.value)}/></Field><Field label="PLZ"><input value={data.postal_code} maxLength={20} onChange={e=>set('postal_code',e.target.value)}/></Field><Field label="Adresse"><input value={data.address} maxLength={500} onChange={e=>set('address',e.target.value)}/></Field></div><div className="form-section-title"><CalendarDays size={17}/> Service & Zahlung</div><div className="form-grid"><Field label="Anbieter *"><select required={value==='new'} value={data.provider} onChange={e=>set('provider',e.target.value)}><option value="">Zu ergänzen</option><option>Art</option><option>2GO</option></select></Field><Field label="Benutzerzuordnung *" hint="Servicezuordnung – unabhängig vom Login."><select required={value==='new'} value={data.assignee} onChange={e=>set('assignee',e.target.value)}><option value="">Zu ergänzen</option><option>Marko</option><option>Mirko</option><option>Satem</option></select></Field><Field label="Paket *"><select required={value==='new'} value={data.package_months} onChange={e=>set('package_months',e.target.value)}><option value="">Zu ergänzen</option>{[1,6,7,12,14].map(n=><option key={n} value={n}>{n} {n===1?'Monat':'Monate'}</option>)}</select></Field><Field label="Punkte"><input type="number" step="any" value={data.points} onChange={e=>set('points',e.target.value)}/></Field><Field label="Servicebeginn *"><input type="date" required={value==='new'} value={data.service_start} onChange={e=>set('service_start',e.target.value)}/></Field><Field label="Serviceende" hint={value!=='new'&&value.end_source==='imported'&&value.service_end?'Ausdrücklich übernommenes Ende bleibt erhalten.':'Serverseitig berechnet mit Kalendermonaten.'}>{override?<input type="date" required value={data.service_end} onChange={e=>set('service_end',e.target.value)}/>:<input readOnly value={fmt(value!=='new'&&value.end_source==='imported'&&value.service_end?value.service_end:preview)}/>}</Field>{value!=='new'&&<label className="check-label wide"><input type="checkbox" checked={override} onChange={e=>setOverride(e.target.checked)}/> Serviceende ausdrücklich korrigieren</label>}<Field label="Zahlungsstatus"><select value={data.payment_status} onChange={e=>set('payment_status',e.target.value)}><option>Bezahlt</option><option>Unbezahlt</option><option>Unbekannt</option></select></Field><Field label="Zahlung fällig am" hint="Servicebeginn plus ein Kalendermonat. Historisch gespeicherte Fälligkeiten bleiben erhalten."><input type="date" readOnly value={due||''}/></Field><Field label="Zahlungsmethode"><select value={data.payment_method} onChange={e=>setData(d=>({...d,payment_method:e.target.value,payment_account:e.target.value==='Konto'?d.payment_account:''}))}><option value="">Nicht angegeben</option><option>Bar</option><option>Konto</option></select></Field>{data.payment_method==='Konto'&&<Field label="Welches Konto?"><input maxLength={160} value={data.payment_account} onChange={e=>set('payment_account',e.target.value)}/></Field>}<label className="check-label wide"><input type="checkbox" checked={collect} onChange={e=>setCollect(e.target.checked)}/> Durch Kassierer kassieren</label>{collect&&<Field label="Kassierer *"><select required value={data.cashier_subject} onChange={e=>set('cashier_subject',e.target.value)}><option value="">Bitte auswählen</option>{cashiers.map(c=><option value={c.subject} key={c.subject}>{c.name} ({c.username})</option>)}</select></Field>}{value==='new'?<Field label="Erste Notiz" hint="Wird beim Anlegen mit Datum und Verfasser gespeichert." wide><textarea rows={2} placeholder="Optionaler Kommentar …" maxLength={10000} value={data.comment} onChange={e=>set('comment',e.target.value)}/></Field>:<CustomerNotes c={value} disabled={saving}/>}</div><div className="consent-box"><label className="check-label"><input type="checkbox" checked={Boolean(data.consent)} onChange={e=>set('consent',e.target.checked)}/> Einwilligung für WhatsApp-Erinnerungen liegt vor</label>{data.consent&&<Field label="Nachweis der Einwilligung *" hint="Quelle, Datum und Umfang der Einwilligung dokumentieren."><textarea required rows={2} value={data.consent_note} onChange={e=>set('consent_note',e.target.value)}/></Field>}</div>{error&&<div className="alert danger" role="alert">{error}</div>}</div><div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Abbrechen</button><button type="submit" className="button primary" disabled={saving||notes.busy}>{saving?<Loader2 className="spin" size={17}/>:<Check size={17}/>} Konto speichern</button></div></form></Modal>{discard&&<Modal title="Ungespeicherte Änderungen verwerfen?" onClose={()=>setDiscard(false)}><div className="modal-content"><p>Deine Eingaben wurden noch nicht gespeichert.</p></div><div className="modal-actions"><button className="button secondary" onClick={()=>setDiscard(false)}>Weiter bearbeiten</button><button className="button destructive" onClick={onClose}>Änderungen verwerfen</button></div></Modal>}</>;
}
function RenewModal({api,value,now,onClose,onSaved,flash}:{api:Api;value:Customer;now:string;onClose:()=>void;onSaved:()=>void;flash:(s:string,e?:boolean)=>void}){
  const [start,setStart]=useState(value.service_end&&value.service_end>=now?value.service_end:now),[months,setMonths]=useState<number>(value.package_months||12),[payment,setPayment]=useState(''),[preview,setPreview]=useState<{service_start:string;service_end:string;due_date:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{let live=true;setPreview(null);const timer=setTimeout(()=>api('customers/'+value.id+'/renew-preview','POST',{version:value.version,package_months:months,service_start:start,payment:'keep'}).then(d=>{if(live){setPreview(d);setError('');}}).catch(e=>{if(live)setError(e.message);}),200);return()=>{live=false;clearTimeout(timer);};},[api,value.id,value.version,months,start]);
  return <Modal title="Service verlängern" subtitle={`${value.customer_number} · ${value.name}`} onClose={onClose}><form onSubmit={async e=>{e.preventDefault();setBusy(true);try{await api('customers/'+value.id+'/renew','POST',{version:value.version,package_months:months,service_start:start,payment});onSaved();}catch(e){setError((e as Error).message);flash((e as Error).message,true);}finally{setBusy(false);}}}><div className="modal-content"><div className="renew-current"><span>Bisheriger Zeitraum</span><b>{fmt(value.service_start)} — {fmt(value.service_end)}</b><PaymentBadge value={value.payment_status}/></div><div className="form-grid"><Field label="Neues Paket"><select value={months} onChange={e=>setMonths(Number(e.target.value))}>{[1,6,7,12,14].map(n=><option key={n} value={n}>{n} Monate</option>)}</select></Field><Field label="Neuer Servicebeginn"><input required type="date" value={start} onChange={e=>setStart(e.target.value)}/></Field></div><div className="renew-preview"><CalendarDays size={23}/><div><small>NEUER SERVICEZEITRAUM</small><strong>{fmt(preview?.service_start)} <ArrowRight size={17}/> {fmt(preview?.service_end)}</strong><span>Fälligkeit: {fmt(preview?.due_date)}</span></div></div><Field label="Zahlungsstatus für den neuen Zeitraum *"><select required value={payment} onChange={e=>setPayment(e.target.value)}><option value="">Bitte ausdrücklich auswählen</option><option value="unpaid">Auf Unbezahlt setzen</option><option value="keep">Bisherigen Status übernehmen ({value.payment_status})</option></select></Field><p className="muted small">Der bisherige Zeitraum und sein Zahlungsstatus bleiben vollständig in der Historie erhalten.</p>{error&&<div className="alert danger">{error}</div>}</div><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Abbrechen</button><button className="button primary" disabled={busy||!preview||!payment}><RefreshCw size={16}/> Verbindlich verlängern</button></div></form></Modal>;
}
function Details({api,value,now,admin,onClose,onEdit,onRenew,onDelete,refresh,flash}:{api:Api;value:Customer;now:string;admin:boolean;onClose:()=>void;onEdit:(c:Customer)=>void;onRenew:(c:Customer)=>void;onDelete:(c:Customer)=>void;refresh:()=>void;flash:(s:string,e?:boolean)=>void}){
  const [data,setData]=useState<{data:Customer;periods:any[]}|null>(null),[busy,setBusy]=useState(false);
  const load=useCallback(()=>api('customers/'+value.id).then(setData).catch(e=>flash(e.message,true)),[api,value.id,flash]);
  useEffect(()=>{load();},[load]);const c=data?.data||value;
  return <Modal title={c.name} subtitle={<CopyNumber number={c.customer_number}/>} onClose={onClose} wide><div className="modal-content"><div className="detail-status"><ServiceBadge date={c.service_end} now={now}/><PaymentBadge value={c.payment_status}/>{c.needs_completion&&<Badge tone="warning">Stammdaten zu ergänzen</Badge>}</div><div className="detail-grid">{[[c.mac_mode==='identifier'?'Kennung':'MAC-Adresse',<CopyMac key="mac" customer={c}/>],['Telefon',<CopyPhone key="phone" phone={c.phone}/>],['PLZ',c.postal_code],['Adresse',c.address],['Anbieter',c.provider],['Benutzerzuordnung',c.assignee],['Paket',c.package_months?`${c.package_months} Monate`:null],['Punkte',c.points],['Servicebeginn',fmt(c.service_start)],['Serviceende',fmt(c.service_end)],['Fälligkeit',fmt(c.due_date)],['Zahlungsmethode',c.payment_method||'Nicht angegeben'],['Welches Konto?',c.payment_method==='Konto'?c.payment_account:'—'],...(admin?[['Kassierer',c.cashier_name||'—']]:[]),['WhatsApp-Einwilligung',c.consent?'Dokumentiert':'Keine']].map(([label,v])=><div key={String(label)}><small>{label}</small><b>{v??'—'}</b></div>)}</div><CustomerNotes c={c} disabled={busy} onSaved={updated=>setData(d=>d&&({...d,data:updated}))}/><div className="form-section-title"><Clock3 size={17}/> Servicehistorie</div><div className="table-scroll"><table><thead><tr><th>Zeitraum</th><th>Fälligkeit</th><th>Zahlungsstatus</th><th>Status</th></tr></thead><tbody>{data?.periods.map(p=><tr key={p.id}><td>{fmt(p.service_start)} – {fmt(p.service_end)}</td><td>{fmt(p.due_date)}</td><td><select aria-label={`Zahlungsstatus Zeitraum ${p.id}`} value={p.payment_status} disabled={busy} onChange={async e=>{setBusy(true);try{await api('customers/'+c.id+'/payment','PATCH',{version:c.version,period_id:p.id,payment_status:e.target.value});await load();refresh();}catch(e){flash((e as Error).message,true);}finally{setBusy(false);}}}><option>Bezahlt</option><option>Unbezahlt</option><option>Unbekannt</option></select></td><td>{p.is_current?<Badge tone="success">Aktuell</Badge>:<Badge>Historie</Badge>}</td></tr>)}</tbody></table></div></div><div className="modal-actions">{admin&&<button className="button text-danger" onClick={()=>onDelete(c)}><Trash2 size={16}/> Löschen</button>}<button className="button secondary" onClick={()=>onEdit(c)}>Bearbeiten</button><button className="button primary" onClick={()=>onRenew(c)}><RefreshCw size={16}/> Verlängern</button></div></Modal>;
}
function SettingsView({api,flash}:{api:Api;flash:(s:string,e?:boolean)=>void}){
  const [tab,setTab]=useState<string>(()=>{const key=new URLSearchParams(window.location.search).get('tab');return key==='updates'||key==='rounds'||key==='telegram-control'?key:'integrations';}),[config,setConfig]=useState<{settings:Settings;next_monthly_telegram_run:{date:string;time:string}|null;next_telegram_run:{at:string;time:string}|null;test_number:string|null;whatsapp_ready:boolean;telegram_ready:boolean;identity_admin_ready:boolean;countries:string[]}|null>(null),[draft,setDraft]=useState<Settings|null>(null),[preview,setPreview]=useState<any>(null),[deliveries,setDeliveries]=useState<any[]>([]),[accounts,setAccounts]=useState<any[]>([]),[logs,setLogs]=useState<any[]>([]),[busy,setBusy]=useState(false),[offsetText,setOffsetText]=useState(''),[invite,setInvite]=useState({name:'',email:'',role:'employee'});
  const load=useCallback(async()=>{try{const [s,p,d,u,l]=await Promise.all([api('settings'),api('messages/preview'),api('deliveries'),api('users'),api('audit')]);setConfig(s);setDraft(s.settings);setOffsetText(s.settings.offsets.join(', '));setPreview(p);setDeliveries(d.data);setAccounts(u.data);setLogs(l.data);}catch(e){flash((e as Error).message,true);}},[api,flash]);
  useEffect(()=>{load();},[load]);
  const act=async(fn:()=>Promise<unknown>,message:string)=>{setBusy(true);try{const result=await fn() as {status?:string};await load();flash(result?.status&&result.status!=='accepted'?`Versandstatus: ${result.status}. Bitte Versandprotokoll prüfen.`:message,result?.status==='failed'||result?.status==='unknown');}catch(e){flash((e as Error).message,true);}finally{setBusy(false);}};
  if(!draft||!config)return <div className="loading-inline"><Loader2 className="spin" size={22}/> Einstellungen werden geladen …</div>;
  return <><div className="tabs">{[['integrations','Benachrichtigungen'],['telegram-control','Telegram-Steuerung'],['cashier-telegram','Kassierer-Telegram'],['rounds','Regionale Karten'],['updates','Updates'],['versions','Versionen'],['accounts','Login-Konten'],['security','Sicherheit'],['backup','Datenbank-Backup'],['audit','Änderungsprotokoll']].map(([key,label])=><button key={key} className={tab===key?'active':''} onClick={()=>setTab(key)}>{label}</button>)}</div>{tab==='integrations'&&<><form onSubmit={e=>{e.preventDefault();const {last_telegram_date,...body}=draft;void last_telegram_date;act(()=>api('settings','PATCH',{...body,offsets:offsetText.split(',').map(s=>Number(s.trim()))}),'Integrationseinstellungen gespeichert.');}}><section className="panel"><div className="panel-heading"><div><h2>Telefonnummern</h2><p>Lokale Schreibweisen werden mit diesem Standardland verarbeitet. Ausdrücklich eingegebene internationale Vorwahlen bleiben erhalten.</p></div></div><div className="panel-text"><Field label="Standardland"><select aria-label="Standardland" value={draft.default_country} onChange={e=>setDraft({...draft,default_country:e.target.value})}>{(config.countries||['AT','DE','CH']).map(code=><option key={code} value={code}>{new Intl.DisplayNames(['de'],{type:'region'}).of(code)} ({code})</option>)}</select></Field></div></section><div className="settings-grid"><section className="panel integration-card"><div className="integration-title"><span className="integration-icon whatsapp"><Send size={24}/></span><div><h2>WhatsApp Business</h2><p>Erinnerungen für deine Kunden</p></div><label className="toggle"><input aria-label="WhatsApp-Produktivversand" type="checkbox" checked={draft.whatsapp_enabled} onChange={e=>setDraft({...draft,whatsapp_enabled:e.target.checked})}/><span/></label></div><Badge tone={config.settings.whatsapp_enabled?'success':'neutral'}>{config.settings.whatsapp_enabled?'Produktivversand an':'Produktivversand aus'}</Badge><div className="integration-body"><Field label="Versandtage relativ zum Serviceende" hint="Negative Zahl = vorher, 0 = am Ablauftag, positiv = danach. Maximal 12 Zeitpunkte."><input value={offsetText} onChange={e=>setOffsetText(e.target.value)} placeholder="-7, 0, 3"/></Field><div className="integration-status"><span className={config.whatsapp_ready?'green':'muted'}>{config.whatsapp_ready?<CheckCircle2 size={16}/>:<AlertCircle size={16}/>}</span>{config.whatsapp_ready?'Zugangsdaten konfiguriert':'Zugangsdaten in .env ergänzen'}</div><p className="small muted">Versand nur mit verarbeitbarer Telefonnummer und dokumentierter Einwilligung. Unmittelbar vor dem Versand wird das aktuelle Serviceende geprüft.</p><div className="message-preview"><small>SEPARATES TESTKONTO · TEST01</small><p>{preview?.whatsapp.text}</p><span>Festes Testziel: <b>{config.test_number||'Noch nicht konfiguriert'}</b></span></div><button type="button" className="button secondary full-width" disabled={busy||!config.whatsapp_ready||!config.test_number} onClick={()=>act(()=>api('messages/whatsapp-test','POST',{}),'WhatsApp-Test wurde an die feste Testnummer übergeben.')}><Send size={16}/> Nur an Testnummer senden</button><p className="small muted">Testversand funktioniert auch bei ausgeschaltetem Produktivversand.</p></div></section><section className="panel integration-card"><div className="integration-title"><span className="integration-icon telegram"><Send size={24}/></span><div><h2>Telegram</h2><p>Tagesberichte, Monatsreport und Kassiererzahlungen</p></div><label className="toggle"><input aria-label="Telegram-Produktivversand" type="checkbox" checked={draft.telegram_enabled} onChange={e=>setDraft({...draft,telegram_enabled:e.target.checked})}/><span/></label></div><Badge tone={config.settings.telegram_enabled?'success':'neutral'}>{config.settings.telegram_enabled?'Produktivversand an':'Produktivversand aus'}</Badge><div className="integration-body"><div className="form-grid"><Field label="Bevorstehende Abläufe"><select value={draft.upcoming_days} onChange={e=>setDraft({...draft,upcoming_days:Number(e.target.value)})}>{Array.from(new Set([3,7,14,30,draft.upcoming_days])).sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n} Tage im Voraus</option>)}</select></Field><Field label="Erste tägliche Versandzeit" hint="Europe/Vienna"><input type="time" required value={String(draft.telegram_hour).padStart(2,'0')+':'+String(draft.telegram_minute).padStart(2,'0')} onChange={e=>{const[h,m]=e.target.value.split(':').map(Number);setDraft({...draft,telegram_hour:h,telegram_minute:m});}}/></Field><label className="check-label"><input type="checkbox" checked={draft.telegram_second_time!==null} onChange={e=>setDraft({...draft,telegram_second_time:e.target.checked?'18:00':null})}/> Zweite tägliche Versandzeit aktivieren</label>{draft.telegram_second_time!==null&&<Field label="Zweite tägliche Versandzeit" hint="Europe/Vienna"><input type="time" required value={draft.telegram_second_time} onChange={e=>setDraft({...draft,telegram_second_time:e.target.value})}/></Field>}<p>Nächste geplante Ausführung: {config.next_telegram_run?new Date(config.next_telegram_run.at).toLocaleString('de-AT',{timeZone:'Europe/Vienna'})+' · Europe/Vienna':'Versand ausgeschaltet'}</p></div><div className="integration-status">{config.telegram_ready?<CheckCircle2 size={16} className="green"/>:<AlertCircle size={16}/>} {config.telegram_ready?'Bot und private Chat-ID konfiguriert':'Bot-Token und private Chat-ID in .env ergänzen'}</div><p className="small muted">Markiert ein Kassierer einen Kunden als bezahlt, erhält der private Chat sofort eine Bestätigung mit Name, MAC-Adresse oder Kennung und Zahlungszeitpunkt.</p>
      <MonthlyTelegram draft={draft} saved={config.settings} ready={config.telegram_ready}
        next={config.next_monthly_telegram_run} onChange={day=>setDraft({...draft,telegram_monthly_day:day})}/>
      <div className="message-preview telegram-preview"><small>VORSCHAU DER SAMMELMELDUNG</small><pre>{preview?.telegram}</pre></div><button type="button" className="button secondary full-width" disabled={busy||!config.telegram_ready} onClick={()=>act(()=>api('messages/telegram-test','POST',{}),'Telegram-Testnachricht versendet.')}><Send size={16}/> Interne Testnachricht senden</button></div></section></div><div className="settings-save"><span className="muted small"><ShieldCheck size={15}/> Schalter werden erst beim Speichern wirksam.</span><button className="button primary" disabled={busy}><Check size={17}/> Einstellungen speichern</button></div></form><section className="panel"><div className="panel-heading"><div><h2>Versandprotokoll</h2><p>Unklare Ergebnisse vor erneutem Versand beim Anbieter prüfen.</p></div><button className="icon-button" aria-label="Versandprotokoll aktualisieren" onClick={load}><RefreshCw size={18}/></button></div>{deliveries.length?<div className="table-scroll"><table><thead><tr><th>Zeitpunkt</th><th>Kanal</th><th>Modus</th><th>Konto / Serviceende</th><th>Ergebnis</th></tr></thead><tbody>{deliveries.map(d=><tr key={d.id}><td>{new Date(d.at).toLocaleString('de-DE',{timeZone:'Europe/Vienna'})}</td><td>{d.notification_kind==='monthly_unpaid'?'Telegram · Monatsreport (CSV)':d.notification_kind==='cashier_payment'?'Telegram · Zahlung':d.channel==='cashier_telegram'?'Kassierer-Telegram':d.channel}</td><td><Badge tone={d.mode==='test'?'purple':'neutral'}>{d.mode==='test'?'Test':'Produktiv'}</Badge></td><td>{d.notification_kind==='monthly_unpaid'?d.dedupe_key.slice(-7):<>{d.recipient_subject?(accounts.find(a=>a.subject===d.recipient_subject)?.name||'Kassierer'):d.customer_id||'Testkonto'} · {fmt(d.service_end)}</>}</td><td><Badge tone={d.status==='accepted'?'success':['unknown','failed'].includes(d.status)?'warning':'neutral'}>{({pending:'Wartet auf Versand',accepted:'An Anbieter übergeben',unknown:'Unklar – prüfen',failed:'Fehlgeschlagen',processing:'In Verarbeitung',cancelled:'Abgebrochen'} as Record<string,string>)[d.status]||d.status}</Badge></td></tr>)}</tbody></table></div>:<p className="panel-text muted">Es wurden noch keine Nachrichten versendet.</p>}</section></>}
    {tab==='telegram-control'&&<TelegramControl api={api}/>}
    {tab==='cashier-telegram'&&<CashierTelegramSettings api={api}/>}
    {tab==='rounds'&&<RoundSettings api={api}/>}
    {tab==='updates'&&<ServerUpdate api={api}/>}
    {tab==='versions'&&<ComponentVersions api={api}/>}
    {tab==='security'&&<SecuritySettingsPanel api={api}/>}
    {tab==='backup'&&<DatabaseBackupPanel api={api}/>}
    {tab==='accounts'&&<AccountsView api={api} flash={flash} onChanged={load}/>}
    {tab==='audit'&&<section className="panel"><div className="panel-heading"><div><h2>Änderungsprotokoll</h2><p>Letzte 200 Ereignisse · Zugriff nur für Administratoren</p></div></div><div className="table-scroll"><table><thead><tr><th>Zeitpunkt</th><th>Ausführendes Login</th><th>Aktion</th><th>Datensatz</th><th>Änderungen</th></tr></thead><tbody>{logs.map(l=><tr key={l.id}><td>{new Date(l.at).toLocaleString('de-DE',{timeZone:'Europe/Vienna'})}</td><td className="mono audit-actor">{accounts.find(a=>a.subject===l.actor)?.name||l.actor}</td><td>{l.action}</td><td>{l.entity}</td><td><details><summary>Anzeigen</summary><pre className="audit-json">{JSON.stringify(JSON.parse(l.changes),null,2)}</pre></details></td></tr>)}</tbody></table></div></section>}
  </>;
}
