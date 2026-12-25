import {test,before,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {all,get,run} from '../lib/db';
import {createCustomer,customer,everyCustomer,updateCustomer} from '../lib/customers';
import {addMonths,today} from '../lib/domain';
import {telegramSettings} from '../lib/telegram-settings';
import {defaults,loadLink,type Transport} from '../lib/telegram-control';
import {pollTelegram} from '../lib/telegram-poller';
import {saveSettings,schedulerTick,sendTelegram,settings as notificationSettings,telegramPreview} from '../lib/messages';

const admin={subject:'owner',role:'admin' as const,name:'Demo',username:'demo',csrf:'test',authenticated_at:Date.now()};
const sender={id:12345,is_bot:false},chat={id:12345,type:'private'};
type Output={chat_id:string;text:string;reply_markup?:{inline_keyboard:{text:string;callback_data?:string;url?:string}[][]}};
let sequence=0;
const sent:Output[]=[];
function last(){return sent.at(-1)!;}
function find(label:string,screen=last()){
  const data=screen.reply_markup?.inline_keyboard.flat().find(b=>b.text.includes(label))?.callback_data;
  assert.ok(data,JSON.stringify(screen));assert.ok(data.length<=64);
  return data;
}
const transport:Transport=async(url,init)=>{
  assert.ok(url.startsWith('https://api.telegram.org/bot111:fixture/'));
  if(url.endsWith('/sendMessage')){
    const output=JSON.parse(String(init.body)) as Output;
    assert.equal(output.chat_id,'12345');
    sent.push(output);
  }
  return Response.json({ok:true,result:true});
};
async function settings(action:string,extra:object={}){
  const version=(await loadLink())?.version||0;
  return telegramSettings(new Request('https://fixture.invalid/api/v1/settings/telegram-control',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version,action,...extra}),
  }),admin,transport);
}
function callback(data:string){
  return {callback_query:{data,id:String(sequence),from:sender,message:{chat}}};
}
async function poll(payload:object,id=++sequence){
  const wait=await pollTelegram(async(url,init)=>url.endsWith('getUpdates')?
    Response.json({ok:true,result:[{update_id:id,...payload}]}):transport(url,init));
  assert.equal(wait,100);
  return last();
}
const msg=(text:string,extra:object={})=>poll({message:{chat,from:sender,text,date:Math.floor(Date.now()/1000),...extra}});
const tap=(label:string)=>poll(callback(find(label)));
async function link(){
  await settings('pair');
  const pair=find('Verknüpfung bestätigen');
  await poll(callback(pair));
  assert.equal((await loadLink())!.state,'active');
}
const create=(name='Kunde',start=today())=>createCustomer({name,mac_address:'02:10:20:30:40:50',provider:'Art',assignee:'Marko',
  package_months:1,service_start:start,payment_status:'Bezahlt'},admin.subject);

before(async()=>{
  delete process.env.DATABASE_URL;
  process.env.DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'kr-telegram-')),'test.sqlite');
  process.env.SESSION_ENCRYPTION_KEY='fc'.repeat(32);
  process.env.TELEGRAM_BOT_TOKEN='111:fixture';
  process.env.TELEGRAM_CHAT_ID='12345';
  process.env.APP_URL='https://example.invalid';
  await run("INSERT INTO principals(subject,username,name,role) VALUES('owner','demo','Demo','admin'),('cash','cash','Anna','cashier')");
});
beforeEach(async()=>{
  await run('DELETE FROM telegram_control');
  await run('DELETE FROM telegram_actions');
  await run('DELETE FROM rate_limits');
  await run('DELETE FROM deliveries');
  await run('DELETE FROM customers');
  await run("UPDATE principals SET active=1,not_before=0 WHERE subject='owner'");
  sent.length=0;
});

