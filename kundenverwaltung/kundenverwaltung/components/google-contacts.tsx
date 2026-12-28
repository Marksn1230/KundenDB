'use client';

import {useEffect,useRef,useState} from 'react';
import {Check,CheckCircle2,ContactRound,Copy,ExternalLink,FileUp,Loader2,RefreshCw,ShieldCheck,Smartphone,Unlink} from 'lucide-react';
import {Modal} from './ui';
import styles from './google-contacts.module.css';

type Api=(path:string,method?:string,body?:unknown)=>Promise<unknown>;
type Receipt={at:string;created:number;updated:number};
type Status={email:string|null;redirectUri:string;last:Receipt|null};
type Change={name:string;phone:string;action:'create'|'update'};
type Preview={id:string;changes:Change[];counts:{
  contacts:number;create:number;update:number;unchanged:number;protected:number;skipped:number;withoutMac:number;shared:number;retained:number;
}};
type Client={client_id:string;client_secret:string};

function SamsungHelp() {
  return <details className={styles.help}>
    <summary><Smartphone size={16}/> Automatischen Abruf auf Samsung ausschalten</summary>
    <p>Dein Galaxy kann Änderungen von Google automatisch abrufen. Für einen manuellen Abruf öffne <b>Einstellungen → Konten und Sicherung → Konten verwalten → dein Google-Konto → Kontosynchronisierung</b> und schalte dort „Kontakte“ aus.</p>
    <p>Wähle zum Abrufen in der App Google Kontakte dasselbe Konto und ziehe die Liste nach unten. <a href="https://support.google.com/contacts/answer/2753077?co=GENIE.Platform%3DAndroid&hl=de" rel="noreferrer" target="_blank">Google-Anleitung</a></p>
  </details>;
}

function Setup({uri,connect,busy}:{uri:string;connect:(client:Client)=>void;busy:boolean}) {
  const [client,setClient]=useState<Client|null>(null);
  const [problem,setProblem]=useState('');
  const [copied,setCopied]=useState(false);
  async function load(file?:File) {
    setProblem('');setClient(null);
    if (!file) return;
    try {
      if (file.size>32768) throw Error();
      const {web}=JSON.parse(await file.text());
      if (!web || typeof web.client_id!=='string' || typeof web.client_secret!=='string') throw Error();
      if (web.redirect_uris?.length && !web.redirect_uris.includes(uri)) {
        setProblem('Die Weiterleitungs-URI fehlt in der Datei. Bitte in Google Cloud ergänzen und die JSON-Datei erneut herunterladen.');
        return;
      }
      setClient({client_id:web.client_id,client_secret:web.client_secret});
    } catch {setProblem('Bitte die JSON-Datei eines Google OAuth-Clients vom Typ Webanwendung auswählen.');}
  }
  return <div className={styles.setup}>
    <h3>Einmalig einrichten</h3>
    <ol>
      <li>Aktiviere die <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noreferrer">Google People API <ExternalLink size={12}/></a>. Im Testbetrieb dein Google-Konto als Testnutzer hinzufügen.</li>
      <li>Erstelle einen <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">OAuth-Client <ExternalLink size={12}/></a> vom Typ <b>Webanwendung</b>. Trage diese autorisierte Weiterleitungs-URI ein.
        <div className={styles.uri}>
          <code>{uri}</code>
          <button type="button" className="icon-button" aria-label="Weiterleitungs-URI kopieren" onClick={async()=>{
            try {await navigator.clipboard.writeText(uri);setCopied(true);} catch {setProblem('Bitte die Adresse markieren und kopieren.');}
          }}>{copied ? <Check size={16}/> : <Copy size={16}/>}</button>
        </div>
      </li>
      <li>Lade die Clientdatei bei Google herunter und wähle sie hier aus.</li>
    </ol>
    <label className={styles.upload}>
      {client ? <CheckCircle2 size={18}/> : <FileUp size={18}/>}
      {client ? 'Clientdatei erkannt' : 'Google-Clientdatei auswählen (.json)'}
      <input type="file" accept=".json,application/json" aria-label="Google-Clientdatei" disabled={busy} onChange={event=>void load(event.target.files?.[0])}/>
    </label>
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <p>Google fragt nach Zugriff auf deine Kontakte. Kundenraum speichert die Zugangsdaten verschlüsselt und überträgt erst nach deiner Bestätigung Änderungen.</p>
    <button className="button primary" disabled={!client||busy} onClick={()=>client && connect(client)}>Google-Konto verbinden</button>
  </div>;
}

