'use client';
import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowRight, Check, CheckCircle2, CloudDownload, Download, GitBranch, HardDrive, KeyRound, Loader2, RefreshCw, ShieldCheck} from 'lucide-react';
import type {UpdateState} from '@/lib/server-updates';
import {Modal} from './ui';
import styles from './server-update.module.css';

type Api = (path:string, method?:string, body?:unknown) => Promise<UpdateState>;
type Job = Extract<UpdateState,{enabled:true}>;
type Picker = {showSaveFilePicker?: (options:{suggestedName:string})=>Promise<FileSystemFileHandle>};
const phases: Record<string,string> = {
  preflight:'Voraussetzungen prüfen', '01-snapshot':'Bisherigen Serverstand sichern',
  '02-source':'Geprüfte GitHub-Version übernehmen', '03-build':'Neue Docker-Images bauen',
  '04-stop':'Dienste für die Wartung anhalten', '05-backups':'Beide Datenbanken erneut sichern',
  '06-databases':'Datenbanken und Anmeldung starten', '07-migration':'Datenbank aktualisieren',
  '08-keycloak':'Logins und Rollen abgleichen', '09-counts':'Datenbestand prüfen',
  '10-activate':'Neue Version aktivieren', '11-health':'Erreichbarkeit prüfen', complete:'Update abgeschlossen',
};
const login = '/api/auth/login?returnTo=' + encodeURIComponent('/einstellungen?tab=updates');
const size = (n:number) => (n/1024/1024).toLocaleString('de-DE',{maximumFractionDigits:1})+' MiB';
const proofKey = (job:Job) => 'update-saved-' + job.id;

