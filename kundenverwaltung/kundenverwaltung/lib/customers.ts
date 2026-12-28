import {makeNote,noteSummary,readNotes} from './notes';
import {customerFilter} from './customer-filter';
import type {Actor} from './auth';
import {randomInt} from 'node:crypto';
import {all,audit,get,run,businessTransaction as transaction} from './db';
import {queueCashierAssignment} from './cashier-telegram';
import {storedPhone} from './phone';
import {monthlyTotals, type ReportPeriod} from './report';
import {addDays,addMonths,Customer,customerSchema,CustomerInput,fail,fullMonths,normalizeName,normalizeIdentifier,Payment,renewalPreview,today} from './domain';
const select='SELECT c.*,p.id AS period_id,p.service_start,p.service_end,p.package_months,p.payment_status,p.due_date,p.end_source,cp.name AS cashier_name FROM customers c JOIN periods p ON p.customer_id=c.id AND p.is_current=1 LEFT JOIN principals cp ON cp.subject=c.cashier_subject';
function mapped(row:Customer):Customer{
 const {name_key,notes_json,...publicRow}=row as Customer & {name_key?:string;notes_json:string};
 void name_key;
 const notes=readNotes(row.comment,notes_json);
 return {...publicRow,notes,comment:notes.map(noteSummary).join('\n'),consent:Boolean(row.consent),needs_completion:!row.provider||!row.assignee||!row.package_months||!row.service_start||!row.service_end||!row.mac_address};
}
export async function customer(id:number){const row=await get<Customer>(select+' WHERE c.id=?',id);if(!row)fail('Konto nicht gefunden.',404);return mapped(row);}
export async function everyCustomer(){return (await all<Customer>(select+' ORDER BY c.id DESC')).map(mapped);}
export async function customerNumber(generate=()=>Array.from({length:6},()=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[randomInt(36)]).join('')){for(let i=0;i<100;i++){const number=generate();if(!/^[A-Z0-9]{6}$/.test(number))fail('Ungültiger Nummerngenerator.',500);if(!await get('SELECT id FROM customers WHERE customer_number=?',number))return number;}return fail('Keine freie Kundennummer gefunden.',503);}
export function checkVersion(c:Customer,version:number){if(c.version!==version)fail('Der Datensatz wurde inzwischen geändert. Bitte neu laden.',409);}
export async function deleteCustomers(actor:Actor, selected:Pick<Customer,'id'|'version'>[]){
 if(actor.role!=='admin')fail('Nur Administratoren dürfen Kunden löschen.',403);
 if(new Set(selected.map(c=>c.id)).size!==selected.length)fail('Kunden dürfen nur einmal ausgewählt werden.');
 return transaction(async()=>{
   for(const {id,version} of selected){
     const c=await customer(id);
     checkVersion(c,version);
     await audit(actor.subject,'customer.delete',String(id),{customer:c,periods:await all('SELECT * FROM periods WHERE customer_id=?',id)});
     if(!(await run('DELETE FROM customers WHERE id=? AND version=?',id,version)).changes)
       fail('Auswahl wurde geändert. Bitte neu laden.',409);
   }
   return {ok:true,deleted:selected.length};
 });
}
async function input(raw:unknown){const data=customerSchema.parse(raw);data.mac_address=normalizeIdentifier(data.mac_address,data.mac_mode);const cfg=await get<{default_country:string}>('SELECT default_country FROM integration_settings WHERE id=1');data.phone=storedPhone(data.phone,cfg?.default_country||'AT');if(data.consent&&(!data.phone||!data.consent_note))fail('Eine Einwilligung benötigt Telefonnummer und Nachweis.');if(data.payment_method!=='Konto')data.payment_account='';if(data.cashier_subject&&!await get("SELECT subject FROM principals WHERE subject=? AND role='cashier' AND active=1",data.cashier_subject))fail('Bitte einen aktiven Kassierer auswählen.');return data;}
async function identity(data:CustomerInput,except?:number){const matches=await all<{id:number}>('SELECT id FROM customers WHERE name_key=? AND mac_address=? AND mac_mode=?',normalizeName(data.name),data.mac_address,data.mac_mode);if(matches.some(c=>c.id!==except))fail('Name und MAC-Adresse bzw. Kennung sind bereits vorhanden.',409);}
// A copied status on renewal or import is not a new receipt.
async function period(id:number,data:CustomerInput,end:string|null,due:string|null,source:string,paidOn:string|null=null){
  return Number((await run('INSERT INTO periods(customer_id,service_start,service_end,package_months,payment_status,due_date,end_source,paid_on) VALUES(?,?,?,?,?,?,?,?)',
    id,data.service_start,end,data.package_months,data.payment_status,due,source,paidOn)).lastInsertRowid);
}
export async function createCustomer(raw:unknown,actor:string,incomplete=false){return transaction(async()=>{
 const data=await input(raw);if(!incomplete&&(!data.service_start||!data.package_months||!data.provider||!data.assignee))fail('Servicebeginn, Paket, Anbieter und Benutzerzuordnung sind erforderlich.');
 await identity(data);const end=incomplete&&Object.hasOwn(data,'service_end')?data.service_end??null:data.service_end??(data.service_start&&data.package_months?addMonths(data.service_start,data.package_months):null);
 if(end&&data.service_start&&end<=data.service_start)fail('Serviceende muss nach dem Servicebeginn liegen.');
 const notes=data.comment.trim()?[await makeNote(actor,data.comment)]:[];
 let id=0;for(let i=0;i<100;i++){const inserted=await run('INSERT INTO customers(customer_number,name,name_key,mac_address,mac_mode,phone,postal_code,address,provider,assignee,points,notes_json,consent,consent_note,consent_at,payment_method,payment_account,cashier_subject) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(customer_number) DO NOTHING',await customerNumber(),data.name,normalizeName(data.name),data.mac_address,data.mac_mode,data.phone,data.postal_code,data.address,data.provider,data.assignee,data.points,JSON.stringify(notes),data.consent?1:0,data.consent_note,data.consent?new Date().toISOString():null,data.payment_method,data.payment_account,data.cashier_subject);if(inserted.changes){id=Number(inserted.lastInsertRowid);break;}}
 if(!id)fail('Kundennummer konnte nicht erzeugt werden.',503);
 await period(id,data,end,data.service_start?addMonths(data.service_start,1):null,data.service_end?'imported':'calculated',
   !incomplete && data.payment_status==='Bezahlt' ? today() : null);
 const result=await customer(id);await audit(actor,'customer.create',String(id),result);await queueCashierAssignment(id,result.version,result.cashier_subject,null);return result;
});}
export async function updateCustomer(id:number,patch:Record<string,unknown>,version:number,actor:string,imported=false,paymentChoice:'keep'|'unpaid'='keep'){return transaction(async()=>{
 const old=await customer(id);checkVersion(old,version);
 const base=Object.fromEntries(Object.keys(customerSchema.shape).map(k=>[k,old[k as keyof Customer]]));const data=await input({...base,comment:'',...patch});if(imported)data.payment_status=paymentChoice==='unpaid'?'Unbezahlt':old.payment_status;await identity(data,id);
 const notes=(old.notes??[]).filter(n=>n.id!=='legacy');
 const text=data.comment.trim();
 if(text&&text!==old.comment.trim()&&(!imported||!old.notes?.some(n=>n.text===text)))notes.push(await makeNote(actor,text));
 let end=data.service_end??null,source=old.end_source;
 if(imported&&!Object.hasOwn(patch,'service_end')){end=old.service_end;source=old.end_source;}
 else if(Object.hasOwn(patch,'service_end')&&data.service_end!==old.service_end)source='imported';
 else if((source==='calculated'||!old.service_end)&&(data.service_start!==old.service_start||data.package_months!==old.package_months)){end=data.service_start&&data.package_months?addMonths(data.service_start,data.package_months):null;source='calculated';}
 if(end&&data.service_start&&end<=data.service_start)fail('Serviceende muss nach dem Servicebeginn liegen.');
 if(imported&&end&&old.service_end&&end>old.service_end){
   await run('UPDATE periods SET is_current=0 WHERE id=?',old.period_id);
   await period(id,{...data,service_start:old.service_end,payment_status:paymentChoice==='unpaid'?'Unbezahlt':old.payment_status},end,addMonths(old.service_end,1),'imported');
 }else{
   const payment=imported&&end!==old.service_end?(paymentChoice==='unpaid'?'Unbezahlt':old.payment_status):data.payment_status;
   await run(`UPDATE periods SET service_start=?,service_end=?,package_months=?,
     paid_on=CASE WHEN payment_status=? THEN paid_on ELSE ? END,
     payment_status=?,due_date=?,end_source=? WHERE id=?`,
     data.service_start,end,data.package_months,payment,payment==='Bezahlt'?today():null,payment,
     data.service_start!==old.service_start?(data.service_start?addMonths(data.service_start,1):null):old.due_date,source,old.period_id);
 }
 await run('UPDATE customers SET name=?,name_key=?,mac_address=?,mac_mode=?,phone=?,postal_code=?,address=?,provider=?,assignee=?,points=?,notes_json=?,consent=?,consent_note=?,consent_at=?,payment_method=?,payment_account=?,cashier_subject=?,version=version+1 WHERE id=?',data.name,normalizeName(data.name),data.mac_address,data.mac_mode,data.phone,data.postal_code,data.address,data.provider,data.assignee,data.points,JSON.stringify(notes),data.consent?1:0,data.consent_note,data.consent?old.consent_at||new Date().toISOString():null,data.payment_method,data.payment_account,data.cashier_subject,id);
 const result=await customer(id);await audit(actor,imported?'customer.import':'customer.update',String(id),{before:old,after:result});await queueCashierAssignment(id,result.version,result.cashier_subject,old.cashier_subject);return result;
});}
export async function renewCustomer(id:number,version:number,months:number,start:string|undefined,payment:'keep'|'unpaid',actor:string){
 const old=await customer(id);checkVersion(old,version);const next=renewalPreview(old,start,months);
 await run('UPDATE periods SET is_current=0 WHERE id=?',old.period_id);
 await period(id,{...old,...next,package_months:months as Customer['package_months'],payment_status:payment==='unpaid'?'Unbezahlt':old.payment_status},next.service_end,next.due_date,'calculated');
 await run('UPDATE customers SET version=version+1 WHERE id=?',id);const result=await customer(id);await audit(actor,'customer.renew',String(id),{previous_period:old.period_id,next:result});return result;
}
export async function setPayment(id:number,periodId:number,status:Payment,version:number,actor:string){
 checkVersion(await customer(id),version);const p=await get('SELECT * FROM periods WHERE id=? AND customer_id=?',periodId,id);if(!p)fail('Zeitraum nicht gefunden.',404);
 if(p.payment_status!==status){await run('UPDATE periods SET payment_status=?, paid_on=? WHERE id=?',status,status==='Bezahlt'?today():null,periodId);await run('UPDATE customers SET version=version+1 WHERE id=?',id);await audit(actor,'payment.update',String(id),{period_id:periodId,before:p.payment_status,after:status});}return customer(id);
}
export async function filteredCustomers(params:URLSearchParams){
 return (await everyCustomer()).filter(customerFilter(params,today()));
}
export async function reports(params:URLSearchParams,now=today()){
 const customers=(await everyCustomer()).filter(c=>(!params.get('provider')||c.provider===params.get('provider'))&&(!params.get('assignee')||c.assignee===params.get('assignee')));
 const byId=new Map(customers.map(c=>[c.id,c]));
 const periods=(await all<ReportPeriod>('SELECT * FROM periods'))
   .filter(p=>byId.has(p.customer_id)).map(p=>({...p,customer:byId.get(p.customer_id)!}));
 const unpaid=periods.filter(p=>p.payment_status==='Unbezahlt').map(p=>{
   const overdue=p.due_date?fullMonths(p.due_date,now):null;
   return {...p,due_month:p.due_date?.slice(0,7)||null,full_months_overdue:overdue,
     overdue_label:!p.due_date?'Ohne Fälligkeitsdatum':p.due_date>now?'Noch nicht fällig':overdue===0?'Unter einem Monat':overdue+' volle Monate'};
 });
 return {as_of:now,customers:customers.length,active:customers.filter(c=>c.service_end&&c.service_end>=now).length,
   upcoming:customers.filter(c=>c.service_end&&c.service_end>=now&&c.service_end<=addDays(now,15)).length,
   unpaid,undated:unpaid.filter(p=>!p.due_date),periods,months:monthlyTotals(periods)};
}
export const atomic=transaction;
