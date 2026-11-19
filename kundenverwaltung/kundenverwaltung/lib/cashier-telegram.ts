import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {all,get,run,audit,businessTransaction as transaction,withBusinessLease} from './db';
import {fail} from './domain';
import {localClock} from './telegram-schedule';

type ConfigRow={version:number;enabled:number;token_ciphertext:string;daily_time:string};
type Recipient={subject:string;name:string;username:string;chat_id:string};
type Transport=(url:string,init:RequestInit)=>Promise<Response>;
const channel='cashier_telegram';
const aad=Buffer.from('kundenraum:cashier-telegram:v1');
const privateChat=z.string().regex(/^[1-9]\d{0,15}$/,'Eine positive persönliche Telegram-Chat-ID eingeben.').refine(s=>Number.isSafeInteger(Number(s))&&Number(s)<2**52,'Ungültige persönliche Chat-ID.');
export const cashierTelegramInput=z.object({
 version:z.number().int().positive(),enabled:z.boolean(),
 daily_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
 bot_token:z.string().trim().max(256).optional(),remove_token:z.boolean().optional(),
 recipients:z.array(z.object({subject:z.string().min(1).max(200),chat_id:z.union([z.literal(''),privateChat])}).strict()).max(1000),
}).strict();
const config=async()=> (await get<ConfigRow>('SELECT * FROM cashier_telegram_settings WHERE id=1'))!;
function key(){const value=process.env.SESSION_ENCRYPTION_KEY||'';if(!/^[a-fA-F0-9]{64}$/.test(value))fail('Der serverseitige Verschlüsselungsschlüssel ist nicht eingerichtet.',503);return Buffer.from(value,'hex');}
function seal(value:string){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(aad);return Buffer.concat([iv,cipher.update(value),cipher.final(),cipher.getAuthTag()]).toString('base64');}
function unseal(value:string){const bytes=Buffer.from(value,'base64');const cipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));cipher.setAAD(aad);cipher.setAuthTag(bytes.subarray(-16));return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString('utf8');}
async function recipients(){return all<Recipient>("SELECT p.subject,p.name,p.username,COALESCE(r.chat_id,'') AS chat_id FROM principals p LEFT JOIN cashier_telegram_recipients r ON r.subject=p.subject WHERE p.role='cashier' AND p.active=1 ORDER BY p.name,p.subject");}
export async function cashierTelegramSettings(){
 const s=await config();
 return {version:s.version,enabled:Boolean(s.enabled),token_configured:Boolean(s.token_ciphertext),daily_time:s.daily_time,timezone:'Europe/Vienna',recipients:await recipients()};
}
export async function saveCashierTelegramSettings(raw:unknown,actor:string){
 const data=cashierTelegramInput.parse(raw),token=data.bot_token||'';
 if(token&&!/^\d{5,20}:[A-Za-z0-9_-]{20,200}$/.test(token))fail('Bot-Token ist ungültig. Bitte den vollständigen Token von BotFather eintragen.');
 if(token&&data.remove_token)fail('Token ersetzen oder löschen, nicht beides gleichzeitig.');
 if(token&&process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]===token.split(':')[0])fail('Für Kassierer einen eigenen Bot verwenden, getrennt von den Ablaufmeldungen.');
 const subjects=data.recipients.map(r=>r.subject),chats=data.recipients.filter(r=>r.chat_id).map(r=>r.chat_id);
 if(new Set(subjects).size!==subjects.length||new Set(chats).size!==chats.length)fail('Jeder Kassierer benötigt eine eigene persönliche Chat-ID. Doppelte Zuordnungen sind nicht erlaubt.');
 return transaction(async()=>{
  const old=await config();if(old.version!==data.version)fail('Die Bot-Einstellungen wurden inzwischen geändert. Bitte neu laden.',409);
  const active=new Set((await recipients()).map(p=>p.subject));
  if(subjects.some(s=>!active.has(s)))fail('Chat-IDs können nur aktiven Kassierern zugeordnet werden.');
  const ciphertext=data.remove_token?'':token?seal(token):old.token_ciphertext;
  if(data.enabled&&(!ciphertext||!chats.length))fail('Zum Aktivieren einen separaten Bot-Token und mindestens eine persönliche Kassierer-Chat-ID speichern.');
  await run('UPDATE cashier_telegram_settings SET enabled=?,token_ciphertext=?,daily_time=?,version=version+1 WHERE id=1',data.enabled?1:0,ciphertext,data.daily_time);
  await run('DELETE FROM cashier_telegram_recipients');
  for(const r of data.recipients)if(r.chat_id)await run('INSERT INTO cashier_telegram_recipients(subject,chat_id) VALUES(?,?)',r.subject,r.chat_id);
  if(!data.enabled)await run("UPDATE deliveries SET status='cancelled' WHERE channel=? AND status='pending'",channel);
  await audit(actor,'cashier_telegram.settings','1',{enabled:data.enabled,daily_time:data.daily_time,token_changed:Boolean(token||data.remove_token),configured_recipients:chats.length});
  return cashierTelegramSettings();
 });
}
/** Called within the customer write transaction: rollback also removes its notification. */
export async function queueCashierAssignment(customerId:number,version:number,subject:string|null,previous:string|null){
 if(!subject||subject===previous||!(await config()).enabled)return;
 if(!await get("SELECT p.subject FROM principals p JOIN cashier_telegram_recipients r ON r.subject=p.subject WHERE p.subject=? AND p.active=1 AND p.role='cashier'",subject))return;
 await run("INSERT INTO deliveries(channel,dedupe_key,customer_id,mode,status,recipient_subject,notification_kind) VALUES(?,?,?,'production','pending',?,'assignment') ON CONFLICT(dedupe_key) DO NOTHING",channel,`ct:assignment:${customerId}:${version}:${subject}`,customerId,subject);
}
const displayName=(r:Recipient)=>(r.name||r.username).replace(/[\r\n]/g,' ').slice(0,200);
const unpaidSummary=(count:number)=>`${count} ${count===1?'Kunde ist':'Kunden sind'} noch nicht als bezahlt markiert.`;
async function openCount(subject:string){return Number((await get<{count:number}>("SELECT COUNT(*) AS count FROM customers c JOIN periods p ON p.customer_id=c.id AND p.is_current=1 WHERE c.cashier_subject=? AND p.payment_status<>'Bezahlt'",subject))?.count||0);}
async function deliver(dedupe:string,r:Recipient,text:string,transport:Transport){
 const s=await config();if(!s.token_ciphertext)fail('Der Kassierer-Bot ist noch nicht eingerichtet.',503);
 const current=(await recipients()).find(p=>p.subject===r.subject);
 if(!current||current.chat_id!==r.chat_id||(!dedupe.startsWith('ct:test:')&&!s.enabled)){await run("UPDATE deliveries SET status='cancelled' WHERE dedupe_key=?",dedupe);return {status:'cancelled'};}
 try{
  const response=await transport(`https://api.telegram.org/bot${unseal(s.token_ciphertext)}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:r.chat_id,text,disable_web_page_preview:true}),signal:AbortSignal.timeout(20000)});
  const body=await response.json() as {ok?:boolean;result?:{message_id?:number}};
  const status=response.ok&&body.ok?'accepted':'failed';
  await run('UPDATE deliveries SET status=?,provider_id=? WHERE dedupe_key=?',status,body.result?.message_id?String(body.result.message_id):null,dedupe);
  await audit('cashier-telegram','cashier_telegram.result',r.subject,{status,kind:dedupe.startsWith('ct:daily:')?'daily':dedupe.startsWith('ct:test:')?'test':'assignment'});
  return {status};
 }catch{
  // An uncertain network result is not retried automatically: Telegram may have accepted it.
  await run("UPDATE deliveries SET status='unknown' WHERE dedupe_key=?",dedupe);
  await audit('cashier-telegram','cashier_telegram.unknown',r.subject,{status:'unknown'});
  return {status:'unknown'};
 }
}
async function assignmentsUnlocked(transport:Transport){
 const pending=await all<{dedupe_key:string;customer_id:number;recipient_subject:string}>("SELECT dedupe_key,customer_id,recipient_subject FROM deliveries WHERE channel=? AND status='pending' ORDER BY id LIMIT 100",channel);
 for(const job of pending){
  const claimed=await transaction(async()=>{
   const s=await config(),r=(await recipients()).find(r=>r.subject===job.recipient_subject&&r.chat_id);
   const c=await get<{cashier_subject:string}>('SELECT cashier_subject FROM customers WHERE id=?',job.customer_id);
   if(!s.enabled||!s.token_ciphertext||!r||c?.cashier_subject!==job.recipient_subject){await run("UPDATE deliveries SET status='cancelled' WHERE dedupe_key=? AND status='pending'",job.dedupe_key);return null;}
   const result=await run("UPDATE deliveries SET status='processing' WHERE dedupe_key=? AND status='pending'",job.dedupe_key);return result.changes?r:null;
  });
  if(claimed)await deliver(job.dedupe_key,claimed,`Kundenraum · Kassierer ${displayName(claimed)}\n\nUser zugewiesen. Bitte Portal kontrollieren.`,transport);
 }
}
export async function dispatchCashierAssignments(transport:Transport=fetch){return withBusinessLease(()=>assignmentsUnlocked(transport));}
export async function cashierTelegramTick(now=new Date(),transport:Transport=fetch){return withBusinessLease(async()=>{
 await assignmentsUnlocked(transport);
 const s=await config(),clock=localClock(now);if(!s.enabled||!s.token_ciphertext||clock.time<s.daily_time)return;
 for(const r of await recipients()){
  if(!r.chat_id)continue;
  const dedupe=`ct:daily:${clock.date}:${r.subject}`;
  const claimed=await transaction(async()=>{const current=await config();if(!current.enabled||clock.time<current.daily_time)return false;return Boolean((await run("INSERT INTO deliveries(channel,dedupe_key,mode,status,recipient_subject,notification_kind) VALUES(?,?,'production','processing',?,'daily') ON CONFLICT(dedupe_key) DO NOTHING",channel,dedupe,r.subject)).changes);});
  if(claimed)await deliver(dedupe,r,`Kundenraum · Kassierer ${displayName(r)}\n\nTagesübersicht ${clock.date.split('-').reverse().join('.')}: ${unpaidSummary(await openCount(r.subject))}\nBitte Portal kontrollieren.`,transport);
 }
});}
export async function testCashierTelegram(subject:string,actor:string,transport:Transport=fetch){return withBusinessLease(async()=>{
 const r=(await recipients()).find(r=>r.subject===subject&&r.chat_id);if(!r)fail('Für diesen aktiven Kassierer zuerst eine persönliche Chat-ID speichern.');
 if(!(await config()).token_ciphertext)fail('Zuerst den separaten Bot-Token speichern.');
 const dedupe='ct:test:'+randomUUID();await run("INSERT INTO deliveries(channel,dedupe_key,mode,status,recipient_subject,notification_kind) VALUES(?,?,'test','processing',?,'test')",channel,dedupe,r.subject);
 await audit(actor,'cashier_telegram.test',r.subject,{});
 return deliver(dedupe,r,`Kundenraum · Kassierer ${displayName(r)}\n\nTestnachricht: Dein persönlicher Kassierer-Bot ist eingerichtet.\nAktuell: ${unpaidSummary(await openCount(r.subject))}`,transport);
});}
export async function cashierTelegramChats(transport:Transport=fetch){
 const s=await config();if(!s.token_ciphertext)fail('Zuerst den separaten Bot-Token speichern.');
 try{
  const response=await transport(`https://api.telegram.org/bot${unseal(s.token_ciphertext)}/getUpdates`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({timeout:0,limit:100,allowed_updates:['message']}),signal:AbortSignal.timeout(20000)});
  const body=await response.json() as {ok?:boolean;result?:{message?:{chat?:{id:number;type:string;first_name?:string;last_name?:string;username?:string}}}[]};
  if(!response.ok||!body.ok)throw new Error('telegram');
  const chats=new Map<string,{chat_id:string;name:string;username:string}>();
  for(const update of body.result||[]){const chat=update.message?.chat;if(chat?.type==='private'&&privateChat.safeParse(String(chat.id)).success)chats.set(String(chat.id),{chat_id:String(chat.id),name:[chat.first_name,chat.last_name].filter(Boolean).join(' '),username:chat.username||''});}
  return {chats:[...chats.values()]};
 }catch{fail('Chats konnten nicht abgerufen werden. Bot-Token prüfen; der separate Bot darf keinen anderen Webhook oder Nachrichtenempfänger verwenden.',503);}
}