test('Nur der verknüpfte Hauptnutzer im privaten Chat, kein Empfang ohne Freigabe oder nach Kontosperre',async()=>{
  let called=false;
  const unexpected=async()=>{called=true;return Response.json({});};
  await pollTelegram(unexpected);assert.equal(called,false);
  await settings('pair');
  const code=find('Verknüpfung bestätigen');
  await msg('/report');
  const forwarded=callback(code);
  forwarded.callback_query.from={...sender,id:2020};
  await poll(forwarded);
  assert.equal((await loadLink())!.state,'pending');
  await poll(callback(code));
  assert.equal((await loadLink())!.state,'active');
  await msg('/report',{chat:{...chat,type:'group'}});
  await msg('/neu',{forward_origin:{type:'user'}});
  await msg('/neu',{from:{...sender,id:2020}});
  await msg('/neu',{chat:{...chat,id:456}});
  await msg('/neu',{date:1});
  assert.equal(sent.length,2);
  assert.match((await msg('/neu')).text,/gesperrt/);
  await run("UPDATE principals SET active=0 WHERE subject='owner'");
  await pollTelegram(unexpected);assert.equal(called,false);
  await run("UPDATE principals SET active=1,not_before=? WHERE subject='owner'",Math.floor(Date.now()/1000)+1);
  await pollTelegram(unexpected);assert.equal(called,false);
});

test('Exakte Suche, gemeinsame MAC, Vorschau, Verlängerung und Einmalbestätigung bis zur Zahlung',async()=>{
  await link();
  const c=await create('Erste Person');
  await create('Zweite Person');
  for(const key of ['02:10:20:30:40:50','021020304050','02-10-20-30-40-50']){
    assert.match((await msg(key)).text,/Mehrere Treffer/);
  }
  assert.match((await tap(c.customer_number)).text,/Erste Person/);
  assert.match((await msg(c.customer_number+' - '+c.mac_address)).text,/Erste Person/);
  assert.match((await msg(c.customer_number+' +12')).text,/gesperrt/);
  await settings('grant');
  await msg(c.customer_number+' +12');
  await tap('Unbezahlt');
  const confirm=find('Verlängerung bestätigen');
  assert.equal((await customer(c.id)).version,c.version);
  const event=callback(confirm),id=++sequence;
  await Promise.all([poll(event,id),poll(event,id)]);
  await poll(event);
  const extended=await customer(c.id);
  assert.equal(extended.version,c.version+1);
  assert.equal(extended.service_end,addMonths(c.service_end!,12));
  assert.equal(extended.payment_status,'Unbezahlt');
  await msg(c.customer_number+' bezahlt');
  assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
  await tap('Bezahlt bestätigen');
  assert.equal((await customer(c.id)).payment_status,'Bezahlt');
  assert.match((await msg(c.customer_number+' historie')).text,/Bezahlt am/);
  await msg(c.customer_number+' offen');
  await tap('Unbezahlt bestätigen');
  assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
  assert.equal((await all('SELECT * FROM periods WHERE customer_id=?',c.id)).length,2);
  assert.equal((await all("SELECT * FROM audit_log WHERE entity=? AND actor='owner' AND action='telegram.control.renew'",String(c.id))).length,1);
});

test('Veraltete Daten, abgelaufene Vorschau, Rechte, Sperre und Abbruch verhindern Buchungen',async()=>{
  await link();await settings('grant');
  const c=await create();
  const ask=async()=>{await msg(c.customer_number+' offen');return find('Unbezahlt bestätigen');};
  const first=await ask();
  await updateCustomer(c.id,{comment:'extern'},c.version,'owner');
  assert.match((await poll(callback(first))).text,/geändert/);
  const expired=await ask();
  await run('UPDATE telegram_actions SET expires=0');
  await poll(callback(expired));
  const cancelled=await ask();await msg('/abbrechen');await poll(callback(cancelled));
  const locked=await ask();await settings('lock');await poll(callback(locked));
  await settings('save',{permissions:{...defaults,timed:false,payment:false,report:false}});
  assert.match((await msg(c.customer_number+' offen')).text,/gesperrt/);
  assert.match((await msg('/report')).text,/gesperrt/);
  assert.equal((await customer(c.id)).payment_status,'Bezahlt');
  await msg('/sperren');assert.equal(await loadLink(),undefined);
});

