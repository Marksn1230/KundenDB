import {audit,run} from './db';
import {customer,everyCustomer,renewCustomer,setPayment} from './customers';
import {packages,renewalPreview,today,type Customer} from './domain';
import {button,cancel,disconnect,ref,rights,webLink,type Action,type Link,type Rights,type Screen} from './telegram-control';
import {newCustomer} from './telegram-new-customer';
import {date,history,listCustomers,matches,menuButton,report,short} from './telegram-reports';

const blocked:Screen={text:'Diese Funktion ist in der Telegram-Steuerung gesperrt.',rows:[[menuButton()]]};
const locked=(link:Link):Screen=>({
  text:'🔒 Schreiben ist gesperrt. Bitte in Kundenraum unter Einstellungen → Telegram-Steuerung für 15 Minuten freigeben. Danach den Vorgang erneut starten.',
  rows:[webLink(link,'/einstellungen?tab=telegram-control','Freigabe öffnen'),[menuButton()]],
});
const identify=(c:Customer)=>[`👤 ${short(c.name,160)} · ${c.customer_number}`,
  (c.mac_mode==='identifier'?'Kennung':'MAC')+' · '+(c.mac_address||'–')].join('\n');

function menu(flags:Rights):Screen {
  const hints=flags.search?['Sende eine Kundennummer oder MAC-Adresse.',
    ...(flags.renew?['K14215 +12  ·  Verlängerung']:[]),
    ...(flags.payment?['K14215 bezahlt  ·  Zahlung','K14215 offen  ·  Wieder öffnen']:[]),
    'K14215 historie  ·  Zeiträume','/heute  ·  Heute ablaufend','/offen  ·  Unbezahlte Konten']:[];
  return {text:['🏠 Kundenraum','',...hints,...(flags.create?['/neu  ·  Kunde anlegen']:[]),
    ...(flags.report?['/report  ·  Monatsreport']:[]),'/abbrechen  ·  Vorgang verwerfen','/sperren  ·  Verbindung trennen'].join('\n'),
    rows:[flags.search?[button('⏰ Heute',{kind:'list',list:'today'}),button('🔴 Offen',{kind:'list',list:'open'})]:[],
      flags.search?[button('📅 Demnächst',{kind:'list',list:'upcoming'}),button('🔴 Abgelaufen',{kind:'list',list:'expired'})]:[],
      flags.create?[button('➕ Neuer Kunde',{kind:'form',step:'name',data:{}})]:[],
      flags.report?[button('📊 Monatsreport',{kind:'report',month:today().slice(0,7)})]:[]]};
}

function details(link:Link,c:Customer,f:Rights,header=''):Screen {
  const key=ref(c);
  const rows=[
    f.renew?[button('🔄 Verlängern',{kind:'renew',ref:key})]:[],
    f.payment?[button(c.payment_status==='Bezahlt'?'🔴 Wieder öffnen':'💰 Als bezahlt markieren',
      {kind:'pay',ref:key,status:c.payment_status==='Bezahlt'?'Unbezahlt':'Bezahlt'})]:[],
    [button('📜 Historie',{kind:'history',ref:key}),button('Nächster Kunde',{kind:'prompt'})],
    webLink(link,'/kunden/'+c.id,'In Kundenraum öffnen'),[menuButton()],
  ];
  const status=c.service_end?(c.service_end>=today()?'🟢 Aktiv':'🔴 Abgelaufen'):'Ohne Serviceende';
  const text=[identify(c),`${c.provider||'–'} · ${c.package_months||'–'} Monate`,
    '📅 Bis '+date(c.service_end)+' · '+status,'Zahlung · '+c.payment_status].join('\n');
  return {text:header?header+'\n\n'+text:text,rows};
}

async function parse(text:string,flags:Rights):Promise<Action|Screen>{
  const command=text.toLowerCase().replace(/@[a-z0-9_]+$/,'');
  if (['/start','/hilfe','/menu','/menü','/help'].includes(command)) return {kind:'menu'};
  if (command==='/sperren')return {kind:'stop'};
  if (['/abbrechen','/cancel'].includes(command))return {kind:'cancel'};
  if (command==='/report') return {kind:'report',month:today().slice(0,7)};
  if (command==='/neu') return {kind:'form',step:'name',data:{}};
  if (!flags.search)return blocked;
  if (command==='/heute'||command==='/offen') return {kind:'list',list:command==='/heute'?'today':'open'};
  if (text.startsWith('/'))return menu(flags);
  const parts=text.match(/^(.+?)\s+(\+\d+|bezahlt|offen|historie)$/i);
  const query=(parts?.[1]||text).trim(),suffix=parts?.[2].toLowerCase();
  const candidates=(await everyCustomer()).filter(c=>matches(c,query));
  if (!candidates.length) return {text:'Kein eindeutiger Eintrag unter dieser Kundennummer, MAC-Adresse oder Kennung gefunden.',rows:[[menuButton()]]};
  if (candidates.length>1) return listCustomers({kind:'list',list:'search',query},candidates);
  const key=ref(candidates[0]);
  if(suffix?.startsWith('+'))return {kind:'renew',ref:key,months:Number(suffix.slice(1))};
  if(suffix==='bezahlt'||suffix==='offen')return {kind:'pay',ref:key,status:suffix==='bezahlt'?'Bezahlt':'Unbezahlt'};
  return {kind:suffix==='historie'?'history':'view',ref:key};
}

