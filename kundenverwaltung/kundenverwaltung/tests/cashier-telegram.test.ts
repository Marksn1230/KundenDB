import {test} from 'node:test';
import packageInfo from '../package.json' with {type:'json'};
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {all,get,run,transaction} from '../lib/db';
import {createCustomer,updateCustomer,customer,setPayment} from '../lib/customers';
import {cashierTelegramSettings,saveCashierTelegramSettings,dispatchCashierAssignments,cashierTelegramTick,testCashierTelegram,cashierTelegramChats} from '../lib/cashier-telegram';
import {componentVersions} from '../lib/component-versions';
delete process.env.DATABASE_URL;
process.env.DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'kundenraum-cashier-bot-')),'test.sqlite');
process.env.SESSION_ENCRYPTION_KEY='ab'.repeat(32);
process.env.TELEGRAM_BOT_TOKEN='123456:old-expiry-token-never-used';
const token='654321:separate_cashier_token_1234567890';
const subjects=['bot-a','bot-b'];
const sent:{url:string;chat_id:string;text:string}[]=[];
const transport=async(url:string,init:RequestInit)=>{const body=JSON.parse(String(init.body));sent.push({url,...body});return Response.json({ok:true,result:{message_id:sent.length}});};
async function save(patch:Record<string,unknown>={}){const s=await cashierTelegramSettings();return saveCashierTelegramSettings({version:s.version,enabled:s.enabled,daily_time:s.daily_time,recipients:s.recipients.map(r=>({subject:r.subject,chat_id:r.chat_id})),...patch},'admin');}
async function count(key:string){return Number((await get<{count:number}>('SELECT COUNT(*) AS count FROM deliveries WHERE dedupe_key LIKE ?',key))!.count);}

