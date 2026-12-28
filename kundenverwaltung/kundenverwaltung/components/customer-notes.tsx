'use client';
import {createContext,useContext,useState,type ReactNode} from 'react';
import {Check,MessageSquareText,Trash2} from 'lucide-react';
import type {Customer} from '@/lib/domain';
import s from './customer-notes.module.css';

type Props={
  api:(path:string,method:string,body:unknown)=>Promise<Customer>;
  admin?:boolean;
  cashier?:boolean;
  onChange:(c:Customer)=>void;
  children:ReactNode;
};
type State={
  admin:boolean;
  cashier:boolean;
  busy:boolean;
  drafts:Record<number,string>;
  draft:(id:number,text:string)=>void;
  send:(c:Customer,remove?:string)=>Promise<Customer|undefined>;
  result?:{id:number;message:string;error?:boolean};
};
const Context=createContext<State|null>(null);

export function NotesProvider({api,admin=false,cashier=false,onChange,children}:Props){
  const [drafts,setDrafts]=useState<State['drafts']>({});
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<State['result']>();
  function draft(id:number,text:string){
    setDrafts(previous=>({...previous,[id]:text}));
    setResult(undefined);
  }
  async function send(c:Customer,remove?:string){
    const {id,version,period_id}=c;
    const text=drafts[id]?.trim();
    if(busy||(!remove&&!text))return;
    setBusy(true);
    setResult(undefined);
    try{
      const path='customers/'+id+'/notes';
      const updated=remove?await api(path+'/'+remove,'DELETE',{version,confirm:true})
        :cashier?await api('cashier/customers/'+id+'/comment','PATCH',{period_id,version,comment:text})
        :await api(path,'POST',{version,text});
      if(!remove)draft(id,'');
      onChange(updated);
      setResult({id,message:remove?'Notiz gelöscht.':'Kommentar gespeichert.'});
      return updated;
    }catch(error){
      setResult({id,message:(error as Error).message,error:true});
    }finally{setBusy(false)}
  }
  return <Context.Provider value={{admin,cashier,busy,drafts,draft,send,result}}>{children}</Context.Provider>;
}

export function useNotes(){
  const ctx=useContext(Context);
  if(!ctx)throw new Error('NotesProvider fehlt.');
  return ctx;
}

const dateTime=new Intl.DateTimeFormat('de-AT',{
  day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Vienna',
});

export function CustomerNotes({c,disabled,onSaved}:{c:Customer;disabled?:boolean;onSaved?:(c:Customer)=>void}){
  const {admin,cashier,busy,drafts,draft,send,result}=useNotes();
  const [removing,ask]=useState('');
  const [expanded,expand]=useState(false);
  const notes=[...(c.notes??[])].reverse();
  const value=drafts[c.id]??'';
  const locked=disabled||busy;
  async function submit(id?:string){
    const updated=await send(c,id);
    if(updated){ask('');onSaved?.(updated)}
  }
  return <section className={s.notes} aria-label="Notizen">
    <h3><MessageSquareText size={16}/> Notizen <span>{notes.length}</span></h3>
    <div className={s.compose}>
      <textarea aria-label={'Kommentar zu '+c.name} placeholder="Kommentar schreiben …" rows={2}
        maxLength={10000} disabled={locked} value={value} onChange={e=>draft(c.id,e.target.value)}
        onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();void submit()}}}/>
      <button type="button" className={s.send} aria-label="Kommentar speichern" title="Kommentar speichern"
        disabled={locked||!value.trim()} onClick={()=>submit()}><Check size={16}/> OK</button>
    </div>
    {cashier&&value.trim()&&<small>Kommentar vor der Zahlung speichern.</small>}
    {result?.id===c.id&&<small role={result.error?'alert':'status'}>{result.message}</small>}
    {notes.length>0&&<ol>
      {(expanded?notes:notes.slice(0,3)).map(note=><li key={note.id}>
        <div className={s.top}>
          <div>
            <strong>{note.author||'Bisheriger Kommentar'}</strong>
            {note.at?<time dateTime={note.at}>{dateTime.format(new Date(note.at))} Uhr</time>
              :<small>Datum und Verfasser nicht erfasst</small>}
          </div>
          {admin&&removing!==note.id&&<button type="button" className={s.trash} aria-label="Notiz löschen"
            title="Notiz löschen" disabled={locked} onClick={()=>ask(note.id)}><Trash2 size={16}/></button>}
        </div>
        {note.round&&<small>Runde „{note.round.name}“</small>}
        <p>{note.text}</p>
        {admin&&removing===note.id&&<div className={s.confirm}>
          <span>{note.round?'Notiz auch am Rundenstopp löschen?':'Diese Notiz löschen?'}</span>
          <button type="button" disabled={locked} onClick={()=>ask('')}>Abbrechen</button>
          <button type="button" className={s.trash} disabled={locked} onClick={()=>submit(note.id)}>Löschen bestätigen</button>
        </div>}
      </li>)}
    </ol>}
    {notes.length>3&&<button type="button" className={s.more} onClick={()=>expand(!expanded)}>
      {expanded?'Weniger anzeigen':'Alle '+notes.length+' Notizen anzeigen'}
    </button>}
  </section>;
}
