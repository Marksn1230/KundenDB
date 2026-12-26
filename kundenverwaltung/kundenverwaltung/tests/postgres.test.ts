import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {withPostgresClient,migrate,get,all,run,transaction,type SqlClient} from '../lib/db';
import {changeRound,createRound,removeRound} from '../lib/rounds';
import {stopFor} from '../lib/round';
import {createCustomer,customer,updateCustomer} from '../lib/customers';
import {monthlyUnpaidReport} from '../lib/monthly-unpaid';
import {makePreview,commitImport} from '../lib/imports';
import {previewBulk,commitBulk} from '../lib/bulk';
test('Frische PostgreSQL-Engine: Schema, Kalenderdaten, Import, Zahlungen und Freigabetransaktionen',{timeout:60000},async()=>{
 const engine=new PGlite();
 const client:SqlClient={query:async(sql,values)=>{if(!values?.length&&sql.split(';').filter(s=>s.trim()).length>1){const results=await engine.exec(sql);const last=results.at(-1);return{rows:(last?.rows||[]) as Record<string,unknown>[],rowCount:last?.affectedRows||0};}const result=await engine.query(sql,values);return{rows:result.rows as Record<string,unknown>[],rowCount:result.affectedRows||0};}};
 try{await withPostgresClient(client,async()=>{
   assert.equal((await migrate()).driver,'postgres');
   const c=await transaction(()=>createCustomer({name:'Postgres Fiktiv',mac_address:'Account.Case',mac_mode:'identifier',phone:'0676 1234567',provider:'Art',assignee:'Marko',package_months:1,service_start:'2026-01-31',payment_status:'Unbezahlt'},'postgres-test'));
   assert.equal(c.service_end,'2026-02-28');assert.equal(c.phone,'+436761234567');assert.equal(c.mac_address,'Account.Case');
   const user={name:'Test',subject:'round-pg',role:'employee' as const,username:'round-pg'};
   await run("INSERT INTO principals(subject,username,name,role) VALUES('round-pg','round-pg','Test','employee')");
   const plan={name:'Testrunde',date:'2026-03-10',time:'16:00',start:'Wien',mode:'auto',end:'',deadline:'',minutes:5,
     stops:[{...stopFor(c),address:'Teststraße 15, 1010 Wien'}]};
   const saved=await createRound(user,{plan,start:false});
   await changeRound(user,saved.id,{action:'start',revision:1});
   await changeRound(user,saved.id,{action:'visit',revision:2,id:c.id,version:c.version,result:'missed',comment:'Morgen wiederkommen'});
   await changeRound(user,saved.id,{action:'finish',revision:3});
   assert.equal((await get('SELECT revision FROM customer_rounds WHERE id=?',saved.id))?.revision,4);
   await removeRound(user,saved.id,{revision:4,confirm:true});
   assert.match((await customer(c.id)).comment,/^\d{2}\.\d{2}\.\d{4} · Runde „Testrunde“ · Morgen wiederkommen$/);
   const monthly=await monthlyUnpaidReport(new Date('2026-02-01T10:00:00Z'));
   assert.equal(monthly.periodCount,1);
   assert.match(await monthly.file.text(),/Postgres Fiktiv.*Account\.Case.*28\.02\.2026/);
   const p=await makePreview({rows:[{Name:c.name,MAC:c.mac_address,Ende:'31.03.2026'}],mapping:{Name:'name',MAC:'mac_address',Ende:'service_end'}},'postgres-test');assert.equal(p.counts.changed,1);
   await commitImport({preview_id:p.id,selection:[{index:0,payment:'keep'}]},'postgres-test');
   assert.equal((await all('SELECT * FROM periods WHERE customer_id=?',c.id)).length,2);
   const current=await customer(c.id),bulk=await previewBulk({action:'paid',customers:[{id:c.id,version:current.version}]},'postgres-test',false);assert.equal((await commitBulk({batch_id:bulk.id,confirm:true},'postgres-test',false)).successful,1);
   assert.equal((await customer(c.id)).payment_status,'Bezahlt');
   const before=(await customer(c.id)).version;
   await assert.rejects(()=>transaction(async()=>{await updateCustomer(c.id,{comment:'rollback'},before,'postgres-test');throw new Error('test rollback');}),/test rollback/);
   assert.equal((await customer(c.id)).version,before);assert.equal((await get<{count:number}>('SELECT COUNT(*)::int AS count FROM customers'))!.count,1);
 });}finally{await engine.close();}
});

