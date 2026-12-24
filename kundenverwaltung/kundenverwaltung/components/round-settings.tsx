'use client';
import {useEffect,useState} from 'react';
import {CheckCircle2,Download,MapPinned,RefreshCw} from 'lucide-react';
import {MapCredit,type RoundApi} from './round-route';
import s from './rounds.module.css';

type Status={configured:boolean;requested:boolean;step:string;error:string;checked?:number;next?:number;dataAt?:number;
  bytes?:number;free:number;addresses?:number;old:boolean};
const date=(v?:number,showTime=false)=>v?new Date(v).toLocaleString('de-AT',{dateStyle:'medium',timeStyle:showTime?'short':undefined,timeZone:'Europe/Vienna'}):'–';
const storage=(n?:number)=>!n?'–':n>1e9?(n/1e9).toLocaleString('de-AT',{maximumFractionDigits:1})+' GB':Math.ceil(n/1e6)+' MB';

export default function RoundSettings({api}:{api:RoundApi}){
  const [status,setStatus]=useState<Status>(),[error,fail]=useState(''),[busy,lock]=useState(false);
  const polling=!!status?.step;
  useEffect(()=>{
    let active=true;
    async function read(){
      try{
        const data=await api('settings/rounds') as Status;
        if(active){setStatus(data);fail('')}
      }catch(e){if(active)fail((e as Error).message)}
    }
    void read();
    const timer=setInterval(()=>{if(!document.hidden)void read()},polling?5000:60000);
    return ()=>{active=false;clearInterval(timer)};
  },[api,polling]);
  async function update(){
    lock(true);fail('');
    try{setStatus(await api('settings/rounds','POST',{action:'update'}) as Status)}
    catch(e){fail((e as Error).message)}finally{lock(false)}
  }
  const installed=!!status?.dataAt;
  return <section className={s.root}>
    <div className={s.panel}>
      <div className={s.between}>
        <h2 className={s.actions}><MapPinned size={23}/>Regionale Karten</h2>
        {installed&&<strong className={s.actions}><CheckCircle2 size={17}/>Lokal verfügbar</strong>}
      </div>
      <div className={s.coverage}>
        <small>Routenplanung für Ostösterreich</small>
        <h3>Wien · Niederösterreich · Burgenland</h3>
        <div className={s.figures}>
          <div><small>Kartenstand</small><b>{date(status?.dataAt)}</b></div>
          <div><small>Kartendaten</small><b>{storage(status?.bytes)}</b></div>
          <div><small>Freier Speicher</small><b>{storage(status?.free)}</b></div>
        </div>
      </div>
      <p>Adressen, Fahrzeiten und Umwege werden auf deinem Server berechnet. Google Maps öffnet sich erst über einen Navigationslink. Die Schätzung enthält keine Live-Verkehrsdaten.</p>
      {status?.requested?<div className={s.stack}>
        <div className={s.between}><strong>Automatische Aktualisierung</strong><span>Alle 7 Tage</span></div>
        <div className={s.between}><span>Zuletzt geprüft</span><strong>{date(status.checked,true)}</strong></div>
        <div className={s.between}><span>{status.error?'Nächster Versuch':'Nächste Prüfung'}</span><strong>{date(status.next,true)}</strong></div>
        {status.addresses&&<small>{status.addresses.toLocaleString('de-AT')} Adresseinträge · Die letzte geprüfte Karte bleibt während des Updates verfügbar.</small>}
      </div>:<p>Einmalig installieren, danach wöchentlich automatisch aktualisieren. Download rund 380 MB. Für die Verarbeitung müssen mindestens 3 GiB Speicher frei sein. Die Aufbereitung benötigt vorübergehend rund 1,3 GB zusätzlichen Arbeitsspeicher. Die Installation kann einige Minuten dauern.</p>}
      {status?.step&&<p role="status" className={s.tip}><RefreshCw size={17} className={s.spin}/>{status.step} … Du kannst diese Seite schließen.</p>}
      {status?.old&&<p className={s.warn}>Deine Karte ist älter als 14 Tage. Bitte die nächste Aktualisierung prüfen.</p>}
      {status&&!status.configured&&<p className={s.warn}>Das Kartenmodul fehlt. Bitte Webdienst und Hintergrunddienst mit dem aktuellen Server-Image starten.</p>}
      {(status?.error||error)&&<p role="alert" className={s.warn}>{error||status?.error} {installed&&'Die bisherige Karte ist weiter verfügbar.'}</p>}
      <div className={s.between}>
        <button className={s.primary} type="button" disabled={busy||!status?.configured||!!status?.step} onClick={update}>
          {installed?<RefreshCw size={17}/>:<Download size={17}/>}{installed?'Jetzt aktualisieren':status?.error?'Erneut versuchen':'Karten installieren'}
        </button>
        <MapCredit/>
      </div>
    </div>
  </section>;
}
