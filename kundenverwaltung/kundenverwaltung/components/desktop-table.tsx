'use client';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {CheckCircle2, ChevronRight, CircleHelp, Clock3} from 'lucide-react';
import type {Customer, Payment} from '@/lib/domain';
import type {Report} from './desktop-overview';
import {initials} from './mobile-navigation';
import {fmt} from './ui';
import {CopyMac,CopyNumber,CopyPhone} from './copy-value';
import s from './desktop.module.css';

export const packageLabel = (n?:number|null) => n ? n + (n===1?' Monat':' Monate') : '—';

export function Avatar({customer:c}:{customer:Customer}) {
  return <span aria-hidden="true" className={s.avatar} data-tint={c.id%6}>{initials(c.name)}</span>;
}

export function PaymentLabel({status}:{status:Payment}) {
  const Icon = status==='Bezahlt'?CheckCircle2:status==='Unbezahlt'?Clock3:CircleHelp;
  return <span className={s.payment} data-state={status}><Icon size={13}/>{status}</span>;
}

export function dueLabel(date:string|null, now:string) {
  if (!date) return 'Ohne Fälligkeit';
  const days = Math.round((Date.parse(date)-Date.parse(now))/86400000);
  if (days<0) return -days+(days===-1?' Tag':' Tage')+' überfällig';
  return days===0 ? 'Heute fällig' : days===1 ? 'Morgen fällig' : 'Fällig am '+fmt(date);
}

type Entry = {customer:Customer; period?:Report["periods"][number]};
type TableProps = {
  entries:Entry[];
  now:string;
  selected?:number;
  onOpen:(c:Customer)=>void;
  selection?:{header:ReactNode; checkbox:(c:Customer)=>ReactNode};
  action?:(entry:Entry)=>ReactNode;
};

// Measure the list itself. Opening the sheet changes its width without a
// viewport resize. Paired columns keep every value and its heading in view.
export function DesktopTable({entries,now,selected,onOpen,selection,action}:TableProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width,setWidth] = useState(0);
  useEffect(()=>{
    const observer = new ResizeObserver(([entry])=>setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(wrap.current!);
    return ()=>observer.disconnect();
  },[]);
  const available = width - (selection?36:0) - (action?46:20);
  const paired = available<882;
  const narrow = available<715;
  const report = !!entries[0]?.period;
  return <div ref={wrap} className={s.tableWrap}>
    <table className={s.table} aria-label={report?'Servicezeiträume':'Kundenübersicht'} data-paired={paired} data-narrow={narrow}>
      <thead><tr>
        {selection&&<th className={s.select}>{selection.header}</th>}
        <th className={s.nameCol}>Kunde <span> / Nr.</span></th>
        <th className={s.macCol}>MAC-Adresse{paired&&' / Telefon'}</th>
        {!paired&&<th className={s.phoneCol}>Telefonnummer</th>}
        <th className={s.providerCol}>Anbieter{paired&&' / Paket'}</th>
        {!paired&&<th className={s.packageCol}>Paket</th>}
        <th className={s.endCol}>Serviceende{narrow&&' / Kassierer'}</th>
        <th className={s.paymentCol}>Zahlung</th>
        {!narrow&&<th>Kassierer</th>}
        <th className={action?s.action:s.arrow}><span className="sr-only">Aktion</span></th>
      </tr></thead>
      <tbody>{entries.map(entry=>{
        const {customer:c,period} = entry;
        const row = period??c;
        const end = row.service_end;
        const due = row.due_date;
        const paid = row.payment_status==='Bezahlt';
        const late = row.payment_status==='Unbezahlt' && !!due && due<now;
        const cashier = c.cashier_name||'—';
        const pack = packageLabel(row.package_months);
        const phone = <CopyPhone phone={c.phone}/>;
        return <tr key={period?.id??c.id} data-customer-id={c.id} data-period-id={period?.id??c.period_id}
          aria-selected={selected===c.id} onClick={e=>{
            if (!(e.target as Element).closest('button,input,label,a')) onOpen(c);
          }}>
          {selection&&<td className={s.select}>{selection.checkbox(c)}</td>}
          <td><div className={s.identity}>
            <Avatar customer={c}/><span>
              <button type="button" className={s.openCustomer} onClick={()=>onOpen(c)} aria-label={c.name+' · '+c.customer_number+' öffnen'} aria-expanded={report?undefined:selected===c.id}><b>{c.name}</b></button>
              <small><CopyNumber number={c.customer_number}/></small>
              {c.needs_completion&&<small className={s.warning}>Zu ergänzen</small>}
            </span>
          </div></td>
          <td><span className={s.mac}><CopyMac customer={c}/></span>
            {c.mac_mode==='identifier'&&<small>Kennung</small>}
            {paired&&<small className={s.phone}>{phone}</small>}
          </td>
          {!paired&&<td className={s.phone}>{phone}</td>}
          <td><span>{c.provider||'—'}</span>{paired&&<small>{pack}</small>}</td>
          {!paired&&<td>{pack}</td>}
          <td><b className={end&&end<now?s.late:undefined}>{fmt(end)}</b>
            {narrow?<small>{cashier}</small>:period?<small>ab {fmt(row.service_start)}</small>:
              end&&end<=now&&<small className={s.late}>{end<now?'Abgelaufen':'Endet heute'}</small>}
          </td>
          <td><PaymentLabel status={row.payment_status}/>
            {period&&paid&&<small>{period.paid_on?fmt(period.paid_on):'Datum fehlt'}</small>}
            {(!paid||period)&&<small className={late?s.late:undefined}>
              {period?'Fällig '+fmt(due):dueLabel(due,now)}
            </small>}
          </td>
          {!narrow&&<td>{cashier}</td>}
          <td className={action?s.action:s.arrow}>{action?action(entry):<ChevronRight size={15} aria-hidden="true"/>}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