test('Kontrollierte SQLite-v4-Übernahme nach PostgreSQL erhält Nummern, Zahlungen und Sequenzen',{timeout:60000},async()=>{
 const {mkdtempSync}=await import('node:fs'),{tmpdir}=await import('node:os'),path=await import('node:path');
 const {db}=await import('../lib/db'),{copySqliteToCurrent}=await import('../lib/migrate-sqlite');
 delete process.env.DATABASE_URL;process.env.DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'kundenraum-transfer-')),'source.sqlite');
 const source=await transaction(()=>createCustomer({name:'Transfer Fiktiv',mac_address:'Preserve.Case',mac_mode:'identifier',phone:'0676 1234567',service_end:'2027-04-30',payment_status:'Bezahlt'},'transfer-test',true));
 db().exec(`INSERT INTO principals(subject,username,name,role) VALUES('example','example','Demo','admin');
 INSERT INTO google_contacts(subject,data,pending,preview_hash,preview_until,busy_until) VALUES('example','encrypted','login','old',123,456);
 PRAGMA wal_checkpoint(FULL)`);
 const engine=new PGlite(),client:SqlClient={query:async(sql,values)=>{if(!values?.length&&sql.split(';').filter(s=>s.trim()).length>1){const r=await engine.exec(sql);return{rows:(r.at(-1)?.rows||[]) as Record<string,unknown>[],rowCount:r.at(-1)?.affectedRows||0};}const r=await engine.query(sql,values);return{rows:r.rows as Record<string,unknown>[],rowCount:r.affectedRows||0};}};
 try{await withPostgresClient(client,async()=>{
   await migrate();const counts=await copySqliteToCurrent(process.env.DATABASE_PATH!);assert.equal(counts.customers,1);
   const google=await get("SELECT data,pending,preview_hash,preview_until::int,busy_until::int FROM google_contacts WHERE subject='example'");
   assert.deepEqual(google,{data:'encrypted',pending:'',preview_hash:'',preview_until:0,busy_until:0});
   const copied=await customer(source.id);assert.equal(copied.customer_number,source.customer_number);assert.equal(copied.mac_address,'Preserve.Case');assert.equal(copied.payment_status,'Bezahlt');assert.equal(copied.service_end,'2027-04-30');assert.equal(copied.phone,'+436761234567');
   await assert.rejects(()=>copySqliteToCurrent(process.env.DATABASE_PATH!),/nicht leer/);
   const next=await transaction(()=>createCustomer({name:'Nach Transfer',mac_address:'After.Transfer',mac_mode:'identifier',service_end:'2027-05-31'},'transfer-test',true));assert.ok(next.id>source.id);assert.notEqual(next.customer_number,source.customer_number);
   assert.equal((await all('SELECT * FROM periods WHERE customer_id=?',source.id)).length,1);
 });}finally{await engine.close();}
});

