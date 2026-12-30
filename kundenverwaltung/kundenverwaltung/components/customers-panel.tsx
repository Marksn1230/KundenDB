'use client';
import {DesktopList} from './desktop-list';
import s from './desktop.module.css';
import {useEffect,useRef,useState, type ComponentProps} from 'react';
import {Trash2,Route,Banknote,Check,MoreHorizontal,ChevronLeft,ChevronRight,Filter,MessageCircle,RefreshCw,Search,X} from 'lucide-react';
import type {Customer} from '@/lib/domain';
import ContactExport from './contact-export';
import {CopyMac,CopyNumber,CopyPhone} from './copy-value';
import {Badge,Modal,PaymentBadge,ServiceBadge,Empty,fmt} from './ui';
type Api=(path:string,method?:string,body?:unknown)=>Promise<any>;
type Props={onRound:(ids:number[])=>void;desktop?:Pick<ComponentProps<typeof DesktopList>,'filters'|'loading'|'actions'>;api:Api;customers:Customer[];total:number;page:number;search:string;filters:Record<string,string>;now:string;admin:boolean;onPage:(p:number)=>void;onSearch:(s:string)=>void;onFilter:(key:string,value:string)=>void;onReset:()=>void;onOpen:(c:Customer)=>void;onEdit:(c:Customer)=>void;onRenew:(c:Customer)=>void;onUpdate:(c:Customer)=>void;refresh:()=>void;flash:(s:string,error?:boolean)=>void};
type Selected=Pick<Customer,'id'|'version'|'name'|'customer_number'>;
const snapshot=({id,version,name,customer_number}:Customer):Selected=>({id,version,name,customer_number});
const versions=(rows:Selected[])=>rows.map(({id,version})=>({id,version}));
export default function CustomersPanel(p:Props){
 const[selected,setSelected]=useState<Record<number,Selected>>({}),[busy,setBusy]=useState(false),[preview,setPreview]=useState<any>(null),[result,setResult]=useState<any>(null);
 const [deleting,setDeleting]=useState<Selected[]>([]),[deleteError,setDeleteError]=useState('');
 async function removeSelected(){
   setBusy(true);setDeleteError('');
   try{
     const result=await p.api('bulk/customers','DELETE',{customers:versions(deleting),confirm:true});
     setDeleting([]);setSelected({});setResult(null);p.onPage(1);p.refresh();
     p.flash(result.deleted+' Kundenkonten gelöscht.');
   }catch(error){setDeleteError((error as Error).message);p.refresh();}
   finally{setBusy(false);}
 }
 const selectionCount=Object.keys(selected).length,all=p.customers.length>0&&p.customers.every(c=>selected[c.id]),some=p.customers.some(c=>selected[c.id]),header=useRef<HTMLInputElement>(null);
 const filterKey=JSON.stringify([Object.entries(p.filters).filter(([,v])=>v),p.desktop?.filters.quick||'all']);
 useEffect(()=>{setSelected({});},[filterKey,p.search]);
 const desktop=!!p.desktop;
 useEffect(()=>{if(header.current)header.current.indeterminate=some&&!all;},[some,all,desktop]);
 const toggle=(c:Customer,checked:boolean)=>setSelected(s=>{const copy={...s};if(checked)copy[c.id]=snapshot(c);else delete copy[c.id];return copy;});
 const togglePage=(checked:boolean)=>setSelected(s=>{const next={...s};for(const c of p.customers){if(checked)next[c.id]=snapshot(c);else delete next[c.id];}return next;});
 async function paid(c:Customer){setBusy(true);try{const updated=await p.api('customers/'+c.id+'/payment','PATCH',{version:c.version,period_id:c.period_id,payment_status:'Bezahlt'});p.onUpdate(updated);if(selected[c.id])setSelected(s=>({...s,[c.id]:snapshot(updated)}));p.flash('Aktueller Servicezeitraum von '+c.name+' auf bezahlt gesetzt.');}catch(e){p.flash((e as Error).message,true);}finally{setBusy(false);}}
 async function prepare(action:'paid'|'whatsapp'){setBusy(true);try{setPreview(await p.api('bulk/preview','POST',{action,customers:versions(Object.values(selected))}));}catch(e){p.flash((e as Error).message,true);}finally{setBusy(false);}}
 async function commit(){setBusy(true);try{const value=await p.api('bulk/commit','POST',{batch_id:preview.id,confirm:true});setResult(value);setPreview(null);setSelected({});p.refresh();p.flash(value.successful+' erfolgreich · '+value.skipped+' übersprungen · '+value.failed+' fehlgeschlagen',value.failed>0);}catch(e){p.flash((e as Error).message,true);}finally{setBusy(false);}}
 const rowSelect=(c:Customer)=><input type="checkbox" aria-label={c.name+' auswählen'} checked={Boolean(selected[c.id])} onChange={e=>toggle(c,e.target.checked)} disabled={busy}/>;
 const customerName=(c:Customer,table=false)=><div className="customer-name">
   {table&&<span className={'avatar avatar-'+c.id%4}>{c.name.slice(0,2).toUpperCase()}</span>}
   <span>
     <button type="button" className={s.openCustomer} onClick={()=>p.onOpen(c)} aria-label={c.name+' · '+c.customer_number+' öffnen'}><b>{c.name}</b></button>
     <small className="mono"><CopyNumber number={c.customer_number}/></small>
     {table&&c.needs_completion&&<small>Zu ergänzen</small>}
   </span>
 </div>;
 const rowActions=(c:Customer)=><div className="row-actions">{c.payment_status!=='Bezahlt'&&<button className="icon-button paid-icon" disabled={busy} onClick={()=>paid(c)} title="Als bezahlt markieren" aria-label="Als bezahlt markieren"><Banknote size={18}/><Check className="paid-icon-check" size={10}/></button>}<button className="icon-button" aria-label={c.name+' verlängern'} onClick={()=>p.onRenew(c)}><RefreshCw size={16}/></button><button className="icon-button" title="Bearbeiten" aria-label={c.name+' bearbeiten'} onClick={()=>p.onEdit(c)}><MoreHorizontal size={19}/></button></div>;
 const activeCount=Object.values(p.filters).filter(Boolean).length;
 const [expanded,setExpanded]=useState(activeCount>0);
 const selectPage=<input ref={header} type="checkbox" aria-label="Alle auf dieser Seite auswählen" checked={all} onChange={e=>togglePage(e.target.checked)} disabled={busy||!p.customers.length}/>;
 const filters=<> <div className="filters"><span className="filter-label"><Filter size={15}/> Filter</span><select aria-label="Ablaufmonat" value={p.filters.month||''} onChange={e=>p.onFilter('month',e.target.value)}><option value="">Alle Monate</option>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>{new Intl.DateTimeFormat('de',{month:'long'}).format(new Date(2026,i,1))}</option>)}</select><input className="year-filter" aria-label="Ablaufjahr" placeholder="Jahr" type="number" min="1900" max="2200" value={p.filters.year||''} onChange={e=>p.onFilter('year',e.target.value)}/>
 {(['package_months','provider','assignee','payment_status'] as const).filter(key=>!p.desktop||key!=='payment_status').map(key=><select aria-label={{package_months:'Paket',provider:'Anbieter',assignee:'Benutzerzuordnung',payment_status:'Zahlungsstatus'}[key]} key={key} value={p.filters[key]||''} onChange={e=>p.onFilter(key,e.target.value)}><option value="">{{package_months:'Alle Pakete',provider:'Alle Anbieter',assignee:'Alle Zuordnungen',payment_status:'Alle Zahlungen'}[key]}</option>{({package_months:['1','6','7','12','14'],provider:['Art','2GO'],assignee:['Marko','Mirko','Satem'],payment_status:['Bezahlt','Unbezahlt','Unbekannt']}[key]).map(v=><option key={v} value={v}>{v}{key==='package_months'?' Monate':''}</option>)}</select>)}
 <select aria-label="Servicestatus" value={p.filters.service_status||''} onChange={e=>p.onFilter('service_status',e.target.value)}>
    <option value="">Alle Laufzeiten</option><option value="active">Aktiv</option><option value="expired">Abgelaufen</option>
  </select>
 {Object.values(p.filters).some(Boolean)&&<button className="text-button" onClick={p.onReset}>Zurücksetzen</button>}</div></>;
 const bulk= <div className="bulk-toolbar">{!p.desktop&&<label className="check-label">{selectPage} Alle auf dieser Seite auswählen</label>}<strong>{selectionCount} ausgewählt</strong>{selectionCount>0&&<><button className="button secondary" disabled={busy} onClick={()=>p.onRound(Object.keys(selected).map(Number))}><Route size={16}/> Zur Runde</button><button className="button secondary" disabled={busy} onClick={()=>prepare('paid')}><Check size={16}/> Auf bezahlt setzen</button>{p.admin&&<button className="button primary" disabled={busy} onClick={()=>prepare('whatsapp')}><MessageCircle size={16}/> WhatsApp-Benachrichtigung senden</button>}{p.admin&&<button className="button destructive" disabled={busy} onClick={()=>{setDeleteError('');setDeleting(Object.values(selected))}}><Trash2 size={16}/> Auswahl löschen</button>}<button className="text-button" onClick={()=>setSelected({})} disabled={busy}>Auswahl aufheben</button></>}</div>;
 return <><section className={p.desktop?s.customerPanel:'panel'}>
 <div className={p.desktop?s.management:'customer-toolbar'}>
   {p.desktop?<button className="button secondary" onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}>
     <Filter size={15}/>Weitere Filter{activeCount>0&&" ("+activeCount+")"}</button>:<><div className="search-box"><Search size={18}/><input aria-label="Kunden suchen" placeholder="Name, Nummer, Telefon oder Kennung …" value={p.search} onChange={e=>p.onSearch(e.target.value)}/>{p.search&&<button className="icon-button" aria-label="Suche leeren" onClick={()=>p.onSearch('')}><X size={15}/></button>}</div><span className="result-count">{p.total} Konten</span></>}
   {p.admin&&<ContactExport api={p.api} flash={p.flash}/>}
 </div>
 {p.desktop?<DesktopList {...p.desktop} customers={p.customers} total={p.total} page={p.page} onPage={p.onPage} now={p.now}
   selection={{header:selectPage,checkbox:rowSelect}} busy={busy} onPay={paid}
   toolbar={<>{expanded&&filters}{selectionCount>0&&bulk}</>}/>:
   <>{filters}{bulk}
 {p.customers.length?<><div className="table-scroll customer-table-scroll"><table className="customer-table selection-table"><thead><tr><th>Auswahl</th><th>Kunde / Konto</th><th>Telefonnummer</th><th>MAC-Adresse / Kennung</th><th>Anbieter / Paket</th><th>Zuordnung</th><th>Serviceende</th><th>Zahlung</th><th>Zahlungsmethode</th>{p.admin&&<th>Kassierer</th>}<th>Aktionen</th></tr></thead><tbody>{p.customers.map(c=><tr key={c.id}><td>{rowSelect(c)}</td><td>{customerName(c,true)}</td><td className="phone-cell"><CopyPhone phone={c.phone}/></td><td><span className="mono"><CopyMac customer={c}/></span><small>{c.mac_mode==='identifier'?'Kennung':'MAC'}</small></td><td><b>{c.provider||'—'}</b><small>{c.package_months?c.package_months+' Monate':'Zu ergänzen'}</small></td><td>{c.assignee||'—'}</td><td><b>{fmt(c.service_end)}</b><small><ServiceBadge date={c.service_end} now={p.now}/></small></td><td><PaymentBadge value={c.payment_status}/><small>Fällig: {fmt(c.due_date)}</small></td><td>{c.payment_method||'Nicht angegeben'}{c.payment_method==='Konto'&&<small>{c.payment_account}</small>}</td>{p.admin&&<td>{c.cashier_name||c.cashier_subject||'—'}</td>}<td>{rowActions(c)}</td></tr>)}</tbody></table></div>
 <div className="mobile-customer-list">{p.customers.map(c=><article className="mobile-customer" key={c.id}><div className="mobile-customer-heading">{rowSelect(c)}{customerName(c)}<button className="text-button" onClick={()=>p.onEdit(c)}>Bearbeiten</button></div><div className="mobile-customer-meta"><b>Telefon: <CopyPhone phone={c.phone}/></b><span className="mono"><CopyMac customer={c}/> · {c.mac_mode==='identifier'?'Kennung':'MAC'}</span><span>{c.provider||'Anbieter ergänzen'} · {c.package_months?c.package_months+' Monate':'Paket ergänzen'} · {c.assignee||'Zuordnung ergänzen'}</span></div><div className="mobile-customer-status"><div><small>Serviceende</small><b>{fmt(c.service_end)}</b><ServiceBadge date={c.service_end} now={p.now}/></div><div><small>Zahlung</small><PaymentBadge value={c.payment_status}/></div></div><div className="mobile-customer-actions">{rowActions(c)}</div></article>)}</div></>:<Empty title="Keine passenden Konten" text="Lege einen Kunden an oder passe Suche und Filter an."/>}
 <div className="pagination"><span>{p.total?(p.page-1)*15+1+'–'+Math.min(p.page*15,p.total)+' von '+p.total:'0 Konten'}</span><div><button className="icon-button" aria-label="Vorherige Seite" disabled={p.page===1} onClick={()=>p.onPage(p.page-1)}><ChevronLeft size={18}/></button><span>Seite {p.page}</span><button className="icon-button" aria-label="Nächste Seite" disabled={p.page*15>=p.total} onClick={()=>p.onPage(p.page+1)}><ChevronRight size={18}/></button></div></div></>}</section>
 {result&&<div className={'alert '+(result.failed?'danger':'success')} role="status"><div><b>Massenaktion abgeschlossen</b><p>{result.successful} erfolgreich · {result.skipped} übersprungen · {result.failed} fehlgeschlagen</p>{result.entries.some((e:any)=>e.reason)&&<details><summary>Einzelergebnisse</summary><ul>{result.entries.filter((e:any)=>e.reason).map((e:any)=><li key={e.id}>Konto {e.id}: {e.reason}</li>)}</ul></details>}</div><button className="icon-button" aria-label="Ergebnis schließen" onClick={()=>setResult(null)}><X size={17}/></button></div>}
 {deleting.length>0&&<Modal title="Ausgewählte Kunden löschen?" subtitle={deleting.length+' Kundenkonten ausgewählt'} onClose={()=>{if(!busy)setDeleting([])}}>
   <div className="modal-content">
     <p>Alle folgenden Konten mit ihren Servicezeiträumen und Notizen werden gelöscht. Das lässt sich nicht rückgängig machen. Das Änderungsprotokoll bleibt erhalten.</p>
     {deleting.length>500&&<p role="alert" className="alert danger">Bitte wähle höchstens 500 Kunden auf einmal aus.</p>}
     {deleteError&&<div role="alert" className="alert danger">{deleteError} Bitte die Auswahl erneut prüfen.</div>}
     <ul style={{maxHeight:'32dvh',overflow:'auto',overflowWrap:'anywhere',paddingLeft:20}}>
       {deleting.map(c=><li key={c.id}><b>{c.customer_number}</b> · {c.name}</li>)}
     </ul>
   </div>
   <div className="modal-actions">
     <button className="button secondary" disabled={busy} onClick={()=>setDeleting([])}>Abbrechen</button>
     <button className="button destructive" disabled={busy||!!deleteError||deleting.length>500} onClick={removeSelected}><Trash2 size={16}/> {deleting.length} endgültig löschen</button>
   </div>
 </Modal>}
 {preview&&<Modal title={preview.action==='paid'?'Ausgewählte Zeiträume auf bezahlt setzen?':'WhatsApp-Versand prüfen'} subtitle={preview.total+' ausgewählt · '+preview.eligible+' ausführbar · '+preview.excluded+' ausgeschlossen'} onClose={()=>{if(!busy)setPreview(null);}} wide><div className="modal-content">{preview.action==='whatsapp'&&<div className="message-preview"><small>GENEHMIGTE VORLAGE: {preview.template.name} · {preview.template.language}</small><p>{preview.template.text}</p><span>Die Platzhalter werden je Konto ersetzt. Produktivschalter und Einwilligung werden vor jedem Versand erneut geprüft.</span></div>}<div className="table-scroll"><table><thead><tr><th>Konto</th><th>{preview.action==='whatsapp'?'Empfänger / Nachricht':'Aktueller Servicezeitraum'}</th><th>Prüfung</th></tr></thead><tbody>{preview.items.map((i:any)=><tr key={i.id}><td><b>{i.name}</b><small>{i.customer_number}</small></td><td>{preview.action==='whatsapp'?<><span>{i.phone||'—'}</span>{i.preview&&<details><summary>Nachricht ansehen</summary><p>{i.preview.text}</p></details>}</>:fmt(i.service_end)}</td><td>{i.eligible?<Badge tone="success">Freigegeben</Badge>:<><Badge tone="warning">Ausgeschlossen</Badge><small>{i.reason}</small></>}</td></tr>)}</tbody></table></div><p className="small muted">{preview.eligible} Konten werden ausgeführt. {preview.excluded} Konten werden übersprungen. Bereits bezahlte Zeiträume bleiben unverändert.</p></div><div className="modal-actions"><button className="button secondary" disabled={busy} onClick={()=>setPreview(null)}>Abbrechen</button><button className="button primary" disabled={busy||preview.eligible===0} onClick={commit}><Check size={16}/> {preview.eligible} Konten bestätigen</button></div></Modal>}
 </>;
}
