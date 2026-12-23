import {all} from './db';
import {localClock} from './telegram-schedule';

type UnpaidPeriod = {
  customer_id:number; customer_number:string; name:string; mac_address:string; phone:string;
  provider:string|null; package_months:number|null; service_start:string|null; service_end:string|null;
  due_date:string; cashier_name:string|null; is_current:number;
};

const date = (value:string|null) => value?.split('-').reverse().join('.')||'';

function cell(value:string|null) {
  // A quoted CSV field alone does not stop spreadsheets evaluating a formula.
  const text=(value??'').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu,' ').replaceAll('"','""');
  return '"'+(/^[\s\p{Cf}]*[=+\-@＝＋－＠]/u.test(text)?"'":'')+text+'"';
}

export async function monthlyUnpaidReport(reference=new Date()) {
  const local=localClock(reference);
  const month=local.date.slice(0,7);
  const [year,m]=month.split('-').map(Number);
  const next=new Date(Date.UTC(year,m,1)).toISOString().slice(0,10);
  // Same population as Monatsreport → Offen, including earlier periods after renewal.
  const rows=await all<UnpaidPeriod>(`
    SELECT p.customer_id,c.customer_number,c.name,c.mac_address,c.phone,c.provider,p.package_months,
           p.service_start,p.service_end,p.due_date,p.is_current,cp.name AS cashier_name
    FROM periods p JOIN customers c ON c.id=p.customer_id
    LEFT JOIN principals cp ON cp.subject=c.cashier_subject
    WHERE p.payment_status='Unbezahlt' AND p.due_date>=? AND p.due_date<?
    ORDER BY p.due_date,c.customer_number,p.id`,month+'-01',next);
  const header=['Kundennummer','Name','MAC-Adresse / Kennung','Telefonnummer','Anbieter','Paket',
    'Servicebeginn','Serviceende','Fällig am','Zahlungsstatus','Kassierer','Zeitraum'];
  const lines=[header.map(cell).join(';')];
  for (const r of rows) {
    lines.push([r.customer_number,r.name,r.mac_address,r.phone,r.provider,
      r.package_months?r.package_months+(r.package_months===1?' Monat':' Monate'):'',
      date(r.service_start),date(r.service_end),date(r.due_date),'Unbezahlt',r.cashier_name,
      r.is_current?'Aktuell':'Früher'].map(cell).join(';'));
  }
  const customerCount=new Set(rows.map(r=>r.customer_id)).size;
  const title=new Date(month+'-01T12:00:00Z').toLocaleDateString('de-DE',{month:'long',year:'numeric',timeZone:'Europe/Vienna'});
  const caption=[
    '📊 Offene Zahlungen · '+title,
    rows.length?'🔴 '+customerCount+(customerCount===1?' Kunde':' Kunden')+' · '+rows.length+
      (rows.length===1?' unbezahlter Zeitraum':' unbezahlte Zeiträume'):'✅ Keine unbezahlten Zeiträume in diesem Monat.',
    'Stand '+date(local.date)+' · '+local.time+' Uhr (Wien)',
  ].join('\n');
  return {month,customerCount,periodCount:rows.length,caption,filename:'Kundenraum-Unbezahlt-'+month+'.csv',
    file:new Blob(['\uFEFF',lines.join('\r\n'),'\r\n'],{type:'text/csv;charset=utf-8'})};
}