function Details({preview}:{preview:Preview}) {
  const c=preview.counts;
  const [limit,setLimit]=useState(10);
  const example=preview.changes[0];
  return <>
    <div className={styles.metrics}>
      <div><b>{c.create}</b>Neu</div>
      <div><b>{c.update}</b>Änderungen</div>
      <div><b>{c.unchanged}</b>Unverändert</div>
    </div>
    {example && <details className={styles.sample}>
      <summary>
        <ContactRound size={23}/>
        <span><small>{preview.changes.length===1 ? 'Kontakt ansehen' : 'Alle '+preview.changes.length+' Änderungen ansehen'}</small>
          <span className={styles.first}><strong>{example.name}</strong>{example.phone}</span></span>
      </summary>
      <ul>{preview.changes.slice(0,limit).map(item=><li key={item.phone}>
        <small>{item.action==='create' ? 'Neu' : 'Aktualisieren'}</small>
        <div><strong>{item.name}</strong>{item.phone}</div>
      </li>)}</ul>
      {limit<preview.changes.length && <button className="button secondary" onClick={()=>setLimit(limit+25)}>Weitere anzeigen</button>}
    </details>}
    <div className={styles.notes}>
      {c.protected>0 && <p><b>{c.protected}</b> {c.protected===1 ? 'Kontakt geschützt' : 'Kontakte geschützt'} · belegt oder nicht eindeutig</p>}
      {c.skipped>0 && <p><b>{c.skipped}</b> ohne gültige Handynummer übersprungen</p>}
      {c.shared>0 && <p><b>{c.shared}</b> {c.shared===1 ? 'Handynummer' : 'Handynummern'} für mehrere Kunden</p>}
      {c.withoutMac>0 && <p><b>{c.withoutMac}</b> ohne MAC oder Kennung, nur mit Kundennummer</p>}
      {c.retained>0 && <p><b>{c.retained}</b> frühere Kontakte bleiben bei Google erhalten.</p>}
    </div>
    {!c.create && !c.update && <b>Keine übertragbaren Änderungen.</b>}
  </>;
}

