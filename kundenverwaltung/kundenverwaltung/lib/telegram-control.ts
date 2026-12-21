import {createHash,randomBytes} from 'node:crypto';
import {CompactEncrypt,compactDecrypt} from 'jose';
import {z} from 'zod';
import {audit,get,run} from './db';
import {fail,type Customer,type CustomerInput} from './domain';

export const permissions=z.object({
  search:z.boolean(),renew:z.boolean(),payment:z.boolean(),create:z.boolean(),report:z.boolean(),
  timed:z.boolean(),
}).strict();
export const defaults={search:true,renew:true,payment:true,create:true,report:true,timed:true};
export type Rights=z.infer<typeof permissions>;
export const lifetime=5*60_000;
export type Link={
  owner:string;version:number;binding:string;state:'pending'|'active';origin:string;
  started:number;write_until:number;next_update:number;last_update:number;last_poll:number;problem:string;
  permissions:string;name:string;role:string;active:number;not_before:number;
};
export function adminTelegramTarget() {
  const token=process.env.TELEGRAM_BOT_TOKEN,chat=process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat || !/^[1-9]\d{0,15}$/.test(chat) || Number(chat)>=2**52) return null;
  return {token,chat};
}
export type Target=NonNullable<ReturnType<typeof adminTelegramTarget>>;
export const fingerprint=({token,chat}:Target)=>createHash('sha256').update(JSON.stringify([token,chat])).digest('hex');
export const loadLink=()=>get<Link>(`SELECT t.*,p.name,p.active,p.role,p.not_before FROM telegram_control t
  INNER JOIN principals p ON t.owner=p.subject WHERE t.id=1`);
export function usable(link:Link,target:Target,now=Date.now()){
  return link.binding===fingerprint(target) && link.active===1 && link.role==='admin' &&
    Math.floor(link.started/1000)>link.not_before && (link.state==='active'||link.started+lifetime>now);
}
export function rights(link:Link){return permissions.parse(JSON.parse(link.permissions)) as Rights;}
export async function disconnect(actor:string){
  await run('DELETE FROM telegram_actions');
  await run('DELETE FROM telegram_control');
  await audit(actor,'telegram.control.disconnect','telegram',{});
}

export type Ref=Pick<Customer,'id'|'version'|'period_id'>;
export const ref=({id,version,period_id}:Customer):Ref=>({id,version,period_id});
export type List='today'|'upcoming'|'expired'|'open'|'search'|'month';
export type Step='name'|'mac'|'identifier'|'provider'|'assignee'|'months'|'start'|'phone'|'cashier'|'payment'|'preview'|'edit'|'save';
export type Draft=Partial<CustomerInput>&{cashierName?:string};
export type Form={kind:'form';step:Step;data:Draft;edit?:boolean;page?:number;value?:string};
export type Action=
  | {kind:'pair'|'stop'|'menu'|'cancel'|'prompt'}
  | {kind:'list';list:List;page?:number;query?:string}
  | {kind:'report';month:string;cashiers?:boolean;page?:number}
  | {kind:'view'|'history';ref:Ref;page?:number}
  | {kind:'renew';ref:Ref;months?:number;payment?:'keep'|'unpaid';start?:string;confirm?:boolean}
  | {kind:'pay';ref:Ref;status:'Bezahlt'|'Unbezahlt';confirm?:boolean;day?:string}
  | Form;
export type Button={text:string;action:Action}|{text:string;url:string};
export type Screen={text:string;rows?:Button[][];dialog?:Form;daily?:boolean};
export const button=(text:string,action:Action):Button=>({text,action});
export const cancel=()=>[button('Abbrechen',{kind:'cancel'})];
export const webLink=(link:Link,path:string,text:string):Button[]=>{
  if (!link.origin.startsWith('https://')) return [];
  return [{text,url:new URL(path,link.origin).href}];
};
export function pager(page:number,length:number,size:number,make:(page:number)=>Action) {
  const buttons:Button[]=[];
  if (page>0) buttons.push(button('‹ Zurück',make(page-1)));
  if ((page+1)*size<length) buttons.push(button('Weiter ›',make(page+1)));
  return buttons;
}

