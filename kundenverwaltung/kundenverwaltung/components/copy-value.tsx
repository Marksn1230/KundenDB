'use client';
import {useEffect, useId, useRef, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import type {Customer} from '@/lib/domain';
import s from './copy-value.module.css';

export function CopyPhone({phone,empty}:{phone:string;empty?:string}) {
  return <CopyValue label="Telefonnummer" value={phone} empty={empty}/>;
}

export function CopyNumber({number}:{number:string}) {
  return <CopyValue label="Kundennummer" value={number}/>;
}

export function CopyMac({customer,empty}:{customer:Pick<Customer,'mac_address'|'mac_mode'>;empty?:string}) {
  return <CopyValue label={customer.mac_mode==='identifier'?'Kennung':'MAC-Adresse'} value={customer.mac_address} empty={empty}/>;
}

function CopyValue({label,value,empty='—'}:{label:string;value:string;empty?:string}) {
  const text=useRef<HTMLSpanElement>(null);
  const valueId=useId();
  const [feedback,setFeedback]=useState<'copied'|'manual'|null>(null);
  useEffect(()=>{
    if (!feedback) return;
    const dismiss=()=>setFeedback(null);
    const timer=setTimeout(dismiss,feedback==='copied'?1800:4500);
    document.addEventListener('kundenraum:copy',dismiss);
    return ()=>{
      clearTimeout(timer);
      document.removeEventListener('kundenraum:copy',dismiss);
    };
  },[feedback]);

  if (!value) return <>{empty}</>;
  async function copy() {
    // Dismiss the previous notice when several fields are copied in succession.
    document.dispatchEvent(new Event('kundenraum:copy'));
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('copied');
    } catch {
      if (text.current) window.getSelection()?.selectAllChildren(text.current);
      setFeedback('manual');
    }
  }

  return <span className={s.wrap}>
    <button className={s.button} data-copied={feedback==='copied'} type="button" onClick={copy} title={label+' kopieren'}
      aria-label={label+' kopieren'} aria-describedby={valueId}>
      <span ref={text} id={valueId}>{value}</span>
      {feedback==='copied'?<Check size={13} strokeWidth={3} aria-hidden/>:<Copy size={13} aria-hidden/>}
    </button>
    <span aria-live="polite" className={s.notice}>
      {feedback==='copied'?label+' kopiert':feedback==='manual'?'Bitte manuell kopieren':''}
    </span>
  </span>;
}
