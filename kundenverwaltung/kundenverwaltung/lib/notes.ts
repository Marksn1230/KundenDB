import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {Actor} from './auth';
import {audit,get,run} from './db';
import {fail,today,type Customer,type CustomerNote} from './domain';
import type {Round} from './round';

export const noteText=z.string().trim().min(1,'Bitte einen Kommentar eingeben.').max(10000)
  .refine(text=>!text.includes('\0'),'Ungültiges Zeichen im Kommentar.');

// Old free text has neither a reliable timestamp nor a single known author.
export function readNotes(legacy:string,raw:string){
  const notes=JSON.parse(raw) as CustomerNote[];
  if(legacy.trim())notes.unshift({id:'legacy',text:legacy,author:null,at:null});
  return notes;
}

// Compatibility for callers which still read the old text field.
export function noteSummary(n:CustomerNote){
  if(!n.round||!n.at)return n.text;
  return today(new Date(n.at)).split('-').reverse().join('.')+' · Runde „'+n.round.name+'“ · '+n.text;
}

export async function makeNote(actor:Actor|string,text:string,round?:CustomerNote['round'],at=new Date().toISOString()){
  const user=typeof actor==='string'
    ?await get<{name:string;username:string}>('SELECT name,username FROM principals WHERE subject=?',actor)
    :actor;
  const author=user?.name.trim()||user?.username.trim()||(typeof actor==='string'?actor:actor.subject);
  return {id:randomUUID(),text:noteText.parse(text),at,author,round};
}

async function writeNotes(c:Customer,notes:CustomerNote[]){
  const legacy=notes.find(n=>n.id==='legacy')?.text??'';
  const raw=JSON.stringify(notes.filter(n=>n.id!=='legacy'));
  const result=await run('UPDATE customers SET comment=?,notes_json=?,version=version+1 WHERE id=? AND version=?',legacy,raw,c.id,c.version);
  if(!result.changes)fail('Kundendaten geändert. Bitte neu laden.',409);
}

// Called inside the same business transaction as the customer or round mutation.
export async function appendNote(actor:Actor,c:Customer,text:string,round?:CustomerNote['round'],at?:string){
  const note=await makeNote(actor,text,round,at);
  if(round&&noteSummary(note).length>10000)fail('Der Rundenkommentar darf mit Datum und Rundenname höchstens 10.000 Zeichen enthalten.',422);
  await writeNotes(c,[...(c.notes??[]),note]);
  const action=round?'customer.round_comment':actor.role==='cashier'?'cashier.comment':'customer.note';
  await audit(actor.subject,action,String(c.id),{note_id:note.id,period_id:c.period_id,round_id:round?.id,at:note.at});
  return note;
}

export async function removeNote(actor:Actor,c:Customer,id:string){
  if(actor.role!=='admin')fail('Nur Administratoren dürfen Notizen löschen.',403);
  const notes=c.notes??[],note=notes.find(n=>n.id===id);
  if(!note)fail('Notiz nicht gefunden.',404);
  if(note.round){
    const row=await get<{data:string;revision:number}>('SELECT data,revision FROM customer_rounds WHERE id=?',note.round.id);
    if(row){
      const round=JSON.parse(row.data) as Round;
      const stop=round.stops.find(s=>s.id===c.id);
      if(stop?.comments?.some(n=>n.id===id)){
        stop.comments=stop.comments.filter(n=>n.id!==id);
        const result=await run('UPDATE customer_rounds SET data=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?',
          JSON.stringify(round),new Date().toISOString(),note.round.id,row.revision);
        if(!result.changes)fail('Runde geändert. Bitte neu laden.',409);
      }
    }
  }
  await writeNotes(c,notes.filter(n=>n.id!==id));
  await audit(actor.subject,'customer.note.delete',String(c.id),{note_id:id,round_id:note.round?.id});
}
