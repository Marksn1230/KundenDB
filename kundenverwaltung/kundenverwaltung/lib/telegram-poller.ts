import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {AppError} from './domain';
import {audit,businessTransaction as transaction,run} from './db';
import {actionFor,adminTelegramTarget,loadLink,render,sendScreen,telegramCall,usable,
  type Link,type Target,type Transport} from './telegram-control';
import {dialog} from './telegram-dialog';

const actor=z.object({id:z.number().int().positive(),is_bot:z.literal(false)});
const chat=z.object({id:z.number().int().positive(),type:z.literal('private')});
const message=z.object({chat,from:actor,text:z.string().trim().min(1).max(400),date:z.number().int(),
  forward_origin:z.never().optional(),forward_date:z.never().optional(),via_bot:z.never().optional(),sender_chat:z.never().optional()});
const callback=z.object({id:z.string().min(1),from:actor,message:z.object({chat}),data:z.string().max(64)});
const envelope=z.object({update_id:z.number().int().nonnegative(),message:z.unknown().optional(),callback_query:z.unknown().optional()});
type Update=z.infer<typeof envelope>;
const week=7*86400000;

function incoming(update:Update,target:Target,link:Link) {
  if(update.callback_query){
    const c=callback.safeParse(update.callback_query);
    if(c.success&&String(c.data.from.id)===target.chat&&String(c.data.message.chat.id)===target.chat)
      return {id:c.data.id,data:c.data.data};
  }else{
    const m=message.safeParse(update.message);
    if(m.success&&String(m.data.from.id)===target.chat&&String(m.data.chat.id)===target.chat&&
      m.data.date>=Math.floor(Math.max(link.started,Date.now()-300000)/1000))return {text:m.data.text};
  }
}

// The cursor, single-use button and business mutation commit together. No network I/O in this transaction.
async function claim(target:Target,expected:Link,id:number){
  const current=await loadLink();
  if(!current||current.owner!==expected.owner||current.started!==expected.started||!usable(current,target))return;
  if(current.next_update>id&&Date.now()-current.last_update<week)return;
  await run('UPDATE telegram_control SET next_update=?,last_update=? WHERE id=1',id+1,Date.now());
  return current;
}
async function handle(link:Link,target:Target,update:Update,transport:Transport) {
  const event=incoming(update,target,link);
  if(event?.id)await telegramCall(target,'answerCallbackQuery',{callback_query_id:event.id},transport).catch(()=>{});
  const result=await transaction(async()=>{
    const current=await claim(target,link,update.update_id);
    if(!current||!event)return;
    const draftText=event.text&&!event.text.startsWith('/');
    const action=event.data!==undefined||draftText?await actionFor(current,event.data):undefined;
    if(event.text?.startsWith('/'))await run('DELETE FROM telegram_actions WHERE dialog=1');
    const chosen=draftText&&action?.kind==='form'?{...action,value:event.text}:action;
    const screen=await dialog(current,chosen,event.text);
    if(screen)return {response:await render(current,screen),started:current.started,closed:chosen?.kind==='stop'||event.text==='/sperren'};
  }).catch(async err=>transaction(async()=>{
    // If validation or the database failed, the first transaction was rolled back.
    // Acknowledge the update without repeating the request on the next poll.
    const current=await claim(target,link,update.update_id);
    if(!current||!event)return;
    if(event.data)await actionFor(current,event.data).catch(()=>{});
    await audit(current.owner,'telegram.control.rejected','telegram',{reason:err instanceof AppError?err.status:500});
    const text=err instanceof AppError&&err.status<500?err.message:'Der Vorgang konnte nicht abgeschlossen werden. Bitte mit /start neu beginnen.';
    return {response:{text},started:current.started,closed:false};
  }));
  if(!result)return;
  if(!result.closed){
    const current=await loadLink();
    if(!current||current.started!==result.started||!usable(current,target))return;
  }
  await sendScreen(target,result.response,transport);
}

export async function pollTelegram(transport:Transport=fetch,signal?:AbortSignal):Promise<number>{
  const target=adminTelegramTarget();
  if(!target)return 5000;
  const link=await loadLink();
  if(!link||!usable(link,target))return 3000;
  try {
    const raw=await telegramCall(target,'getUpdates',{
      timeout:20,limit:30,offset:Date.now()-link.last_update>=week?0:link.next_update,
      allowed_updates:['message','callback_query'],
    },transport,signal);
    const updates=z.array(envelope).parse(raw);
    await run('DELETE FROM telegram_actions WHERE expires<=?',Date.now());
    for(const update of updates) {
      if(signal?.aborted)return 0;
      await handle(link,target,update,transport);
    }
    await run("UPDATE telegram_control SET last_poll=?,problem='' WHERE started=?",Date.now(),link.started);
    return 100;
  }catch(error){
    if(signal?.aborted)return 0;
    const code=error instanceof Error?error.message:'';
    const reason=code==='conflict'||code==='limit'?code:'transport';
    await run('UPDATE telegram_control SET problem=? WHERE started=?',reason,link.started);
    return reason==='limit'?30000:5000;
  }
}

export async function telegramLoop(signal:AbortSignal){
  while(!signal.aborted){
    const wait=await pollTelegram(fetch,signal).catch(()=>5000);
    await delay(wait,undefined,{signal}).catch(()=>{});
  }
}
