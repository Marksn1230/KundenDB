'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';

// The cross-site redirect does not carry the Strict session cookie. Finish the
// OAuth flow with a same-origin POST after this document has loaded.
export default function GoogleContactsCallback() {
  const started=useRef(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if (started.current) return;
    started.current=true;
    const params=new URLSearchParams(location.search);
    history.replaceState(null,'',location.pathname);
    async function finish() {
      const code=params.get('code'), state=params.get('state');
      if (!code || !state) {location.replace('/kunden?google=abgebrochen');return;}
      const me=await fetch('/api/v1/me',{cache:'no-store'}).then(r=>r.json());
      if (!me.user?.csrf || me.user.role!=='admin') {
        setMessage('Bitte als Administrator anmelden und die Verbindung erneut starten.');
        return;
      }
      const result=await fetch('/api/v1/google-contacts/finish',{
        method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':me.user.csrf},
        body:JSON.stringify({code,state}),
      });
      if (result.ok) location.replace('/kunden?google=verbunden');
      else setMessage((await result.json()).error?.message || 'Google konnte nicht verbunden werden.');
    }
    void finish().catch(()=>setMessage('Die Verbindung wurde unterbrochen. Bitte versuche es erneut.'));
  },[]);
  return <>
    <h1>Google Kontakte</h1>
    <p role="status">{message || 'Dein Google-Konto wird verbunden …'}</p>
    {message && <Link prefetch={false} className="button primary" href="/kunden?google=abgebrochen">Zurück zu den Kunden</Link>}
  </>;
}