export async function dialog(link:Link,action?:Action,text?:string):Promise<Screen|undefined>{
  const flags=rights(link);
  if(link.state==='pending') {
    if(action?.kind==='stop') {await disconnect(link.owner);return {text:'Verknüpfung abgelehnt.'};}
    if(action?.kind!=='pair')return;
    link.started=Date.now();
    link.state='active';
    await run("UPDATE telegram_control SET state='active',version=version+1,started=?,last_poll=?,problem='' WHERE id=1",link.started,link.started);
    await audit(link.owner,'telegram.control.connected','telegram',{});
    const result=menu(flags);
    return {...result,text:'✅ Dein privater Chat ist verknüpft.\nSchreibzugriffe sind zunächst gesperrt.\n\n'+result.text};
  }
  if (!action&&text) {
    const result=await parse(text,flags);
    if('text' in result)return result;
    action=result;
  }
  if (!action||action.kind==='pair')return {text:'Diese Auswahl ist abgelaufen oder bereits verwendet. Bitte erneut starten.',rows:[[menuButton()]]};
  if (action.kind==='stop'){
    await disconnect(link.owner);
    return {text:'🔒 Telegram-Steuerung getrennt. Tagesberichte und Zahlungsbenachrichtigungen bleiben unverändert.'};
  }
  if(action.kind==='cancel'){
    await run('DELETE FROM telegram_actions WHERE dialog<>2');
    return {text:'Abgebrochen. Keine Änderung gespeichert.',rows:[[menuButton()]]};
  }
  if(action.kind==='menu')return menu(flags);
  if(action.kind==='report')return flags.report?report(action,flags):blocked;
  const writable=!flags.timed||link.write_until>Date.now();
  if (action.kind==='form') {
    if (!flags.create)return blocked;
    if (!writable)return locked(link);
    return newCustomer(link,action,flags.payment);
  }
  if(!flags.search)return blocked;
  if(action.kind==='list')return action.list==='month'&&!flags.report?blocked:listCustomers(action);
  if(!('ref' in action))return {text:'Bitte Kundennummer, MAC-Adresse oder Kennung senden.'};
  const c=await customer(action.ref.id);
  if(action.kind==='view')return details(link,c,flags);
  if(action.kind==='history')return history(c,action.page);
  if (c.version!==action.ref.version||c.period_id!==action.ref.period_id) {
    return details(link,c,flags,'⚠️ Das Konto hat sich geändert. Bitte erneut prüfen.');
  }
  if(action.kind==='pay'){
    if(!flags.payment)return blocked;
    if(c.payment_status===action.status)return details(link,c,flags,'Der gewünschte Status ist bereits gesetzt.');
    if(!writable)return locked(link);
    if(action.confirm&&action.day!==today())return details(link,c,flags,'Der Buchungstag hat sich geändert. Bitte nochmals prüfen.');
    if(!action.confirm)return {text:['💰 Zahlung prüfen','',identify(c),date(c.service_start)+' → '+date(c.service_end),
      c.payment_status+' → '+action.status,action.status==='Bezahlt'?'Zahlungsdatum · '+date(today()):'Das bisherige Zahlungsdatum wird entfernt.'].join('\n'),
      rows:[[button('✅ '+action.status+' bestätigen',{...action,confirm:true,day:today()})],cancel()]};
    const result=await setPayment(c.id,c.period_id,action.status,c.version,link.owner);
    await audit(link.owner,'telegram.control.payment',String(c.id),{period:c.period_id,status:action.status});
    return details(link,result,flags,'✅ Zahlung aktualisiert');
  }
  if(action.kind!=='renew'||!flags.renew)return blocked;
  if(!writable)return locked(link);
  const months=packages.find(n=>n===action.months);
  if(!months){
    const choices=packages.map(n=>button(n+(n===1?' Monat':' Monate'),{kind:'renew',ref:ref(c),months:n}));
    return {text:'🔄 Paket wählen\n\n'+identify(c)+'\nBisheriges Ende · '+date(c.service_end),
      rows:[choices.slice(0,2),choices.slice(2),cancel()]};
  }
  const next=renewalPreview(c,undefined,months);
  const summary=['🔄 Verlängerung prüfen','',identify(c),'Bisheriges Ende · '+date(c.service_end),
    `${months} ${months===1?'Monat':'Monate'} · ${date(next.service_start)} → ${date(next.service_end)}`,'Fällig am '+date(next.due_date)].join('\n');
  if(!action.payment)return {text:summary+'\n\nZahlungsstatus für den neuen Zeitraum wählen.',
    rows:[[button('🔴 Unbezahlt',{...action,payment:'unpaid'})],
      [button('Status übernehmen · '+c.payment_status,{...action,payment:'keep'})],cancel()]};
  if(!action.confirm)return {text:summary+'\nNeuer Status · '+(action.payment==='keep'?c.payment_status:'Unbezahlt'),
    rows:[[button('✅ Verlängerung bestätigen',{...action,confirm:true,start:next.service_start})],cancel()]};
  if(action.start!==next.service_start)return {text:'Der Servicebeginn hat sich geändert. Bitte erneut starten.',rows:[[menuButton()]]};
  const result=await renewCustomer(c.id,c.version,months,next.service_start,action.payment,link.owner);
  await audit(link.owner,'telegram.control.renew',String(c.id),{previous:c.period_id,period:result.period_id,months});
  return details(link,result,flags,'✅ Erfolgreich verlängert');
}