test('Neuanlage mit Eingabeprüfung, Korrektur, Kassierer und geschütztem Entwurf',async()=>{
  await link();await settings('grant');
  await msg('/neu');await msg('Fiktiver Neukunde');
  assert.match((await msg('falsche MAC')).text,/zwölf/);
  await msg('021020304051');await tap('Art');await tap('Marko');await tap('12 M');await tap('Heute');
  await msg('+12025550115');await tap('Anna');await tap('Unbezahlt');
  assert.match(last().text,/Anlage|Kundenanlage/);
  assert.doesNotMatch(JSON.stringify(await all('SELECT * FROM telegram_actions')),/Fiktiver|12025550115/);
  await tap('Korrigieren');await tap('Paket');await tap('6 M');
  assert.match(last().text,/6 Monate/);
  assert.equal((await everyCustomer()).length,0);
  const save=find('Kunden anlegen');
  await poll(callback(save));await poll(callback(save));
  const customers=await everyCustomer();
  assert.equal(customers.length,1);const c=customers[0];
  assert.equal(c.package_months,6);assert.equal(c.cashier_subject,'cash');
  assert.equal(c.phone,'+12025550115');assert.equal(c.mac_address,'02:10:20:30:40:51');
  assert.equal(c.payment_status,'Unbezahlt');
  assert.match((await msg('/offen')).text,/Aktuell unbezahlt/);
  await msg('/report');assert.match(last().text,/Kassiert im Monat/);
  await tap('Nach Kassierer');await tap('Zum Monatsreport');
  const month=last().text;await tap('Vormonat');assert.notEqual(last().text,month);
  await tap('Folgemonat');assert.equal(last().text,month);
});

test('Tagesbericht bleibt auch bei aktiver Steuerung eine Textnachricht mit den drei Ablaufgruppen',async()=>{
  await link();await settings('grant');
  const upcoming=await create('Anna & Max','2028-01-17');
  const current=await create('Mia','2028-01-10');
  const expired=await create('Leo','2028-01-09');
  await create('Später','2028-01-18');
  await run('UPDATE integration_settings SET telegram_enabled=1,upcoming_days=7');
  const now=new Date('2028-02-10T08:00:00Z');
  const expected=[
    'Kundenraum · 10.02.2028','',
    '📅 Läuft demnächst ab (1)',upcoming.customer_number+' · Anna & Max · Art · 17.02.2028','',
    '⏰ Läuft heute ab (1)',current.customer_number+' · Mia · Art · 10.02.2028','',
    '🔴 Abgelaufen (1)',expired.customer_number+' · Leo · Art · 09.02.2028',
  ].join('\n');
  assert.equal(await telegramPreview('2028-02-10'),expected);
  const before=sent.length;
  const actions=await all('SELECT token FROM telegram_actions ORDER BY token');
  assert.equal((await sendTelegram(false,'scheduler',transport,'1',now)).status,'accepted');
  assert.equal(sent.length,before+1);
  assert.deepEqual(last(),{chat_id:'12345',text:expected+'\n',disable_web_page_preview:true});
  assert.deepEqual(await all('SELECT token FROM telegram_actions ORDER BY token'),actions);
  await settings('disconnect');
  assert.equal((await sendTelegram(false,'scheduler',transport,'2',now)).status,'accepted');
  assert.deepEqual(last(),sent[before]);
  assert.equal((await get<{n:number}>('SELECT COUNT(*) AS n FROM telegram_actions'))!.n,0);
});

test('Die Ablauflisten bleiben über das manuell geöffnete Menü erreichbar',async()=>{
  await link();
  await msg('/start');
  assert.match((await tap('Demnächst')).text,/Nächste Abläufe/);
  await tap('Menü');
  assert.match((await tap('Heute')).text,/Heute ablaufend/);
  await tap('Menü');
  assert.match((await tap('Abgelaufen')).text,/Abgelaufen/);
});

