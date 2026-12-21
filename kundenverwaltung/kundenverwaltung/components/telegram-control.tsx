'use client';
import {useEffect,useState} from 'react';
import {ChartNoAxesCombined,Check,CircleDollarSign,Clock3,LockKeyhole,RefreshCw,Search,Send,ShieldCheck,UserRoundPlus} from 'lucide-react';
import type {Rights} from '@/lib/telegram-control';
import s from './telegram-control.module.css';

type Api=(path:string,method?:string,body?:unknown)=>Promise<unknown>;
type Status={
  configured:boolean;chat:string|null;state:'off'|'pending'|'active'|'invalid';version:number;
  own:boolean;owner:string|null;permissions:Rights;expires:number|null;writeUntil:number;
  problem:string|null;lastPoll:number;fresh:boolean;
};
const path='settings/telegram-control';
const login='/api/auth/login?returnTo='+encodeURIComponent('/einstellungen?tab=telegram-control');
const features=[
  ['search',Search,'Kunden suchen','Kundennummer, MAC, Kennung und Historie'],
  ['renew',RefreshCw,'Service verlängern','Laufzeit wählen und neuen Zeitraum prüfen'],
  ['payment',CircleDollarSign,'Zahlungen ändern','Aktuellen Zeitraum bezahlen oder wieder öffnen'],
  ['create',UserRoundPlus,'Kunden anlegen','Schritt für Schritt mit Vorschau'],
  ['report',ChartNoAxesCombined,'Monatsreport','Zahlungseingänge und offene Posten'],
  ['timed',Clock3,'Schreiben zeitlich begrenzen','15 Minuten pro Freigabe in Kundenraum'],
] as const;
const examples=[
  ['K14215','Kundenkarte öffnen'],['K14215 +12','Verlängerung vorbereiten'],['K14215 bezahlt','Zahlung prüfen'],
  ['K14215 offen','Zahlung wieder öffnen'],['K14215 historie','Zeiträume ansehen'],['/neu','Kunden anlegen'],
  ['/heute','Heute ablaufend'],['/offen','Aktuell unbezahlt'],['/report','Monatsreport'],
  ['/abbrechen','Vorgang verwerfen'],['/sperren','Verbindung trennen'],
];
const time=(at:number)=>new Date(at).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'});