test('Eigener Bot: deaktivierter Start, verschlüsselte Zugangsdaten und nur persönliche aktive Kassierer-Chats',async()=>{
 await run("INSERT INTO principals(subject,username,name,role) VALUES('bot-a','anna','Anna','cashier'),('bot-b','bert','Bert','cashier'),('employee','mitarbeiter','Mitarbeiter','employee')");
 assert.equal((await cashierTelegramSettings()).enabled,false);
 await assert.rejects(()=>save({enabled:true}),/Bot-Token/);
 await assert.rejects(()=>save({bot_token:process.env.TELEGRAM_BOT_TOKEN}),/eigenen Bot/);
 await assert.rejects(()=>save({bot_token:token,recipients:[{subject:'employee',chat_id:'101'}]}),/aktiven Kassierern/);
 await assert.rejects(()=>save({recipients:[{subject:'bot-a',chat_id:'-100123'}]}));
 await assert.rejects(()=>save({recipients:[{subject:'bot-a',chat_id:'101'},{subject:'bot-b',chat_id:'101'}]}),/eigene persönliche/);
 const s=await save({enabled:true,bot_token:token,recipients:[{subject:'bot-a',chat_id:'101'},{subject:'bot-b',chat_id:'202'}]});
 assert.equal(s.token_configured,true);assert.equal(JSON.stringify(s).includes(token),false);
 const row=await get<{token_ciphertext:string}>('SELECT token_ciphertext FROM cashier_telegram_settings WHERE id=1');assert.ok(row!.token_ciphertext);assert.equal(row!.token_ciphertext.includes(token),false);
 assert.equal(JSON.stringify(await all('SELECT changes FROM audit_log')).includes(token),false);
});
let a:number,b:number;
test('Neue Zuweisungen werden atomar vorgemerkt; normale Änderungen und zurückgerollte Zuweisungen melden nichts',async()=>{
 const make=(name:string,subject:string)=>createCustomer({name,mac_mode:'identifier',mac_address:'Bot.'+name.replaceAll(' ',''),provider:'Art',assignee:'Marko',package_months:1,service_start:'2026-11-01',payment_status:'Unbezahlt',cashier_subject:subject},'admin');
 a=(await make('Kunde A','bot-a')).id;b=(await make('Kunde B','bot-b')).id;
 assert.equal(await count('ct:assignment:%'),2);
 const old=await customer(a);await updateCustomer(a,{comment:'Nur Kommentar'},old.version,'admin');assert.equal(await count('ct:assignment:%'),2);
 await assert.rejects(()=>transaction(async()=>{const c=await customer(a);await updateCustomer(a,{cashier_subject:'bot-b'},c.version,'admin');throw Error('rollback');}),/rollback/);
 assert.equal((await customer(a)).cashier_subject,'bot-a');assert.equal(await count('ct:assignment:%'),2);
});
test('Sofortversand geht nur an den richtigen persönlichen Chat, mit Namen und separatem Token; parallele Worker deduplizieren',async()=>{
 await Promise.all([dispatchCashierAssignments(transport),dispatchCashierAssignments(transport)]);
 assert.equal(sent.length,2);assert.deepEqual(sent.map(s=>s.chat_id).sort(),['101','202']);
 for(const message of sent){assert.ok(message.url.includes(token));assert.equal(message.url.includes(process.env.TELEGRAM_BOT_TOKEN!),false);assert.match(message.text,/User zugewiesen.*Bitte Portal kontrollieren/);assert.match(message.text,message.chat_id==='101'?/Kassierer Anna/:/Kassierer Bert/);assert.equal(message.text.includes('Kunde A'),false);}
});
test('Neu zugewiesener oder entfernter Kassierer erhält keine veraltete vorgemerkte Nachricht',async()=>{
 const c=await customer(a);await updateCustomer(a,{cashier_subject:'bot-b'},c.version,'admin');
 const moved=await customer(a);await updateCustomer(a,{cashier_subject:null},moved.version,'admin');
 await dispatchCashierAssignments(transport);assert.equal(sent.length,2);
 assert.equal((await get<{status:string}>("SELECT status FROM deliveries WHERE customer_id=? AND recipient_subject='bot-b'",a))!.status,'cancelled');
});
test('Tägliche offene Zahlen einschließlich Null stimmen mit der Kassiererliste überein und werden je Tag nur einmal versendet',async()=>{
 const before=sent.length;await Promise.all([cashierTelegramTick(new Date('2026-11-19T08:00:00Z'),transport),cashierTelegramTick(new Date('2026-11-19T08:01:00Z'),transport)]);
 assert.equal(sent.length,before+2);assert.match(sent.slice(before).find(m=>m.chat_id==='202')!.text,/1 Kunde ist noch nicht als bezahlt markiert/);assert.match(sent.slice(before).find(m=>m.chat_id==='101')!.text,/0 Kunden sind noch nicht als bezahlt markiert/);
 await cashierTelegramTick(new Date('2026-11-19T20:00:00Z'),transport);assert.equal(sent.length,before+2);
 await cashierTelegramTick(new Date('2026-11-20T05:00:00Z'),transport);assert.equal(sent.length,before+2);
 const c=await customer(b);await setPayment(b,c.period_id,'Bezahlt',c.version,'admin');
 await cashierTelegramTick(new Date('2026-11-20T08:00:00Z'),transport);assert.equal(sent.length,before+4);for(const message of sent.slice(before+2))assert.match(message.text,/0 Kunden sind noch nicht als bezahlt markiert/);
 assert.equal(await count('ct:daily:%'),4);
});
test('Deaktivieren, inaktive Kassierer und unsichere Transportergebnisse erzeugen keine automatischen Wiederholungen',async()=>{
 await save({enabled:false});const before=sent.length;await cashierTelegramTick(new Date('2026-11-21T08:00:00Z'),transport);assert.equal(sent.length,before);
 await save({enabled:true});await run("UPDATE principals SET active=0 WHERE subject='bot-b'");
 let attempts=0;const uncertain=async()=>{attempts++;throw Error('secret URL must never be logged: '+token);};
 await cashierTelegramTick(new Date('2026-11-21T08:00:00Z'),uncertain);await cashierTelegramTick(new Date('2026-11-21T08:01:00Z'),uncertain);assert.equal(attempts,1);
 assert.equal((await get<{status:string}>("SELECT status FROM deliveries WHERE dedupe_key='ct:daily:2026-11-21:bot-a'"))!.status,'unknown');
 assert.equal(JSON.stringify(await all('SELECT changes FROM audit_log')).includes(token),false);
});
test('Token bleibt bei leerem Eingabefeld erhalten, Version schützt Änderungen, Löschen deaktiviert den Bot',async()=>{
 const previous=await cashierTelegramSettings();await save({enabled:false,bot_token:''});assert.equal((await cashierTelegramSettings()).token_configured,true);
 await assert.rejects(()=>saveCashierTelegramSettings({version:previous.version,enabled:false,daily_time:'08:00',recipients:[]},'admin'),/inzwischen/);
 assert.equal((await testCashierTelegram('bot-a','admin',transport)).status,'accepted');
 await save({enabled:false,remove_token:true});assert.equal((await cashierTelegramSettings()).token_configured,false);
 await assert.rejects(()=>testCashierTelegram('bot-a','admin',transport),/Bot-Token/);
});
test('Chat-Erkennung gibt nur private Chat-Metadaten zurück und bestätigt keine Updates',async()=>{
 await save({bot_token:token});let body:Record<string,unknown>={};
 const response=await cashierTelegramChats(async(url,init)=>{assert.match(url,/getUpdates$/);body=JSON.parse(String(init.body));return Response.json({ok:true,result:[{message:{text:'not returned',chat:{id:101,type:'private',first_name:'Anna'}}},{message:{chat:{id:-200,type:'group',title:'not returned'}}}]});});
 assert.deepEqual(response.chats,[{chat_id:'101',name:'Anna',username:''}]);assert.equal(body.offset,undefined);assert.equal(JSON.stringify(response).includes('not returned'),false);
});
test('Versionsinventar enthält gemessene und konfigurierte Versionen, transitive Pakete und keine Geheimnisse',async()=>{
 const inventory=await componentVersions();
 assert.ok(inventory.components.some(c=>c.name==='Node.js'&&c.version===process.versions.node&&c.source==='Gemessen'));
 assert.ok(inventory.components.some(c=>c.name==='SQLite'&&c.source==='Gemessen'));
 assert.ok(inventory.components.some(c=>c.name==='next'&&c.version===packageInfo.dependencies.next&&c.installed));
 assert.ok(inventory.components.some(c=>c.name==='com.google.guava:guava'&&c.version==='33.7.2-jre'));
 assert.ok(inventory.components.some(c=>c.group==='Go · Caddy'&&!c.direct));
 assert.equal(JSON.stringify(inventory).includes(token),false);assert.equal(JSON.stringify(inventory).includes(process.cwd()),false);
 assert.equal(subjects.length,2);
});