test('Der Hauptbot beachtet die selbst gewählte Versandzeit und sendet ohne zweite Zeit nur einmal',async t=>{
  const {last_telegram_date,...config}=await notificationSettings();
  void last_telegram_date;
  await saveSettings({...config,telegram_enabled:true,telegram_hour:10,telegram_minute:37,telegram_second_time:null},'owner');
  await create('Tagesmeldung','2028-01-10');
  // 09:00 in Vienna is still before the selected 10:37.
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2028-02-10T08:00:00Z')});
  t.mock.method(globalThis,'fetch',transport);
  await schedulerTick();
  t.mock.timers.setTime(Date.parse('2028-02-10T09:36:59Z'));
  await schedulerTick();
  assert.equal(sent.length,0);
  t.mock.timers.setTime(Date.parse('2028-02-10T09:37:00Z'));
  await schedulerTick();
  assert.equal(sent.length,1);
  assert.match(last().text,/Tagesmeldung/);
  assert.equal(last().reply_markup,undefined);
  t.mock.timers.setTime(Date.parse('2028-02-10T20:00:00Z'));
  await schedulerTick();
  assert.equal(sent.length,1);
});

test('Verbindung erlischt bei Tokenwechsel, abgelaufener Anfrage und überholter Administratoranmeldung',async()=>{
  const request=new Request('https://fixture.invalid/api/v1/settings/telegram-control',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'pair',version:0}),
  });
  await assert.rejects(telegramSettings(request,{...admin,authenticated_at:1},transport),/erneut/);
  await settings('pair');
  const confirm=find('Verknüpfung bestätigen');
  await run('UPDATE telegram_control SET started=?',Date.now()-301000);
  let requests=0;
  const count=async()=>{requests++;return Response.json({ok:true,result:[callback(confirm)]});};
  await pollTelegram(count);
  assert.equal(requests,0);
  await settings('disconnect');
  await link();
  process.env.TELEGRAM_BOT_TOKEN='123:changed';
  try{await pollTelegram(count);assert.equal(requests,0);}
  finally{process.env.TELEGRAM_BOT_TOKEN='111:fixture';}
  await pollTelegram(async()=>Response.json({ok:false},{status:409}));
  assert.equal((await loadLink())!.problem,'conflict');
});

test('Nur eine aktive Freigabe erlaubt den letzten Schreibschritt, auch bei dauerhaft freigegebenen Befehlen bleibt die Bestätigung Pflicht',async()=>{
  await link();await settings('grant');
  const c=await create();
  await msg(c.customer_number+' offen');
  await run('UPDATE telegram_control SET write_until=1');
  assert.match((await tap('Unbezahlt bestätigen')).text,/gesperrt/);
  await settings('save',{permissions:{...defaults,timed:false}});
  await msg(c.customer_number+' offen');
  assert.equal((await customer(c.id)).payment_status,'Bezahlt');
  await tap('Unbezahlt bestätigen');
  assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
});

test('PostgreSQL verarbeitet die Verknüpfung, Freigabe und Kundenänderung in der richtigen Reihenfolge', {timeout:60000},async()=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {migrate,withPostgresClient}=await import('../lib/db');
  const pg=new PGlite();
  try{
    await withPostgresClient({query:async(sql,values)=>{
      const result=!values?.length&&sql.split(';').filter(s=>s.trim()).length>1?
        (await pg.exec(sql)).at(-1)!:await pg.query(sql,values);
      return {rows:result.rows as Record<string,unknown>[],rowCount:result.affectedRows};
    }},async()=>{
      await migrate();
      await run("INSERT INTO principals(subject,username,name,role) VALUES('owner','demo','Demo','admin')");
      await link();
      await settings('grant');
      const c=await create('PostgreSQL');
      await msg(c.customer_number+' offen');
      await tap('Unbezahlt bestätigen');
      assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
      assert.match((await msg('/report')).text,/Neue Kunden · 1/);
      await settings('disconnect');
      assert.equal(await loadLink(),undefined);
    });
  }finally{await pg.close();}
});
