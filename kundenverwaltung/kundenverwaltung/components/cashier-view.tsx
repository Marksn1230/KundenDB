'use client';
import {useEffect,useState,useCallback} from 'react';
import {MobileNavigation} from './mobile-navigation';
import {MobileCashier} from './mobile-customers';
import {useCompact} from './pwa';
import mobile from './pwa.module.css';
import {fmt,Empty,PaymentBadge,ServiceBadge} from './ui';
import type {Customer} from '@/lib/domain';
type Api=(path:string,method?:string,body?:unknown)=>Promise<any>;
export default function CashierView({api,name,onLogout,now,logoutError}:{api:Api;name:string;onLogout:()=>void;now:string;logoutError?:string}){
 const compact=useCompact();
 const [loading,setLoading]=useState(true);
 const [message,setMessage]=useState('');
 const[rows,setRows]=useState<Customer[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState<number|null>(null),[drafts,setDrafts]=useState<Record<number,string>>({}),[commentSaving,setCommentSaving]=useState<number|null>(null),[savedComment,setSavedComment]=useState<number|null>(null);
 const load=useCallback(()=>api('cashier/customers').then(d=>setRows(d.data)).catch(e=>setError(e.message)).finally(()=>setLoading(false)),[api]);useEffect(()=>{void load();},[load]);
 async function pay(c:Customer){setBusy(c.id);setError('');try{await api('customers/'+c.id+'/payment','PATCH',{version:c.version,period_id:c.period_id,payment_status:'Bezahlt'});setRows(r=>r.filter(x=>x.id!==c.id));setMessage('Zahlung für '+c.customer_number+' · '+c.name+' gespeichert.');}catch(e){setError((e as Error).message);void load();}finally{setBusy(null);}}
 async function saveComment(c:Customer){setCommentSaving(c.id);setError('');setSavedComment(null);try{const updated=await api('cashier/customers/'+c.id+'/comment','PATCH',{version:c.version,period_id:c.period_id,comment:drafts[c.id]??c.comment});setRows(rows=>rows.map(row=>row.id===c.id?updated:row));setDrafts(d=>{const next={...d};delete next[c.id];return next;});setSavedComment(c.id);}catch(e){setError((e as Error).message);}finally{setCommentSaving(null);}}
 useEffect(()=>{if(message){const t=setTimeout(()=>setMessage(''),5000);return()=>clearTimeout(t)}},[message]);
 if(compact)return <div className={mobile.shell}>
   <MobileNavigation user={{name,role:'cashier'}} onLogout={onLogout}/>
   <main className="main">
     {(logoutError||error)&&<p className="alert danger" role="alert">{logoutError||error}</p>}
     {message&&<div className="toast" role="status">{message}</div>}
     <MobileCashier rows={rows} now={now} loading={loading} busy={busy!==null||commentSaving!==null} onPay={pay}
       cashier={{drafts,saved:savedComment,error,onDraft:(c,value)=>{setDrafts(d=>({...d,[c.id]:value}));setSavedComment(null)},onSave:saveComment}}/>
   </main>
 </div>;
 return <main className="main"><div className="page-heading"><div><h1>Meine offenen Kunden</h1><p>{name} · Kassierer · {rows.length} offene Kunden</p></div><button className="button secondary" onClick={onLogout}>Abmelden</button></div>{error&&<div className="alert danger" role="alert">{error}</div>}{rows.length?<div className="cashier-customers">{rows.map(c=><article className="panel cashier-customer" key={c.id} aria-label={c.name+' · '+c.customer_number}><div className="panel-heading"><div><h2>{c.name}</h2><p className="mono">{c.customer_number}</p></div><PaymentBadge value={c.payment_status}/></div><div className="panel-text"><dl className="cashier-details"><div><dt>Telefonnummer</dt><dd>{c.phone?<a href={'tel:'+c.phone}>{c.phone}</a>:'Nicht angegeben'}</dd></div><div><dt>{c.mac_mode==='identifier'?'Kennung':'MAC-Adresse'}</dt><dd className="mono">{c.mac_address||'Nicht angegeben'}</dd></div><div className="cashier-address"><dt>Adresse</dt><dd>{c.address||'Nicht angegeben'}{c.postal_code&&<span>PLZ: {c.postal_code}</span>}</dd></div><div><dt>Punkte</dt><dd>{c.points===null||c.points===undefined?'Nicht angegeben':new Intl.NumberFormat('de-AT',{maximumFractionDigits:4}).format(c.points)}</dd></div><div><dt>Anbieter</dt><dd>{c.provider||'Nicht angegeben'}</dd></div><div><dt>Paket</dt><dd>{c.package_months?c.package_months+' Monate':'Nicht angegeben'}</dd></div><div><dt>Servicezuordnung</dt><dd>{c.assignee||'Nicht angegeben'}</dd></div><div><dt>Servicebeginn</dt><dd>{fmt(c.service_start)}</dd></div><div><dt>Serviceende</dt><dd>{fmt(c.service_end)}<span><ServiceBadge date={c.service_end} now={now}/></span></dd></div><div><dt>Zahlungsfälligkeit</dt><dd>{fmt(c.due_date)}</dd></div><div><dt>Zahlungsmethode</dt><dd>{c.payment_method||'Nicht angegeben'}{c.payment_method==='Konto'&&c.payment_account&&<span>{c.payment_account}</span>}</dd></div></dl><div className="cashier-comment"><label htmlFor={'cashier-comment-'+c.id}>Kommentar</label><textarea id={'cashier-comment-'+c.id} aria-label={'Kommentar zu '+c.name} rows={3} maxLength={10000} value={drafts[c.id]??c.comment} onChange={e=>{setDrafts(d=>({...d,[c.id]:e.target.value}));setSavedComment(null);}} disabled={busy!==null||commentSaving!==null}/><button className="button secondary" disabled={busy!==null||commentSaving!==null||(drafts[c.id]??c.comment)===c.comment} onClick={()=>void saveComment(c)}>{commentSaving===c.id?'Wird gespeichert …':'Kommentar speichern'}</button>{savedComment===c.id&&<p role="status">Kommentar gespeichert.</p>}{(drafts[c.id]??c.comment)!==c.comment&&<p className="small muted">Kommentar vor der Zahlung speichern.</p>}</div><button disabled={busy!==null||commentSaving!==null||(drafts[c.id]??c.comment)!==c.comment} className="button primary cashier-pay" onClick={()=>void pay(c)}>{busy===c.id?'Wird gebucht …':'Als bezahlt markieren'}</button></div></article>)}</div>:<section className="panel"><Empty title="Keine offenen Kunden" text="Alle dir zugewiesenen aktuellen Servicezeiträume sind bezahlt oder es gibt noch keine Zuweisung."/></section>}</main>;
}