test('PostgreSQL-Bestandsmigration erhält historische Fälligkeit, Rollen und Versandzeit; neue Felder bleiben unzugeordnet',async()=>{
 const {readFileSync}=await import('node:fs');const engine=new PGlite();
 const client:SqlClient={query:async(sql,values)=>{if(!values?.length&&sql.split(';').filter(s=>s.trim()).length>1){const r=await engine.exec(sql);return{rows:(r.at(-1)?.rows||[]) as Record<string,unknown>[],rowCount:r.at(-1)?.affectedRows||0};}const r=await engine.query(sql,values);return{rows:r.rows as Record<string,unknown>[],rowCount:r.affectedRows||0};}};
 try{await engine.exec(readFileSync('migrations/postgres/001_initial.sql','utf8'));await engine.exec(`CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY); INSERT INTO schema_migrations VALUES(1);
 INSERT INTO principals(subject,username,name,role) VALUES('old-admin','old','Historischer Admin','admin');
 INSERT INTO customers(customer_number,name,name_key,mac_address) VALUES('OLD123','Bestand','bestand','Old.Account');
 INSERT INTO periods(customer_id,service_start,service_end,package_months,payment_status,due_date) VALUES(1,'2026-01-31','2027-01-31',12,'Bezahlt','2026-02-10');
 INSERT INTO audit_log(actor,action,entity,changes,at) VALUES('old-admin','payment.update','1','{"period_id":1,"before":"Unbezahlt","after":"Bezahlt"}','2026-03-31T22:30:00Z');
 INSERT INTO web_sessions VALUES('old-session','old-admin','old-access',9999999999999,'old-csrf');
 UPDATE integration_settings SET telegram_hour=17;
 INSERT INTO deliveries(channel,dedupe_key,mode,status) VALUES('telegram','tg:2026-11-12','production','accepted');`);
 await withPostgresClient(client,async()=>{await migrate();const row=await customer(1);assert.equal(row.customer_number,'OLD123');assert.equal(row.due_date,'2026-02-10');assert.equal((await get('SELECT paid_on FROM periods WHERE id=1'))?.paid_on,'2026-04-01');assert.equal(row.payment_status,'Bezahlt');assert.equal(row.payment_method,null);assert.equal(row.cashier_subject,null);const s=await get('SELECT * FROM integration_settings WHERE id=1');assert.equal(s!.telegram_hour,17);assert.equal(s!.telegram_minute,0);assert.equal(s!.telegram_second_time,null);assert.equal(s!.telegram_monthly_day,null);assert.equal((await get("SELECT role FROM principals WHERE subject='old-admin'"))!.role,'admin');assert.equal((await all('SELECT * FROM web_sessions')).length,0);assert.ok(await get("SELECT id FROM deliveries WHERE dedupe_key='tg:2026-11-12:1'"));});
 }finally{await engine.close();}
});

test('PostgreSQL: neuer Kassierer-Bot migriert ausgeschaltet und speichert Zuweisungen im selben Commit',{timeout:60000},async()=>{
 const engine=new PGlite();const client:SqlClient={query:async(sql,values)=>{if(!values?.length&&sql.split(';').filter(s=>s.trim()).length>1){const r=await engine.exec(sql);return{rows:(r.at(-1)?.rows||[]) as Record<string,unknown>[],rowCount:r.at(-1)?.affectedRows||0};}const r=await engine.query(sql,values);return{rows:r.rows as Record<string,unknown>[],rowCount:r.affectedRows||0};}};
 try{await withPostgresClient(client,async()=>{
  assert.equal((await migrate()).version,10);const {cashierTelegramSettings,saveCashierTelegramSettings}=await import('../lib/cashier-telegram');assert.equal((await cashierTelegramSettings()).enabled,false);
  process.env.SESSION_ENCRYPTION_KEY='cd'.repeat(32);await run("INSERT INTO principals(subject,username,name,role) VALUES('pg-cashier','pgcashier','Postgres Kassierer','cashier')");
  await saveCashierTelegramSettings({version:1,enabled:true,daily_time:'08:00',bot_token:'765432:postgres_test_token_1234567890',recipients:[{subject:'pg-cashier',chat_id:'123456'}]},'admin');
  await assert.rejects(()=>transaction(async()=>{await createCustomer({name:'Rollback',mac_mode:'identifier',mac_address:'PG.Bot.Rollback',cashier_subject:'pg-cashier'},'admin',true);throw Error('rollback');}),/rollback/);
  assert.equal((await all("SELECT * FROM deliveries WHERE channel='cashier_telegram'")).length,0);
  await createCustomer({name:'Zugewiesen',mac_mode:'identifier',mac_address:'PG.Bot.Assigned',cashier_subject:'pg-cashier'},'admin',true);
  const deliveries=await all("SELECT * FROM deliveries WHERE channel='cashier_telegram'");assert.equal(deliveries.length,1);assert.equal(deliveries[0].status,'pending');
 });}finally{await engine.close();}
});
