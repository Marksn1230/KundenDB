import {all,get} from './db';
import {everyCustomer,reports} from './customers';
import {addDays,normalizeMac,today,type Customer} from './domain';
import {localClock} from './telegram-schedule';
import {button,pager,ref,type Action,type Screen,type Rights} from './telegram-control';

export const date=(s:string|null|undefined)=>s?s.split('-').reverse().join('.'):'–';
export const short=(s:string,n=34)=>s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu,' ').slice(0,n);
export const menuButton=()=>button('Menü',{kind:'menu'});
const size=6;

export function matches(c:Customer,raw:string){
  const pair=raw.match(/^(\S+)\s+-\s+(\S+)$/);
  let mac='';
  try {mac=normalizeMac(pair?.[2]||raw);} catch { /* A customer number or a non-MAC login. */ }
  const exactNumber=c.customer_number.toUpperCase()===(pair?.[1]||raw).toUpperCase();
  const exactMac=!!mac&&c.mac_mode==='mac'&&mac===c.mac_address;
  if (pair) return exactMac&&exactNumber;
  return exactNumber||exactMac||(c.mac_mode==='identifier'&&!!raw&&raw===c.mac_address);
}

type ListAction=Extract<Action,{kind:'list'}>;
export async function listCustomers(action:ListAction,existing?:Customer[]):Promise<Screen>{
  const {list,page=0,query=''}=action;
  const now=today();
  const titles={today:'⏰ Heute ablaufend',upcoming:'📅 Nächste Abläufe',expired:'🔴 Abgelaufen',open:'🔴 Aktuell unbezahlt',search:'Mehrere Treffer · Bitte auswählen',month:'Offene Posten · '+query};
  const days=list==='upcoming'?(await get<{upcoming_days:number}>('SELECT upcoming_days FROM integration_settings WHERE id=1'))?.upcoming_days||7:7;
  const rows=list==='month'
    ? (await reports(new URLSearchParams())).unpaid.filter(p=>p.due_month===query)
      .map(p=>({c:p.customer,day:p.due_date,historical:p.id!==p.customer.period_id}))
    : (existing||await everyCustomer()).filter(c=>{
        if(list==='search')return matches(c,query);
        if(list==='open')return c.payment_status==='Unbezahlt';
        if(!c.service_end)return false;
        if(list==='today')return c.service_end===now;
        if(list==='expired')return c.service_end<now;
        return c.service_end>now&&c.service_end<=addDays(now,days);
      }).map(c=>({c,day:list==='open'?c.due_date:c.service_end,historical:false}));
  rows.sort((a,b)=>(a.day||'z').localeCompare(b.day||'z')||a.c.id-b.c.id);
  const items=rows.slice(page*size,(page+1)*size);
  return {text:titles[list]+' · '+rows.length+(items.some(x=>x.historical)?'\nFrühere Zeiträume öffnen die Historie.':''),
    rows:[
      ...items.map(({c,day,historical})=>[button(`${historical?'📜 ':''}${short(c.customer_number,14)} · ${short(c.name,23)} · ${date(day)}`,
        {kind:historical?'history':'view',ref:ref(c)})]),
      pager(page,rows.length,size,n=>({...action,page:n})),[menuButton()],
    ]};
}

export async function history(c:Customer,page=0):Promise<Screen>{
  const rows=await all<{service_start:string;service_end:string;payment_status:string;package_months:number;paid_on:string}>(
    'SELECT service_start,service_end,payment_status,package_months,paid_on FROM periods WHERE customer_id=? ORDER BY id DESC',c.id);
  const items=rows.slice(page*size,(page+1)*size);
  return {text:['📜 '+c.customer_number+' · '+short(c.name),'',
    ...items.map(p=>`${date(p.service_start)} → ${date(p.service_end)} · ${p.package_months||'–'} M\n${p.payment_status}${p.paid_on?' am '+date(p.paid_on):''}`)].join('\n'),
    rows:[pager(page,rows.length,size,n=>({kind:'history',ref:ref(c),page:n})),[button('Zum Kunden',{kind:'view',ref:ref(c)})]]};
}