// Only opaque, short-lived handles travel in callback_data. All decisions,
// versions and drafts stay on the server and are bound to the exact link.
type Stored={actions:Action[];dialog?:Form;daily?:boolean};
type Row={token:string;payload:string;expires:number;dialog:number};
const key=()=>{
  const value=process.env.SESSION_ENCRYPTION_KEY||'';
  if (!/^[0-9a-f]{64}$/i.test(value)) fail('Der Serverschlüssel fehlt.',503);
  return Buffer.from(value,'hex');
};
const binding=(link:Link,token:string)=>[link.owner,link.binding,link.started,token].join('|');
export async function render(link:Link,screen:Screen) {
  const token=randomBytes(16).toString('base64url');
  const actions:Action[]=[];
  const inline_keyboard=(screen.rows||[]).filter(row=>row.length).map(row=>row.map(b=>{
    if ('url' in b) return b;
    return {text:b.text,callback_data:`kr:${token}:${actions.push(b.action)-1}`};
  }));
  if (actions.length||screen.dialog) {
    const data:Stored={actions,dialog:screen.dialog,daily:screen.daily};
    const bytes=new TextEncoder().encode(JSON.stringify({binding:binding(link,token),data}));
    const payload=await new CompactEncrypt(bytes).setProtectedHeader({alg:'dir',enc:'A256GCM',typ:'kr-telegram'}).encrypt(key());
    if (screen.dialog) await run('DELETE FROM telegram_actions WHERE dialog=1');
    await run('INSERT INTO telegram_actions(token,expires,dialog,payload) VALUES(?,?,?,?)',
      token,Date.now()+(screen.daily?86400000:lifetime),screen.daily?2:screen.dialog?1:0,payload);
  }
  return {text:screen.text,...(inline_keyboard.length?{reply_markup:{inline_keyboard}}:{})};
}
export async function actionFor(link:Link,callback?:string):Promise<Action|undefined>{
  const match=callback?.match(/^kr:([\w-]{22}):(\d{1,3})$/);
  if (callback!==undefined&&!match) return;
  const row=match?await get<Row>('SELECT * FROM telegram_actions WHERE token=?',match[1]):
    await get<Row>('SELECT * FROM telegram_actions WHERE dialog=1');
  if (!row||row.expires<=Date.now()) return;
  const {plaintext,protectedHeader}=await compactDecrypt(row.payload,key(),{
    keyManagementAlgorithms:['dir'],contentEncryptionAlgorithms:['A256GCM'],
  });
  const saved=JSON.parse(new TextDecoder().decode(plaintext)) as {binding:string;data:Stored};
  if (protectedHeader.typ!=='kr-telegram'||saved.binding!==binding(link,row.token)) return;
  const action=match?saved.data.actions[Number(match[2])]:saved.data.dialog;
  if (!action || (!match&&action.kind==='form'&&action.step==='save')) return;
  // Daily navigation starts a new preview. Mutations never use reusable keys.
  if (!saved.data.daily) await run('DELETE FROM telegram_actions WHERE token=?',row.token);
  return action;
}

export type Transport=(url:string,options:RequestInit)=>Promise<Response>;
export async function telegramCall(target:Target,method:'sendMessage'|'answerCallbackQuery'|'getUpdates',
  payload:object,transport:Transport=fetch,signal?:AbortSignal) {
  const timeout=AbortSignal.timeout(method==='getUpdates'?30000:9000);
  const response=await transport('https://api.telegram.org/bot'+target.token+'/'+method,{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    signal:signal?AbortSignal.any([signal,timeout]):timeout,body:JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(response.status===409?'conflict':response.status===429?'limit':'transport');
  const data=await response.json();
  if (data?.ok!==true) throw new Error('transport');
  return data.result as unknown;
}
export async function sendScreen(target:Target,screen:Awaited<ReturnType<typeof render>>,transport:Transport=fetch){
  await telegramCall(target,'sendMessage',{chat_id:target.chat,...screen,disable_web_page_preview:true,protect_content:true},transport);
}