export default function GoogleContacts({api}:{api:Api}) {
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<Status>();
  const [preview,setPreview]=useState<Preview>();
  const [receipt,setReceipt]=useState<Receipt>();
  const [remove,setRemove]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const opened=useRef(false);

  async function run(action:'status'|'connect'|'preview'|'sync'|'disconnect',client?:Client) {
    if (busy) return;
    setError('');setBusy(action);
    try {
      const prefix='google-contacts';
      if (action==='status') setStatus(await api(prefix) as Status);
      if (action==='connect') {
        const {url}=await api(prefix+'/connect','POST',client?{client}:{}) as {url:string};
        window.location.assign(url);
      }
      if (action==='disconnect') {
        await api(prefix+'/disconnect','POST',{confirm:true});
        setStatus(await api(prefix) as Status);
        setRemove(false);setPreview(undefined);setReceipt(undefined);
      }
      if (action==='preview') {
        setReceipt(undefined);setPreview(undefined);
        setPreview(await api(prefix+'/preview','POST',{}) as Preview);
      }
      if (action==='sync' && preview) {
        const result=await api(prefix+'/sync','POST',{confirm:true,id:preview.id}) as Receipt;
        setReceipt(result);setPreview(undefined);
        setStatus(prev=>prev && {...prev,last:result});
      }
    } catch(e) {
      if (action==='sync') setPreview(undefined);
      setError((e as Error).message);
    } finally {setBusy('');}
  }

  function show() {
    setStatus(undefined);setPreview(undefined);setReceipt(undefined);setRemove(false);setOpen(true);
    void run('status');
  }
  useEffect(()=>{
    const url=new URL(location.href);
    const result=url.searchParams.get('google');
    if ((result!=='verbunden' && result!=='abgebrochen') || opened.current) return;
    opened.current=true;
    url.searchParams.delete('google');
    window.history.replaceState(window.history.state,'',url);
    void api('google-contacts').then(data=>{
      setStatus(data as Status);
      if (result==='abgebrochen') setError('Die Google-Anmeldung wurde abgebrochen.');
    }).catch(e=>setError(e.message)).finally(()=>setOpen(true));
  },[api]);

  const connected=status?.email;
  const changes=preview && preview.counts.create+preview.counts.update;
  return <>
    <button type="button" className="button primary" onClick={show}><RefreshCw size={16}/>Google Kontakte</button>
    {open && <Modal title="Google Kontakte" subtitle="Kundenraum → Google → Samsung" onClose={()=>{if (!busy) setOpen(false);}}>
      <div className={'modal-content '+styles.content}>
        {status && !connected && <Setup uri={status.redirectUri} busy={!!busy} connect={client=>void run('connect',client)}/>}
        {status && connected && <>
          <div className={styles.account}>
            <span className={styles.avatar}>{connected.charAt(0).toUpperCase()}</span>
            <div><small>Verbundenes Konto</small><strong>{connected}</strong></div>
            <button type="button" className="icon-button" disabled={!!busy} aria-label="Google-Konto trennen" title="Konto trennen" onClick={()=>setRemove(true)}><Unlink size={16}/></button>
          </div>
          {remove ? <>
            <h3>Google-Konto trennen?</h3>
            <p>Kundenraum entfernt die Zugangsdaten. Die Kontakte bei Google und ihre verschlüsselten Zuordnungen in Kundenraum bleiben erhalten. Die Freigabe kannst du in <a target="_blank" rel="noreferrer" href="https://myaccount.google.com/connections">deinem Google-Konto</a> widerrufen.</p>
          </> : <>
            {receipt && <div className={styles.done} role="status"><CheckCircle2 size={22}/><div>
              <strong>Abgleich abgeschlossen</strong><p>{receipt.created} neu · {receipt.updated} aktualisiert</p>
              <a href="https://contacts.google.com/" target="_blank" rel="noreferrer">Google Kontakte öffnen <ExternalLink size={12}/></a>
            </div></div>}
            {preview && <Details preview={preview}/>}
            {!preview && !receipt && <>
              <h3>Alle Kunden mit Handynummer</h3>
              <p>Die Vorschau vergleicht alle Kunden mit deinen Google-Kontakten, auch bei aktiver Suche oder Auswahl. Im Kontaktnamen steht die Kundennummer mit MAC-Adresse oder Benutzername. Bei ausgeschalteter MAC-Prüfung wird die freie Kennung an Google übertragen, sobald du bestätigst.</p>
              {status.last && <p>Letzter Abgleich am {new Date(status.last.at).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'})} Uhr</p>}
            </>}
            <div className={styles.manual}><ShieldCheck size={19}/><div>
              <b>Nur auf Knopfdruck</b>
              <p>Erst „Jetzt synchronisieren“ überträgt Änderungen. Private Kontakte bleiben unberührt. Es wird nichts gelöscht.</p>
            </div></div>
          </>}
        </>}
        {busy && <div className={styles.wait} role="status"><Loader2 className="spin" size={16}/>{busy==='sync' ? 'Übertrage Kontakte …' : busy==='preview' ? 'Prüfe Kontakte …' : 'Bitte warten …'}</div>}
        {error && <div className={styles.problem} role="alert">{error}</div>}
        {!remove && <SamsungHelp/>}
      </div>
      <div className="modal-actions">
        <button className="button secondary" disabled={!!busy} onClick={()=>remove ? setRemove(false) : setOpen(false)}>{remove ? 'Abbrechen' : 'Schließen'}</button>
        {remove ? <button className="button destructive" disabled={!!busy} onClick={()=>void run('disconnect')}>Konto trennen</button> :
          connected && <>
            {error && <button className="text-button" disabled={!!busy} onClick={()=>void run('connect')}>Erneut verbinden</button>}
            {changes ? <button className="button primary" disabled={!!busy} onClick={()=>void run('sync')}><RefreshCw size={15}/>Jetzt synchronisieren</button> :
              <button className="button primary" disabled={!!busy} onClick={()=>void run('preview')}>{preview||receipt ? 'Erneut prüfen' : 'Vorschau erstellen'}</button>}
          </>}
      </div>
    </Modal>}
  </>;
}
