'use client';
import {useEffect,useState} from 'react';
import {Modal} from './ui';
import {CheckCircle2,DatabaseBackup,Download,Loader2,ArchiveRestore} from 'lucide-react';
type Api=(path:string,method?:string,body?:unknown)=>Promise<any>;
type Restore={id:string;status:string;step:string;target:string;error?:string;safety_backup?:string};
type Job={id:string;status:'running'|'ready'|'failed'|'downloading';filename:string;expires_at:string;bytes?:number;error?:string};
function ServerTransfer(){
 return <section className="panel server-transfer">
  <div className="panel-heading"><div><h2>Serverumzug mit allen Konten und 2FA</h2>
    <p>Eine verschlüsselte Datei für die gesamte Kundenraum-Installation</p></div><ArchiveRestore size={24}/></div>
  <div className="panel-text">
   <p>Das Umzugsbackup enthält beide Datenbanken, alle Keycloak-Konten mit Passwörtern und 2FA, Telegram-Einstellungen, Schlüssel, Zertifikate und Docker-Images.</p>
   <h3>Serverassistent für Windows</h3>
   <p>Öffne den Starter, gib deinen SSH-Zugang ein und öffne den persönlichen Link im Browser. Lass das Fenster bis zum Abschluss geöffnet.</p>
   <p><a className="button primary" href="/Kundenraum-Start.cmd" download><Download size={17}/> Windows-Starter laden</a></p>
   <p><strong>1 · Bisheriger Server</strong> – Schlüssel separat speichern und das vollständige Backup herunterladen. Für den Umzug „gestoppt lassen“ auswählen.</p>
   <p><strong>2 · Neuer Server</strong> – Auf dem vorbereiteten, leeren Ziel „Backup importieren“ wählen, .tar.age und Schlüssel bereitstellen, Bestand prüfen und die bisherige Domain bestätigen.</p>
   <p className="small muted">Voraussetzungen sind Windows mit OpenSSH, SSH-Zugang mit sudo und eine Standardinstallation unter /opt/kundenraum mit Docker, Python 3 und age. Auf dem Ziel nur dieselbe Projektversion bereitstellen. Keine .env anlegen. Der Assistent öffnet keinen öffentlichen Installationszugang.</p>
   <details><summary>Umzug über die Serverkonsole</summary>
    <p>Auf beiden Linux-Servern werden Docker Compose und <code>age</code> benötigt. Führe die Befehle im Ordner <code>kundenverwaltung/kundenverwaltung</code> aus.</p>
    <h3>1. Auf dem bisherigen Server sichern</h3>
    <p>Plane eine Wartung ein. Mit <code>--stop</code> bleibt die Anwendung nach erfolgreicher Sicherung aus. Für eine Sicherung mit automatischem Wiederanlauf lasse <code>--stop</code> weg.</p>
    <pre>sudo bash scripts/server-transfer.sh create --stop</pre>
    <p>Übertrage die erzeugte Datei aus <code>backups/</code> und bewahre die Passphrase getrennt auf. Ohne sie lässt sich die Datei nicht öffnen.</p>
    <h3>2. Auf dem neuen Server einspielen</h3>
    <p>Stelle dieselbe Projektversion ohne eingerichtete <code>.env</code> und ohne bestehende Datenvolumes bereit. Ersetze den Beispielpfad durch den Pfad zur Datei.</p>
    <pre>sudo bash scripts/server-transfer.sh restore /pfad/zur/Datei.tar.age</pre>
    <p>Prüfe die Domain und melde dich mit deinem bisherigen Passwort und 2FA an. Lass nur den neuen Server aktiv.</p>
   </details>
  </div>
 </section>;
}
export default function DatabaseBackupPanel({api}:{api:Api}){
 const[restoreAvailable,setRestoreAvailable]=useState(false),[target,setTarget]=useState(''),[upload,setUpload]=useState<File|null>(null),[restore,setRestore]=useState<Restore|null>(null),[confirm,setConfirm]=useState(false),[ack,setAck]=useState(false);
 const[available,setAvailable]=useState<boolean|null>(null),[reason,setReason]=useState(''),[job,setJob]=useState<Job|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[downloaded,setDownloaded]=useState(false);
 useEffect(()=>{let live=true;api('backups').then(d=>{if(live){setRestoreAvailable(d.restore_available);setTarget(d.target||'');setAvailable(d.available);setReason(d.reason||'');}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[api]);
 useEffect(()=>{if(job?.status!=='running')return;let live=true;const timer=setInterval(()=>api('backups/'+job.id).then(d=>{if(live){setJob(d);if(d.status==='failed')setError(d.error);}}).catch(e=>{if(live){setError(e.message);setJob(null);}}),1000);return()=>{live=false;clearInterval(timer);};},[api,job?.id,job?.status]);
 useEffect(()=>{if(job?.status==='ready'&&!downloaded)void download();},[job?.id,job?.status]);
 useEffect(()=>{if(!restore||!['validating','restoring'].includes(restore.status))return;const timer=setInterval(()=>api('backups/restore/'+restore.id).then(setRestore).catch(e=>setError(e.message)),1000);return()=>clearInterval(timer);},[api,restore?.id,restore?.status]);
 async function uploadBackup(){if(!upload)return;setError('');setBusy(true);try{const form=new FormData();form.set('file',upload);setRestore(await api('backups/restore','POST',form));setUpload(null);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function confirmBackup(){if(!restore)return;setBusy(true);setError('');try{setRestore(await api('backups/restore/'+restore.id+'/confirm','POST',{confirm:true,target:restore.target}));setConfirm(false);setAck(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function create(){setBusy(true);setError('');setDownloaded(false);try{setJob(await api('backups','POST',{}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function download(){if(!job)return;setBusy(true);setError('');try{const r=await fetch('/api/v1/backups/'+job.id+'/download');if(!r.ok)throw new Error((await r.json()).error?.message||'Download fehlgeschlagen.');const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=job.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);setDownloaded(true);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <><ServerTransfer/><section className="panel database-backup"><div className="panel-heading"><div><h2>Datenbank-Backup</h2><p>Kundendaten als PostgreSQL-Datei (.dump) sichern und wiederherstellen</p></div><DatabaseBackup size={24}/></div><div className="panel-text"><p>Dieser Download enthält Kunden, Servicezeiträume und Änderungsprotokolle. <b>Die Logins und 2FA fehlen.</b> Nutze für einen Serverwechsel das Umzugsbackup oben.</p>{available===false&&<div className="alert">{reason}</div>}<button className="button primary" disabled={!available||busy||job?.status==='running'} onClick={create}>{busy||job?.status==='running'?<Loader2 className="spin" size={17}/>:<DatabaseBackup size={17}/>} Backup erstellen und herunterladen</button>
 {job?.status==='running'&&<p role="status"><Loader2 className="spin" size={16}/> Backup wird serverseitig erstellt. Bitte dieses Fenster geöffnet lassen.</p>}
 {job?.status==='ready'&&!downloaded&&<div className="backup-result" role="status"><CheckCircle2 className="green" size={20}/><div><b>Backup erstellt</b><p>{job.filename} · {Math.ceil((job.bytes||0)/1024)} KiB</p><p>Einmaliger Download bis {new Date(job.expires_at).toLocaleTimeString('de-DE')}.</p><button className="button secondary" disabled={busy} onClick={download}><Download size={17}/> Backup herunterladen</button></div></div>}
 {downloaded&&<p className="green" role="status">Backup heruntergeladen. Die temporäre Serverdatei wurde entfernt.</p>}{error&&<div className="alert danger" role="alert">{error}</div>}
 <hr/><h3>Backup hochladen und wiederherstellen</h3><p>Wähle eine <b>.dump</b>-Datei aus dem Web-Download mit maximal 50 MiB. Zieldatenbank <b>{target||'Nicht verfügbar'}</b>.</p><p>Die Wiederherstellung ersetzt den aktuellen Datenstand. Melde dich unmittelbar vorher erneut als Administrator an. Sicherheitsbackups bleiben im Servervolume erhalten.</p><a className="button secondary" href="/api/auth/login?returnTo=/einstellungen">Für Wiederherstellung erneut anmelden</a>{!restoreAvailable&&<p>Separate Restore-Datenbank noch nicht eingerichtet.</p>}<label className="field"><span>PostgreSQL-Backup (.dump)</span><input type="file" accept=".dump,application/octet-stream" disabled={!restoreAvailable||busy||Boolean(restore&&['validating','restoring'].includes(restore.status))} onChange={e=>setUpload(e.target.files?.[0]||null)}/></label><button className="button secondary" disabled={!upload||busy||!restoreAvailable} onClick={uploadBackup}>Backup hochladen und prüfen</button>{restore&&<div role="status"><p><b>{restore.step}</b></p>{restore.error&&<p className="alert danger">{restore.error}</p>}{restore.safety_backup&&<p>Sicherheitsbackup: {restore.safety_backup}</p>}{restore.status==='ready'&&<button className="button destructive" onClick={()=>{setConfirm(true);setAck(false);}}>Backup hochladen und wiederherstellen</button>}</div>}{confirm&&restore&&<Modal title="Backup wiederherstellen?" onClose={()=>setConfirm(false)}><div className="modal-content"><p>Zieldatenbank: <b>{restore.target}</b></p><p>Der aktuelle Datenstand wird durch das geprüfte Backup ersetzt. Schreibzugriffe und Versandjobs pausieren während der Umschaltung. Unmittelbar vorher wird automatisch ein Sicherheitsbackup erstellt.</p><label className="check-label"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/> Ich bestätige ausdrücklich, dass der aktuelle Datenstand ersetzt wird.</label></div><div className="modal-actions"><button className="button secondary" onClick={()=>setConfirm(false)}>Abbrechen</button><button className="button destructive" disabled={!ack||busy} onClick={confirmBackup}>Wiederherstellung bestätigen</button></div></Modal>}
 <p className="small muted">Zugriff nur für deine angemeldete Administratorsitzung. Temporäre Sicherungen werden nach dem Download oder spätestens nach 15 Minuten bereinigt. Bewahre die Sicherungen geschützt auf.</p></div></section></>;
}
