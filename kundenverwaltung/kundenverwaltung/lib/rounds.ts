import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {rateLimit,type Actor} from './auth';
import {all,audit,businessTransaction,get,run} from './db';
import {customerSchema,dateSchema,fail,today,type Customer} from './domain';
import {customer,everyCustomer,setPayment} from './customers';
import {input,json} from './http';
import {addressIssue,areaLimit,stopFor,stopLimit,type Board,type Draft,type Round,type Stop} from './round';
import {capabilities} from './round-settings';
import {areaMap,localPlan,roundMap} from './round-routing';

const positive=z.number().int().positive();
const time=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/,'Bitte eine gültige Uhrzeit wählen.');
const optionalTime=z.union([time,z.literal('')]);
const comment=z.string().trim().max(10000).refine(v=>!v.includes('\0'),'Ungültiges Zeichen im Kommentar.');
const address=z.string().trim().min(1,'Bitte eine Adresse angeben.').max(520).refine(v=>!/[|\r\n]/.test(v),'Adresse bitte in einer Zeile angeben.');
const stop=z.object({id:positive,period:positive,address,from:optionalTime,until:optionalTime}).strict();
const draft=z.object({
  name:z.string().trim().min(1,'Bitte einen Namen angeben.').max(100),date:dateSchema,time,start:address,
  mode:z.enum(['auto','custom','return']),end:z.union([address,z.literal('')]),minutes:z.number().int().min(1).max(180),
  deadline:optionalTime,stops:z.array(stop).min(1,'Mindestens einen Kunden auswählen.').max(stopLimit),
}).strict().superRefine((d,ctx)=>{
  const error=(message:string)=>ctx.addIssue({code:'custom',message});
  if(d.mode==='custom'&&!d.end)error('Zieladresse fehlt.');
  if(d.deadline&&d.time>=d.deadline)error('„Fertig bis“ muss nach der Abfahrt liegen.');
  if(new Set(d.stops.map(s=>s.id)).size!==d.stops.length)error('Kunde mehrfach ausgewählt.');
  for(const s of d.stops){
    if(addressIssue(s.address))error('Bitte Adresse mit Hausnummer prüfen.');
    if(s.until&&s.until<=(s.from||d.time))error('Das Besuchsfenster endet zu früh.');
  }
});
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('edit'),revision:positive,draft}).strict(),
  z.object({action:z.literal('start'),revision:positive}).strict(),
  z.object({action:z.literal('finish'),revision:positive}).strict(),
  z.object({action:z.literal('retry'),revision:positive,id:positive}).strict(),
  z.object({action:z.literal('comment'),revision:positive,id:positive,version:positive,comment:comment.refine(v=>!!v,'Kommentar fehlt.')}).strict(),
  z.object({action:z.literal('visit'),revision:positive,id:positive,result:z.enum(['paid','missed','skipped']),version:positive.optional(),comment:comment.optional()}).strict(),
]);
type Row={id:string;data:string;revision:number};
function unpack(row:Row):Round{return {...JSON.parse(row.data),id:row.id,revision:row.revision}}
function canPlan(actor:Actor){
  if(actor.role!=='admin'&&actor.role!=='employee')fail('Runden sind nur für Administratoren und Mitarbeiter verfügbar.',403);
}
async function load(actor:Actor,id:string,revision:number){
  const row=await get<Row>('SELECT id,revision,data FROM customer_rounds WHERE id=? AND owner=?',id,actor.subject);
  if(!row)fail('Runde nicht gefunden.',404);
  if(row.revision!==revision)fail('Runde wurde inzwischen geändert. Bitte neu laden.',409);
  return unpack(row);
}
async function board(actor:Actor):Promise<Board>{
  const customers=await everyCustomer();
  const rounds=(await all<Row>('SELECT id,revision,data FROM customer_rounds WHERE owner=? ORDER BY updated_at DESC,id',actor.subject)).map(unpack);
  return {rounds,...await capabilities(),customers:customers.map(({id,name,customer_number,mac_address,mac_mode,phone,period_id,version,payment_status,service_end,address,postal_code})=>
      ({id,name,customer_number,mac_address,mac_mode,phone,period_id,version,payment_status,service_end,address,postal_code}))};
}
async function prepare(d:Draft,round?:Round){
  const stops:Stop[]=[];
  for(const s of d.stops){
    const c=await customer(s.id);
    if(c.period_id!==s.period||c.payment_status==='Bezahlt')fail('Zeitraum geändert oder bereits bezahlt. Bitte Auswahl aktualisieren.',409);
    const old=round?.stops.find(p=>p.id===s.id);
    if(old&&(old.result!=='open'||s.period!==old.period))fail('Dieser Stopp wurde bereits bearbeitet.',409);
    stops.push({...s,number:c.customer_number,name:c.name,result:'open',at:'',misses:old?.misses??[],comments:old?.comments??[]});
  }
  return stops;
}
// The round revision and customer version are checked inside the same business transaction.
async function appendComment(actor:Actor,r:Round,s:Stop,c:Customer,text:string,at:string){
  const date=today(new Date(at)).split('-').reverse().join('.');
  const entry=date+' · Runde „'+r.name.replace(/\s+/g,' ')+'“ · '+text;
  const next=c.comment?c.comment+'\n'+entry:entry;
  if(!customerSchema.shape.comment.safeParse(next).success)
    fail('Der Kundenkommentar würde 10.000 Zeichen überschreiten. Bitte den Text kürzen oder im Kundenkonto Platz schaffen.',422);
  const updated=await run('UPDATE customers SET comment=?,version=version+1 WHERE id=? AND version=?',next,c.id,c.version);
  if(!updated.changes)fail('Kundendaten geändert. Bitte neu laden.',409);
  (s.comments??=[]).push({at,text});
  await audit(actor.subject,'customer.round_comment',String(c.id),{round_id:r.id,period_id:s.period,at});
}
async function save(actor:Actor,r:Round,action:string){
  const {id,revision,...data}=r;
  const now=new Date().toISOString();
  if(!revision){
    await run('INSERT INTO customer_rounds (id,owner,revision,updated_at,data) VALUES(?,?,1,?,?)',id,actor.subject,now,JSON.stringify(data));
  }else{
    const res=await run('UPDATE customer_rounds SET revision=revision+1,updated_at=?,data=? WHERE id=? AND revision=? AND owner=?',
      now,JSON.stringify(data),id,revision,actor.subject);
    if(!res.changes)fail('Runde wurde inzwischen geändert.',409);
  }
  await audit(actor.subject,'round.'+action,id,{revision:revision+1,stops:r.stops.length});
  return {id,revision:revision+1};
}
export function createRound(actor:Actor,raw:unknown){
  canPlan(actor);
  const {plan,start}=z.object({plan:draft,start:z.boolean()}).strict().parse(raw);
  return businessTransaction(async()=>save(actor,{...plan,id:randomUUID(),revision:0,phase:start?'active':'planned',
    started:start?new Date().toISOString():'',ended:'',stops:await prepare(plan)},'create'));
}
export function changeRound(actor:Actor,id:string,raw:unknown){
  canPlan(actor);
  const b=command.parse(raw);
  return businessTransaction(async()=>{
    const r=await load(actor,id,b.revision);
    if(r.phase==='done')fail('Diese Runde ist abgeschlossen.',409);
    const at=new Date().toISOString();
    if(b.action==='edit'){
      const fixed=r.stops.filter(s=>s.result!=='open');
      if(fixed.length+b.draft.stops.length>stopLimit)fail('Zu viele Stopps.');
      const stops=[...fixed,...await prepare(b.draft,r)];
      const original={position:b.draft.start,start:r.start,date:r.date,time:r.time};
      Object.assign(r,b.draft,r.phase==='active'?original:{},{stops});
    }else if(b.action==='comment'){
      const s=r.stops.find(st=>st.id===b.id);
      if(!s)fail('Stopp nicht gefunden.',404);
      const c=await customer(s.id);
      if(c.period_id!==s.period||c.version!==b.version)fail('Kunde oder Zeitraum geändert. Bitte neu laden.',409);
      await appendComment(actor,r,s,c,b.comment,at);
    }else if(b.action==='start'){
      if(r.phase!=='planned')fail('Runde bereits gestartet.',409);
      await prepare(r,r);
      r.phase='active';r.started=at;
    }else{
      if(r.phase!=='active')fail('Runde zuerst starten.',409);
      if(b.action==='finish'){
        for(const s of r.stops)if(s.result==='open'){s.result='skipped';s.at=at}
        r.phase='done';r.ended=at;
      }else if(b.action==='retry'){
        const s=r.stops.find(s=>s.id===b.id&&['missed','skipped'].includes(s.result));
        if(!s)fail('Dieser Stopp lässt sich nicht erneut einplanen.',409);
        const c=await customer(s.id);
        if(c.period_id!==s.period||c.payment_status==='Bezahlt')fail('Dieser Stopp ist nicht mehr offen.',409);
        s.result='open';s.at='';
        r.stops=[...r.stops.filter(p=>p!==s),s];
      }else{
        const s=r.stops.find(p=>p.result==='open');
        if(!s||s.id!==b.id)fail('Der nächste Stopp hat sich geändert.',409);
        if(b.result!=='skipped'||b.comment){
          let c=await customer(s.id);
          if(c.period_id!==s.period||c.version!==b.version||c.payment_status==='Bezahlt')fail('Kunde oder Zeitraum geändert. Bitte neu laden.',409);
          if(b.result==='paid'){
            c=await setPayment(s.id,s.period,'Bezahlt',c.version,actor.subject);
          }else if(b.result==='missed')s.misses.push(at);
          if(b.comment)await appendComment(actor,r,s,c,b.comment,at);
          if(b.result!=='skipped')r.position=s.address;
        }
        s.result=b.result;s.at=at;
      }
    }
    return save(actor,r,b.action==='visit'?b.result:b.action);
  });
}
export async function removeRound(actor:Actor,id:string,raw:unknown){
  canPlan(actor);
  const b=z.object({revision:positive,confirm:z.literal(true)}).strict().parse(raw);
  return businessTransaction(async()=>{
    await load(actor,id,b.revision);
    await run('DELETE FROM customer_rounds WHERE id=? AND owner=? AND revision=?',id,actor.subject,b.revision);
    await audit(actor.subject,'round.delete',id,{});
    return {ok:true};
  });
}
export async function roundsApi(request:Request,path:string[],actor:Actor){
  canPlan(actor);
  const method=request.method;
  if(path.length===1){
    if(method==='GET')return json(await businessTransaction(()=>board(actor)));
    if(method==='POST')return json(await createRound(actor,await input(request)),201);
  }
  if(path.length===2&&path[1]==='area'&&method==='POST'){
    const {ids}=z.object({ids:z.array(positive).min(1).max(areaLimit)}).strict().parse(await input(request));
    await rateLimit('round-area:'+actor.subject,8);
    const stops=await businessTransaction(async()=>{
      const candidates=[];
      for(const id of new Set(ids)){
        const c=await customer(id);
        if(c.payment_status==='Bezahlt')fail('Kunde nicht verfügbar.',403);
        const s=stopFor(c);
        if(addressIssue(s.address))fail('Bitte Adresse von '+c.customer_number+' prüfen.');
        candidates.push(s);
      }
      return candidates;
    });
    return json(await areaMap(stops));
  }
  if(path.length===2&&path[1]==='plan'&&method==='POST'){
    const d=draft.parse(await input(request));
    await rateLimit('round-plan:'+actor.subject,10);
    await businessTransaction(()=>prepare(d));
    return json(await localPlan(d));
  }
  if(path.length===2){
    const id=z.string().uuid().parse(path[1]);
    if(method==='PATCH'){
      return json(await changeRound(actor,id,await input(request)));
    }
    if(method==='DELETE')return json(await removeRound(actor,id,await input(request)));
  }
  if(path.length===3&&path[2]==='map'&&method==='POST'){
    const b=z.object({revision:positive}).strict().parse(await input(request));
    await rateLimit('round-map:'+actor.subject,15);
    const r=await businessTransaction(()=>load(actor,z.string().uuid().parse(path[1]),b.revision));
    return json({image:await roundMap(r)});
  }
  fail('Unbekannte Rundenaktion.',404);
}