type Report=Extract<Action,{kind:'report'}>;
export async function report(action:Report,flags:Rights):Promise<Screen>{
  const {month,page=0}=action;
  const current=new Date(month+'-01T12:00:00Z');
  const label=current.toLocaleDateString('de-DE',{month:'long',year:'numeric',timeZone:'UTC'});
  const step=(delta:number)=>new Date(Date.UTC(current.getUTCFullYear(),current.getUTCMonth()+delta,1,12)).toISOString().slice(0,7);
  const data=await reports(new URLSearchParams());
  if(action.cashiers){
    const groups=new Map<string,{name:string;paid:number;unpaid:number}>();
    for(const p of data.periods){
      const paid=p.payment_status==='Bezahlt'&&p.paid_on?.slice(0,7)===month;
      const open=p.payment_status==='Unbezahlt'&&p.due_date?.slice(0,7)===month;
      if(!paid&&!open)continue;
      const id=p.customer.cashier_subject||'';
      const entry=groups.get(id)||{name:p.customer.cashier_name||'Ohne Kassierer',paid:0,unpaid:0};
      if(paid)entry.paid++;
      if(open)entry.unpaid++;
      groups.set(id,entry);
    }
    const items=[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));
    return {text:['👥 '+label,'Nach aktueller Kassiererzuordnung','',
      ...items.slice(page*size,(page+1)*size).map(g=>`${short(g.name)} · ${g.paid} kassiert · ${g.unpaid} offen`),
      ...(!items.length?['Keine passenden Buchungen.']:[])].join('\n'),
      rows:[pager(page,items.length,size,n=>({...action,page:n})),[button('Zum Monatsreport',{kind:'report',month}),menuButton()]]};
  }
  const totals=data.months.find(m=>m.month===month);
  const due=totals?.customer_ids.length||0;
  const percent=due?Math.round((totals!.paid/due)*100):0;
  const events=await all<{action:string;at:string}>(`SELECT action,at FROM audit_log
    WHERE action IN ('customer.create','customer.renew') AND at>=? AND at<?`,
    addDays(month+'-01',-1),step(1)+'-01');
  const byMonth=events.filter(e=>localClock(new Date(e.at)).date.slice(0,7)===month);
  const count=(name:string)=>byMonth.filter(e=>e.action===name).length;
  const week=addDays(data.as_of,7);
  const soon=data.periods.filter(p=>p.customer.period_id===p.id&&p.service_end&&p.service_end>data.as_of&&p.service_end<=week);
  const row=flags.search?[button('Offene Posten',{kind:'list',list:'month',query:month})]:[];
  return {text:['📊 '+label,'',`💰 Kassiert im Monat · ${totals?.collected||0}`,'',
    `Fällig im Monat · ${due}`,`🟢 Bezahlt · ${totals?.paid||0}`,`🔴 Offen · ${totals?.unpaid||0}`,
    `⚪ Unbekannt · ${totals?.unknown||0}`,
    due?'█'.repeat(Math.round(percent/10))+'░'.repeat(10-Math.round(percent/10))+' '+percent+' % der Fälligkeiten bezahlt':'',
    '',`🔄 Verlängerungen · ${count('customer.renew')}`,`➕ Neue Kunden · ${count('customer.create')}`,
    ...(month===data.as_of.slice(0,7)?['⏳ Ablauf in den nächsten 7 Tagen · '+soon.length]:[])].join('\n'),
    rows:[[...row,button('Nach Kassierer',{kind:'report',month,cashiers:true})],[
      button('‹ Vormonat',{kind:'report',month:step(-1)}),button('Folgemonat ›',{kind:'report',month:step(1)})],[menuButton()]]};
}
