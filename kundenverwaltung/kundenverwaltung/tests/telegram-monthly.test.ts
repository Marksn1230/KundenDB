import {before,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parse} from 'csv-parse/sync';
import {all,run,transaction} from '../lib/db';
import {createCustomer,renewCustomer,reports,setPayment} from '../lib/customers';
import {monthlySlot,type MonthlyDay} from '../lib/telegram-schedule';
import {monthlyUnpaidReport} from '../lib/monthly-unpaid';
import {nextMonthlyTelegramExecution,saveSettings,schedulerTick,sendMonthlyTelegram,settings} from '../lib/messages';

before(async()=>{
  delete process.env.DATABASE_URL;
  process.env.DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'kundenraum-month-')),'db.sqlite');
  process.env.TELEGRAM_BOT_TOKEN='123:fixture';
  process.env.TELEGRAM_CHAT_ID='987654';
  await run("INSERT INTO principals(subject,username,name,role) VALUES('cash','cash','Anna Müller','cashier')");
});

const plan={telegram_hour:8,telegram_minute:15,telegram_second_time:'18:00',telegram_enabled:true};
async function configure(day:MonthlyDay|null,enabled=true) {
  const {last_telegram_date,...body}=await settings();
  void last_telegram_date;
  return saveSettings({...body,...plan,telegram_enabled:enabled,telegram_monthly_day:day},'admin');
}

test('Versandtag in Wien berücksichtigt Monatslänge, Schaltjahr, Jahreswechsel und Zeitumstellung',()=>{
  const slot=(day:MonthlyDay,now:string,hour=8)=>monthlySlot({...plan,telegram_hour:hour,telegram_monthly_day:day},new Date(now))!;
  for(const end of ['2027-02-28','2028-02-29','2028-04-30','2028-12-31']){
    const d=slot('last',end+'T10:00:00Z');
    assert.equal(d.date,end);
    assert.ok(d.due);
  }
  assert.equal(slot('last','2028-02-28T15:00:00Z').due,false);
  assert.equal(slot('1','2027-12-31T23:15:00Z',0).key,'tg:monthly_unpaid:2028-01');
  assert.equal(slot('1','2027-12-31T23:15:00Z',0).due,true);
  assert.equal(slot('15','2028-07-15T06:14:00Z').due,false);
  assert.equal(slot('15','2028-07-15T06:15:00Z').due,true);
  assert.equal(slot('15','2028-07-16T06:15:00Z').due,false);
  assert.equal(slot('last','2024-03-31T01:00:00Z',2).due,true);
  assert.equal(slot('last','2021-10-31T00:15:00Z',2).key,slot('last','2021-10-31T01:15:00Z',2).key);
});

test('Opt-in, Validierung, Versionsschutz und alte Einstellungsclients',async()=>{
  assert.equal((await settings()).telegram_monthly_day,null);
  const saved=await configure('last');
  const {last_telegram_date,telegram_monthly_day,...legacy}=saved;
  void last_telegram_date;
  assert.equal(telegram_monthly_day,'last');
  await assert.rejects(saveSettings({...legacy,telegram_monthly_day:'31'},'admin'));
  assert.equal((await saveSettings(legacy,'admin')).telegram_monthly_day,'last');
  await assert.rejects(saveSettings({...legacy,telegram_monthly_day:'1'},'admin'),/inzwischen/);
  const off=await configure(null);
  assert.equal(await nextMonthlyTelegramExecution(off),null);
  const paused=await configure('15',false);
  assert.equal(await nextMonthlyTelegramExecution(paused),null);
  const enabled=await configure('15');
  assert.deepEqual(await nextMonthlyTelegramExecution(enabled,new Date('2027-12-16T23:00:00Z')),{date:'2028-01-15',time:'08:15'});
});

test('CSV stimmt mit dem Monatsreport überein, zeigt alte Pakete und trennt Kunden und Zeiträume',async()=>{
  const base={mac_address:'02:AB:55:55:01:02',provider:'Art',assignee:'Marko',package_months:1,
    payment_status:'Unbezahlt',cashier_subject:'cash',comment:'nicht exportieren',phone:'+436641234501'};
  const create=(name:string,start:string|null,status='Unbezahlt')=>
    createCustomer({...base,name,service_start:start,payment_status:status},'admin',!start);
  const historical=await create('Müller; "GmbH"','2028-01-31');
  await transaction(()=>renewCustomer(historical.id,historical.version,12,'2028-02-29','unpaid','admin'));
  const early=await create('=1+2','2028-01-01');
  await create('Vormonat','2027-12-31');
  await create('Folgender Monat','2028-02-01');
  await create('Undatiert',null);
  await create('Unklar','2028-01-02','Unbekannt');
  await create('Bezahlt','2028-01-01','Bezahlt');
  const now=new Date('2028-01-31T23:45:00Z');
  const report=await monthlyUnpaidReport(now);
  assert.equal(report.filename,'Kundenraum-Unbezahlt-2028-02.csv');
  assert.equal(report.periodCount,2);
  assert.equal(report.customerCount,2);
  assert.equal(report.periodCount,(await reports(new URLSearchParams())).unpaid.filter(p=>p.due_month===report.month).length);
  assert.match(report.caption,/Februar 2028/);
  assert.match(report.caption,/01\.02\.2028 · 00:45/);
  const csv=Buffer.from(await report.file.arrayBuffer());
  assert.equal(csv.subarray(0,3).toString('hex'),'efbbbf');
  assert.equal(csv.toString().split('\r\n').length,4);
  assert.doesNotMatch(csv.toString(),/nicht exportieren|Vormonat|Undatiert|Folgender Monat|Unklar/);
  const rows=parse(csv,{bom:true,columns:true,delimiter:';'}) as Record<string,string>[];
  assert.equal(rows[0].Name,"'=1+2");
  assert.equal(rows[0]['Fällig am'],'01.02.2028');
  assert.equal(rows[1].Name,'Müller; "GmbH"');
  assert.equal(rows[1].Kundennummer,historical.customer_number);
  assert.equal(rows[1].Kassierer,'Anna Müller');
  assert.equal(rows[1].Paket,'1 Monat');
  assert.equal(rows[1].Zeitraum,'Früher');
  assert.equal(rows[1]['Fällig am'],'29.02.2028');
  assert.equal(rows[1].Serviceende,'29.02.2028');
  await transaction(()=>setPayment(early.id,early.period_id,'Bezahlt',early.version,'admin'));
  assert.equal((await monthlyUnpaidReport(now)).periodCount,1);
});