export default function TelegramControl({api}:{api:Api}){
  const [status,setStatus]=useState<Status>();
  const [draft,setDraft]=useState<Rights>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [now,setNow]=useState(0);
  const pending=status?.state==='pending';
  useEffect(()=>{
    let live=true;
    let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      try{
        const data=await api(path) as Status;
        if(!live)return;
        setStatus(data);setNow(Date.now());
        if(data.state==='pending'||data.state==='active')timer=setTimeout(refresh,data.state==='pending'?2500:20000);
      }catch(e){if(live)setError((e as Error).message);}
    }
    if(!busy)void refresh();
    return ()=>{live=false;clearTimeout(timer);};
  },[api,busy]);
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[]);

  async function send(action:'pair'|'grant'|'lock'|'save'|'disconnect'|'test'){
    if(!status||busy)return;
    setBusy(true);setError('');setMessage('');
    try{
      const data=await api(path,'POST',{action,version:status.version,...(action==='save'?{permissions:draft}:{})}) as Status;
      setStatus(data);setDraft(undefined);setNow(Date.now());
      setMessage(({pair:'',grant:'Schreibzugriff für 15 Minuten freigegeben.',lock:'Schreibzugriff gesperrt.',save:'Berechtigungen gespeichert.',
        disconnect:'Telegram-Steuerung getrennt.',test:'Testnachricht an den Hauptbot gesendet.'})[action]);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  if(!status)return <div role="status" className="loading-inline">{error||'Telegram-Steuerung wird geladen …'}</div>;
  const active=status.state==='active';
  const edit=active&&status.own;
  const flags=draft||status.permissions;
  const dirty=JSON.stringify(flags)!==JSON.stringify(status.permissions);
  const remaining=Math.max(0,Math.ceil((status.writeUntil-now)/1000));
  const limited=status.permissions.timed;
  const writing=status.permissions.renew||status.permissions.create||status.permissions.payment;
  function toggle(key:keyof Rights){
    const changed={...flags,[key]:!flags[key]};
    if(!changed.search){changed.payment=false;changed.renew=false;}
    setDraft(changed);
  }

  return <section className={s.root}>
    <header className={s.hero}>
      <div className={s.symbol}><Send size={23}/></div>
      <div><h2>Telegram-Steuerung</h2>
        <p>{status.configured?'Privater Hauptbot · Chat '+status.chat:'Hauptbot noch nicht eingerichtet'}</p>
      </div>
      <span className={s.badge}>{active?'Verbunden':pending?'Bestätigung offen':status.state==='invalid'?'Inaktiv':'Ausgeschaltet'}</span>
    </header>
    {message&&<div role="status" className={s.notice}>{message}</div>}
    {error&&<div role="alert" className={s.problem}>{error}</div>}
    {status.problem&&<div className={s.problem} role="alert">{status.problem==='conflict'?'Ein anderer Dienst oder Webhook empfängt bereits Nachrichten dieses Bots. Bitte die Konfiguration prüfen.':status.problem==='limit'?'Telegram begrenzt die Anfragen. Der Empfang pausiert kurz.':'Telegram ist nicht erreichbar. Bitte Hauptbot und Serververbindung prüfen.'}</div>}
    <div className={s.layout}>
      <div className={s.stack}>
        <article className={s.card}>
          {status.state==='off'&&<>
            <h3>Mit deinem Hauptbot verbinden</h3>
            <p>Suche Kunden, verlängere ihren Service und erfasse Zahlungen direkt in deinem privaten Telegram-Chat.</p>
            <ol>
              <li>Öffne deinen normalen Bot und sende <code>/start</code>.</li>
              <li>Sende hier eine Anfrage an den hinterlegten Chat.</li>
              <li>Bestätige die Verknüpfung in Telegram innerhalb von fünf Minuten.</li>
            </ol>
            {status.configured?<button className="button primary" disabled={busy||!status.fresh} onClick={()=>send('pair')}><Send size={16}/>Anfrage an Telegram senden</button>:
              <p className={s.problem}>Für den Hauptbot fehlen Bot-Token oder private Chat-ID auf dem Server.</p>}
          </>}
          {pending&&<>
            <h3>In Telegram bestätigen</h3>
            <p>Die Anfrage für {status.owner} ist bis {time(status.expires!)} Uhr gültig. Tippe im privaten Chat auf „Verknüpfung bestätigen“. Diese Seite prüft die Verbindung automatisch.</p>
            {now>status.expires!-240000&&!status.lastPoll&&<p>Kommt keine Antwort? Prüfe, ob der Benachrichtigungsdienst auf dem Server läuft.</p>}
          </>}
          {status.state==='invalid'&&<><h3>Erneut verknüpfen</h3><p>Die Anfrage ist abgelaufen oder der Zugang hat sich geändert. Trenne die bisherige Verbindung und starte erneut.</p></>}
          {active&&<>
            <h3>Verknüpft mit {status.owner}</h3>
            <p>Sende <code>/start</code> für das Menü. Nur das verknüpfte Telegram-Konto kann den Bot bedienen. Jede Änderung braucht eine Bestätigung.</p>
            {status.lastPoll>0&&<p>Letzter Abruf um {time(status.lastPoll)} Uhr</p>}
            {now>status.lastPoll+120000&&<p className={s.problem}>Seit über zwei Minuten keine Verbindung. Bitte den Benachrichtigungsdienst prüfen.</p>}
            {edit&&writing&&<div className={s.access}>
              <LockKeyhole size={20}/><div>
                <b>{limited?(remaining?'Freigegeben bis '+time(status.writeUntil)+' Uhr':'Schreibzugriff gesperrt'):'Schreiben ohne Zeitlimit'}</b>
                <p>{limited?(remaining?'Noch '+Math.ceil(remaining/60)+' Min. · Bestätigung bleibt erforderlich.':'Suchanfragen und Reports funktionieren ohne Schreibfreigabe.'):'Verknüpfte Nutzer können Änderungen jederzeit bestätigen.'}</p>
                {limited&&<button className={'button '+(remaining?'secondary':'primary')} disabled={busy||(!remaining&&!status.fresh)} onClick={()=>send(remaining?'lock':'grant')}>
                  {remaining?'Jetzt sperren':'Für 15 Minuten freigeben'}
                </button>}
              </div>
            </div>}
            {!status.own&&<p>Nur der verknüpfte Administrator kann die Rechte und den Schreibzugriff verwalten.</p>}
          </>}
          {!status.fresh&&(edit||status.state==='off')&&<p className={s.problem}>Für Freigaben bitte <a href={login}>erneut anmelden</a>. Die Anmeldung darf höchstens fünf Minuten zurückliegen.</p>}
          {status.state!=='off'&&<div className={s.actions}>
            {edit&&<button className="button secondary" disabled={busy} onClick={()=>send('test')}>Verbindung testen</button>}
            <button type="button" className={s.unlink} disabled={busy} onClick={()=>send('disconnect')}>{pending?'Anfrage abbrechen':'Verbindung trennen'}</button>
          </div>}
        </article>
        {edit&&<article className={s.card}>
          <h3>Berechtigungen</h3>
          {features.map(([key,Icon,title,description])=><label key={key} className={s.switch}>
            <Icon size={18}/><span><b>{title}</b><small>{description}</small></span>
            <input type="checkbox" role="switch" aria-label={title} checked={flags[key]} disabled={busy||(!flags.search&&(key==='payment'||key==='renew'))} onChange={()=>toggle(key)}/>
          </label>)}
          {!flags.timed&&<p className={s.problem}>Ohne Zeitlimit genügt zum Schreiben dauerhaft dein Telegram-Zugang mit Bestätigung im Chat.</p>}
          <p>Speichern beendet laufende Eingaben und eine zeitliche Freigabe.</p>
          <button className="button primary" disabled={busy||!dirty||!status.fresh} onClick={()=>send('save')}><Check size={16}/>Berechtigungen speichern</button>
        </article>}
      </div>
      <aside className={s.stack}>
        <article className={s.card}>
          <h3>Direkt im Chat</h3>
          <p>Sende eine MAC-Adresse oder probiere diese Befehle mit deiner Kundennummer.</p>
          <dl>{examples.map(([cmd,desc])=><div key={cmd}><dt><code>{cmd}</code></dt><dd>{desc}</dd></div>)}</dl>
        </article>
        <div className={s.hint}><ShieldCheck size={21}/><p>Der Kassierer-Bot bleibt getrennt. Tagesberichte und Zahlungsbenachrichtigungen steuerst du weiter unter „Benachrichtigungen“. Sende niemals Passwörter oder Einmalcodes an den Bot.</p></div>
      </aside>
    </div>
  </section>;
}