async function receipt(file:File, job:Job) {
  if (file.size !== job.bytes || file.size < 128) throw Error('Die Dateigröße stimmt nicht. Bitte das vollständige Backup auswählen.');
  const bytes = new Uint8Array(await file.slice(-32).arrayBuffer());
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

function Setup() {
  return <div className={styles.setup}>
    <h3>Updatedienst nicht erreichbar</h3>
    <p>Für Updates über die Oberfläche braucht der Linux-Server einmalig den lokalen Updatedienst. Die lokale Entwicklungsumgebung unterstützt keine Serverupdates.</p>
    <details><summary>Einrichtung auf dem Server</summary>
      <p>Nach der ersten Installation dieser Version im Kundenraum-Ordner ausführen.</p>
      <pre>sudo apt install age python3{'\n'}sudo bash scripts/install-gui-updates.sh</pre>
      <p>Den ausgegebenen privaten Schlüssel getrennt vom Server sichern. Falls der Dienst schon eingerichtet war, seinen Status auf dem Server prüfen.</p>
    </details>
  </div>;
}

export default function ServerUpdate({api}:{api:Api}) {
  const [state,setState] = useState<UpdateState>();
  const [error,setError] = useState('');
  const [offline,setOffline] = useState(false);
  const [busy,setBusy] = useState(false);
  const [modal,setModal] = useState<'backup'|'install'|null>(null);
  const [saved,setSaved] = useState('');
  const [progress,setProgress] = useState<number|null>(null);
  const pending = useRef<{handle?:FileSystemFileHandle;id:string}|null>(null);
  const job = state?.enabled ? state : undefined;
  const status = job?.status;
  const running = status === 'checking' || status === 'preparing' || status === 'installing';

  const remember = useCallback(async (file:File, item:Job) => {
    const value = await receipt(file,item);
    setSaved(value);
    sessionStorage.setItem(proofKey(item),value);
  },[]);

  const download = useCallback(async (item:Job, handle?:FileSystemFileHandle) => {
    if (!item.filename || !item.bytes) return;
    const url = '/api/v1/updates/'+item.id+'/download';
    setError('');
    if (!handle) {
      // The native download manager streams directly to disk. Select the saved file
      // afterwards to confirm completion without uploading its contents.
      const a = document.createElement('a');
      a.href=url;
      a.download=item.filename;
      a.click();
      return;
    }
    setProgress(0);
    try {
      const response = await fetch(url);
      const length = response.headers.get('Content-Length');
      if (!response.ok || !response.body || (length !== null && Number(length) !== item.bytes))
        throw Error('Download nicht verfügbar. Bitte erneut versuchen.');
      const output = await handle.createWritable();
      let bytes = 0;
      const total = item.bytes;
      await response.body.pipeThrough(new TransformStream({
        transform(chunk:Uint8Array,controller) {
          bytes += chunk.byteLength;
          if (bytes > total) throw Error('Sicherung größer als erwartet.');
          controller.enqueue(chunk);
          setProgress(Math.floor(bytes/total*100));
        }
      })).pipeTo(output);
      if (bytes !== total) throw Error('Unvollständige Sicherung.');
      await remember(await handle.getFile(),item);
    } catch {
      setError('Backup nicht vollständig gespeichert. Bitte erneut herunterladen. Das Update wurde nicht gestartet.');
    } finally {setProgress(null);}
  },[remember]);

  const shouldPoll = !busy && (!state || running || offline);
  useEffect(()=>{
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await api('updates');
        if (!live) return;
        if (!next.enabled && running) throw Error('Dienst startet neu.');
        setOffline(false);
        setState(next);
        if (!next.enabled) return;
        if (next.status === 'ready' && next.own) {
          setSaved(sessionStorage.getItem(proofKey(next)) || '');
          if (pending.current && pending.current.id === next.id) {
            const handle = pending.current.handle;
            pending.current = null;
            void download(next,handle);
          }
        }
        if (['checking','preparing','installing'].includes(next.status)) timer=setTimeout(poll,2500);
      } catch {
        if (!live) return;
        setOffline(true);
        timer=setTimeout(poll,5000);
      }
    }
    if (shouldPoll) void poll();
    return ()=>{live=false;clearTimeout(timer);};
  },[api,download,running,shouldPoll]);

  async function pick(name:string) {
    return (window as Picker).showSaveFilePicker?.({suggestedName:name});
  }
  async function repeatDownload(item:Job) {
    try {await download(item,await pick(item.filename!));}
    catch (e) {if ((e as Error).name !== 'AbortError') setError('Speicherort nicht verfügbar.');}
  }
  async function run(action:'check'|'backup'|'install') {
    setError('');setBusy(true);setModal(null);
    try {
      if (action === 'backup' && job?.id) {
        const handle = await pick('kundenraum-'+new Date().toISOString().slice(0,10)+'-'+job.current?.slice(0,8)+'.tar.age');
        pending.current = {handle,id:job.id};
      }
      const body = action === 'check' ? {} : {id:job?.id,confirm:true,...(action === 'install' && {receipt:saved})};
      const next = await api('updates/'+action,'POST',body);
      setState(next);
      setSaved('');
      if (job?.id) sessionStorage.removeItem(proofKey(job));
    } catch (e) {
      pending.current=null;
      if ((e as Error).name !== 'AbortError') {
        setError((e as Error).message);
        if (job && action === 'install' && (e as Error).message.includes('vollständige Sicherung')) {
          setSaved('');sessionStorage.removeItem(proofKey(job));
        }
        setState(undefined);
      }
    } finally {setBusy(false);}
  }
  function refresh() {setState(undefined);setError('');}

  const step = status === 'complete' || status === 'installing' || saved ? 2 :
    status === 'available' || status === 'preparing' || status === 'ready' ? 1 : 0;
  const text = status === 'checking' ? 'GitHub wird geprüft …' :
    status === 'preparing' ? 'Vollständiges Serverbackup wird erstellt …' :
    status === 'installing' ? phases[job?.phase || ''] || 'Update läuft …' : '';
  const checkButton = <button className="button primary" disabled={busy} onClick={()=>void run('check')}><RefreshCw size={16}/>Auf Updates prüfen</button>;
  const reauth = <a className="button primary" href={login}>Als Administrator neu anmelden <ArrowRight size={16}/></a>;

  return <section className={'panel '+styles.panel}>
    <div className={styles.banner}>
      <div className={styles.logo}><CloudDownload size={26}/></div>
      <div><h2>Serverupdate</h2><p><GitBranch size={14}/> Marksn1230/KundenDB · master</p></div>
      {job?.current && <div className={styles.build}>Installiert <code>{job.current.slice(0,8)}</code></div>}
    </div>
    <div className={styles.steps}>
      {['GitHub prüfen','Backup speichern','Update installieren'].map((name,i)=>
        <div key={name} data-active={i<=step}><span>{i<step || status==='complete' ? <Check size={15}/> : i+1}</span>{name}</div>)}
    </div>
    <div className={styles.body}>
      {!state && !offline && <p role="status">Updatedienst wird geprüft …</p>}
      {state && !state.enabled && <><Setup/><button className="button secondary" onClick={refresh}>Erneut verbinden</button></>}
      {offline && <p role="status" className={styles.notice}>Server vorübergehend nicht erreichbar. Die Verbindung wird automatisch wiederhergestellt. Bitte dieses Fenster geöffnet lassen.</p>}
      {job && <>
        {running && <><h3 role="status"><Loader2 className="spin" size={18}/>{text}</h3>
          {status !== 'checking' && <p>Die Anwendung ist während der Wartung kurz nicht erreichbar. Der Vorgang läuft auf dem Server weiter.</p>}</>}
        {status==='idle' && <><h3>Neue Version von GitHub abrufen</h3>
          <p>Vor der Installation wird ein verschlüsseltes Backup des gesamten Servers auf deinem Gerät gespeichert.</p>{checkButton}</>}
        {status==='current' && <><h3><CheckCircle2 size={20}/>Dein Server ist aktuell</h3><p>Auf GitHub liegt derselbe Stand wie auf dem Server.</p>{checkButton}</>}
        {status==='available' && <>
          <h3>Update verfügbar <code>{job.target?.slice(0,8)}</code></h3>
          <p>Die installierte Version bleibt aktiv, bis du das Backup gespeichert und die Installation bestätigt hast.</p>
          {!job.own ? checkButton : !job.fresh ? reauth :
            <button className="button primary" disabled={busy} onClick={()=>setModal('backup')}><Download size={16}/>Backup erstellen und herunterladen</button>}
        </>}
        {status==='ready' && !job.own && <p>Ein anderes Administratorkonto hat ein Update vorbereitet.</p>}
        {status==='ready' && job.own && <>
          <h3><HardDrive size={19}/>{saved ? 'Backup gespeichert' : progress!==null ? 'Backup wird gespeichert …' : 'Backup zum Speichern bereit'}</h3>
          <p>{size(job.bytes!)} · Update verfügbar bis {new Date(job.expires!*1000).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})} Uhr</p>
          {progress!==null ? <progress max={100} value={progress} aria-label="Downloadfortschritt"/> :
            saved ? (!job.fresh ? reauth : <button className="button primary" disabled={busy} onClick={()=>setModal('install')}>Update installieren<ArrowRight size={16}/></button>) :
            <><button className="button secondary" onClick={()=>void repeatDownload(job)}><Download size={16}/>Backup herunterladen</button>
              <label className="field"><span>Gespeicherte .tar.age-Datei bestätigen</span>
                <input type="file" accept=".age" onChange={async e=>{
                  const file=e.target.files?.[0];if(!file)return;
                  try{setError('');await remember(file,job);}catch(err){setError((err as Error).message);}
                }}/>
              </label>
              <p>Wähle die fertige Datei aus deinem Downloadordner. Die Prüfung erfolgt lokal, ohne die Datei hochzuladen.</p>
              <button className="text-button" disabled={busy} onClick={()=>void run('check')}>Neue Prüfung starten</button></>}
        </>}
        {status==='complete' && <><h3><CheckCircle2 size={21}/>Update erfolgreich installiert</h3>
          <p>Der Server ist erreichbar. Die Datenbankprüfung wurde erfolgreich abgeschlossen.</p>
          <div className={styles.buttons}><button className="button primary" onClick={()=>window.location.reload()}>Neue Version laden</button>{checkButton}</div></>}
        {status==='failed' && <><div className="alert danger" role="alert">{job.error}</div>{checkButton}</>}
      </>}
      {error && <div className="alert danger" role="alert">{error}</div>}
    </div>
    <div className={styles.foot}>
      <ShieldCheck size={20}/><p><b>Verschlüsselte Serversicherung</b>Beide Datenbanken mit Kunden, Logins und 2FA, Serverkonfiguration, Zertifikate und Docker-Images sind enthalten. Bewahre den privaten Wiederherstellungsschlüssel getrennt auf.</p>
    </div>
    {modal && <Modal title={modal==='backup'?'Serverbackup erstellen?':'Update installieren?'} onClose={()=>setModal(null)}>
      <div className="modal-content">
        {modal==='backup' ? <>
          <p>Während der Sicherung pausieren die Dienste kurz. Die Datei kann mehrere Gigabyte groß sein. Lass dieses Fenster für den Download geöffnet.</p>
          <p className={styles.notice}><KeyRound size={18}/>Für die Wiederherstellung brauchst du die bei der Einrichtung erzeugte Datei update-recovery.key.</p>
        </> : <>
          <p>Der Server aktualisiert sich auf den geprüften GitHub-Stand <b>{job?.target?.slice(0,8)}</b>. Während des Neustarts ist die Anwendung kurz nicht erreichbar.</p>
          <p>Für die Dauer der Wartung bitte keine weiteren Änderungen oder Wiederherstellungen starten.</p>
        </>}
      </div>
      <div className="modal-actions"><button className="button secondary" onClick={()=>setModal(null)}>Abbrechen</button>
        <button className="button primary" disabled={busy} onClick={()=>void run(modal)}>{modal==='backup'?'Backup starten':'Jetzt installieren'}</button>
      </div>
    </Modal>}
  </section>;
}