test('Zwei Fälligkeiten desselben Kunden bleiben als zwei Zeilen erkennbar',async()=>{
  const customer=await createCustomer({name:'Kurzer Service',mac_address:'02:AB:55:55:02:12',provider:'2GO',
    assignee:'Marko',package_months:1,payment_status:'Unbezahlt',service_start:'2029-04-02',service_end:'2029-04-15'},'admin');
  await transaction(()=>renewCustomer(customer.id,customer.version,6,'2029-04-15','unpaid','admin'));
  const r=await monthlyUnpaidReport(new Date('2029-05-01T10:00:00Z'));
  assert.equal(r.customerCount,1);
  assert.equal(r.periodCount,2);
  assert.match(r.caption,/1 Kunde · 2 unbezahlte Zeiträume/);
  assert.equal((await r.file.text()).split(customer.customer_number).length,3);
});

test('Nur der private Hauptbot erhält ein Dokument, auch bei parallelen Workern und geändertem Tag',async()=>{
  const now=new Date('2028-02-15T09:30:00Z');
  const calls:{url:string;form:FormData}[]=[];
  const transport=async(url:string,init:RequestInit)=>{
    calls.push({url,form:await new Request(url,init).formData()});
    return Response.json({ok:true});
  };
  await configure(null);
  await sendMonthlyTelegram(now,transport);
  await configure('15',false);
  await sendMonthlyTelegram(now,transport);
  const enabled=await configure('15');
  process.env.TELEGRAM_CHAT_ID='-12345';
  await sendMonthlyTelegram(now,transport);
  process.env.TELEGRAM_CHAT_ID='987654';
  assert.equal(calls.length,0);
  const sent=await Promise.all([sendMonthlyTelegram(now,transport),sendMonthlyTelegram(now,transport)]);
  assert.deepEqual(sent.map(r=>r.status).sort(),['accepted','skipped']);
  assert.deepEqual(await nextMonthlyTelegramExecution(enabled,now),{date:'2028-03-15',time:'08:15'});
  await configure('last');
  await sendMonthlyTelegram(new Date('2028-02-29T18:00:00Z'),transport);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.telegram.org/bot123:fixture/sendDocument');
  const {form}=calls[0];
  assert.equal(form.get('chat_id'),'987654');
  const file=form.get('document') as File;
  assert.equal(file.name,'Kundenraum-Unbezahlt-2028-02.csv');
  assert.match(file.type,/^text\/csv/);
  assert.deepEqual(await file.arrayBuffer(),await (await monthlyUnpaidReport(now)).file.arrayBuffer());
  const log=await all("SELECT * FROM deliveries WHERE notification_kind='monthly_unpaid'");
  assert.equal(log.length,1);
  assert.equal(log[0].status,'accepted');
  assert.doesNotMatch(JSON.stringify(log),/Müller|fixture|987654/);
});

test('Leere Monate liefern eine Kopfzeile, unklare Antworten werden nicht erneut gesendet',async()=>{
  await configure('1');
  const now=new Date('2030-01-01T10:00:00Z');
  const report=await monthlyUnpaidReport(now);
  assert.equal(report.periodCount,0);
  assert.match(report.caption,/Keine unbezahlten/);
  assert.equal((await report.file.text()).trim().split('\r\n').length,1);
  let count=0;
  const timeout=async()=>{count++;throw Error('Timeout')};
  assert.equal((await sendMonthlyTelegram(now,timeout)).status,'unknown');
  assert.equal((await sendMonthlyTelegram(now,timeout)).status,'skipped');
  assert.equal(count,1);
  const rejected=async()=>Response.json({ok:false},{status:403});
  assert.equal((await sendMonthlyTelegram(new Date('2030-02-01T12:00:00Z'),rejected)).status,'failed');
});

test('Der reguläre Worker versendet zusätzlich zu beiden Tagesberichten nur eine Monatsdatei',async t=>{
  await configure('15');
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2030-04-15T17:00:00Z')});
  const methods:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    methods.push(url.split('/').at(-1)!);
    return Response.json({ok:true});
  });
  await schedulerTick();
  await schedulerTick();
  assert.equal(methods.filter(m=>m==='sendMessage').length,2);
  assert.equal(methods.filter(m=>m==='sendDocument').length,1);
});
