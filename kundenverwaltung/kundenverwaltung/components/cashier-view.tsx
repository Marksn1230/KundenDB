'use client';
import {useEffect,useState,useCallback} from 'react';
import {MobileNavigation} from './mobile-navigation';
import {MobileCashier} from './mobile-customers';
import {useCompact} from './pwa';
import mobile from './pwa.module.css';
import {DesktopCashier} from './desktop-list';
import type {Cashier} from './mobile-customers';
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
 const cashier:Cashier={
   drafts,saved:savedComment,error,onSave:saveComment,
   onDraft:(c,value)=>{setDrafts(d=>({...d,[c.id]:value}));setSavedComment(null)},
 };
 const list={rows,now,loading,busy:busy!==null||commentSaving!==null,onPay:pay,cashier};
 if(compact)return <div className={mobile.shell}>
   <MobileNavigation user={{name,role:'cashier'}} onLogout={onLogout}/>
   <main className="main">
     {(logoutError||error)&&<p className="alert danger" role="alert">{logoutError||error}</p>}
     {message&&<div className="toast" role="status">{message}</div>}
     <MobileCashier {...list}/>
   </main>
 </div>;
 return <DesktopCashier {...list} name={name} onLogout={onLogout} error={logoutError||error} message={message}/>;
}
