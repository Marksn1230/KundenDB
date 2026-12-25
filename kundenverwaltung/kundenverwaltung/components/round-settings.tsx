'use client';
import {useEffect,useState} from 'react';
import {CheckCircle2,Download,MapPinned,RefreshCw} from 'lucide-react';
import {MapCredit,type RoundApi} from './round-route';
import s from './rounds.module.css';

type Status={configured:boolean;requested:boolean;step:string;error:string;checked?:number;next?:number;dataAt?:number;
  bytes?:number;free:number;addresses?:number;old:boolean};
const date=(v?:number,showTime=false)=>v?new Date(v).toLocaleString('de-AT',{dateStyle:'medium',timeStyle:showTime?'short':undefined,timeZone:'Europe/Vienna'}):'–';
const storage=(n?:number)=>!n?'–':n>1e9?(n/1e9).toLocaleString('de-AT',{maximumFractionDigits:1})+' GB':Math.ceil(n/1e6)+' MB';

async function requestStatus(api:RoundApi,method:'GET'|'POST',controller=new AbortController()){
  const timeout=setTimeout(()=>controller.abort(),method==='GET'?15000:20000);
  try{
    const data=await api('settings/rounds',method,method==='POST'?{action:'update'}:undefined,controller.signal) as Status;
    if(!data||typeof data.requested!=='boolean'||typeof data.step!=='string')throw new Error();
    return data;
  }finally{clearTimeout(timeout)}
}

export default function RoundSettings({api}:{api:RoundApi}){
  const [status,setStatus]=useState<Status>(),[error,fail]=useState(''),[busy,lock]=useState(false);
  const [connection,offline]=useState('');
  useEffect(()=>{
    if(busy)return;
    let active=true,reading=false,failures=0,timer:ReturnType<typeof setTimeout>;
    let controller:AbortController|undefined;
    async function read(){
      if(!active||reading||document.hidden)return;
      clearTimeout(timer);
      reading=true;
      let delay=60000;
      try{
        controller=new AbortController();
        const data=await requestStatus(api,'GET',controller);
        if(!active)return;
        setStatus(data);
        if(data.step)fail('');
        offline('');
        failures=0;
        if(data.step)delay=5000;
      }catch(e){
        if(!active)return;
        delay=Math.min(30000,5000*2**failures++);
        const http=e instanceof Error?e.message.match(/HTTP \d{3}/)?.[0]:undefined;
        offline('Kartenstatus momentan nicht erreichbar'+(http?' ('+http+')':'')+'. Die Anzeige wird automatisch aktualisiert.');
      }finally{
        reading=false;
        if(active)timer=setTimeout(read,delay);
      }
    }
    void read();
    document.addEventListener('visibilitychange',read);
    window.addEventListener('online',read);
    return ()=>{
      active=false;clearTimeout(timer);controller?.abort();
      document.removeEventListener('visibilitychange',read);
      window.removeEventListener('online',read);
    };
  },[api,busy]);
  async function update(){
    lock(true);fail('');
    try{
      const data=await requestStatus(api,'POST');
      if(!data?.requested)throw new Error();
      setStatus(data);
    }catch(e){
      // A lost response does not imply the request failed. Only retry reading status.
      offline('Auftrag wird geprüft …');
      fail(e instanceof Error&&e.message&&!['TypeError','AbortError'].includes(e.name)?e.message:'Der Server hat den Auftrag nicht bestätigt.');
    }finally{lock(false)}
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
      </div>:<p>Einmalig installieren, danach wöchentlich automatisch aktualisieren. Download rund 380 MB. Für die Verarbeitung müssen mindestens 3 GiB Speicher frei sein. Die Aufbereitung benötigte im Test vorübergehend rund 730 MB zusätzlichen Arbeitsspeicher. Die Installation kann einige Minuten dauern.</p>}
      {connection&&<p role="status" className={s.tip}><RefreshCw size={17} className={s.spin}/>{connection}{status?.step&&' Letzter Stand · '+status.step}</p>}
      {!connection&&status?.step&&<p role="status" className={s.tip}><RefreshCw size={17} className={s.spin}/>{status.step} … Du kannst diese Seite schließen.</p>}
      {status?.old&&<p className={s.warn}>Deine Karte ist älter als 14 Tage. Bitte die nächste Aktualisierung prüfen.</p>}
      {status&&!status.configured&&<p className={s.warn}>Das Kartenmodul fehlt. Bitte Webdienst und Hintergrunddienst mit dem aktuellen Server-Image starten.</p>}
      {(status?.error||(!connection&&error))&&<p role="alert" className={s.warn}>{status?.error||error} {installed&&'Die bisherige Karte ist weiter verfügbar.'}</p>}
      <div className={s.between}>
        <button className={s.primary} type="button" disabled={busy||!!connection||!status?.configured||!!status?.step} onClick={update}>
          {installed?<RefreshCw size={17}/>:<Download size={17}/>}{installed?'Jetzt aktualisieren':status?.error?'Erneut versuchen':'Karten installieren'}
        </button>
        <MapCredit/>
      </div>
    </div>
  </section>;
}
