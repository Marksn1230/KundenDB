'use client';
import {useEffect, useId, useRef, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import s from './copy-phone.module.css';

export default function CopyPhone({phone,empty='—'}:{phone:string;empty?:string}) {
  const value=useRef<HTMLSpanElement>(null);
  const numberId=useId();
  const [feedback,setFeedback]=useState<'copied'|'manual'|null>(null);
  useEffect(()=>{
    if (!feedback) return;
    const timer=setTimeout(()=>setFeedback(null),feedback==='copied'?1800:4500);
    return ()=>clearTimeout(timer);
  },[feedback]);

  if (!phone) return <>{empty}</>;
  async function copy() {
    try {
      await navigator.clipboard.writeText(phone);
      setFeedback('copied');
    } catch {
      // Clipboard access may be unavailable or blocked. Select just the number.
      if (value.current) window.getSelection()?.selectAllChildren(value.current);
      setFeedback('manual');
    }
  }

  return <span className={s.wrap}>
    <button className={s.button} data-copied={feedback==='copied'} type="button" onClick={copy} title="Telefonnummer kopieren"
      aria-label="Telefonnummer kopieren" aria-describedby={numberId}>
      <span ref={value} id={numberId}>{phone}</span>
      {feedback==='copied'?<Check size={13} strokeWidth={3} aria-hidden/>:<Copy size={13} aria-hidden/>}
    </button>
    <span aria-live="polite" className={s.notice}>
      {feedback==='copied'?'Telefonnummer kopiert':feedback==='manual'?'Bitte manuell kopieren':''}
    </span>
  </span>;
}
