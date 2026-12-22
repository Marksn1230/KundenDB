'use client';
import {createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {Download, Smartphone, WifiOff} from 'lucide-react';
import styles from './pwa.module.css';

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome:'accepted'|'dismissed'}>;
};
const Installation = createContext<{installed:boolean; install?:()=>Promise<void>}>({installed:false});

function device(query:string) {
  const subscribe = (notify:()=>void) => {
    const media = matchMedia(query);
    media.addEventListener('change',notify);
    return () => media.removeEventListener('change',notify);
  };
  return () => useSyncExternalStore(subscribe,()=>matchMedia(query).matches,()=>false);
}
const compactQuery='(max-width: 1180px), (pointer: coarse) and (max-width: 1440px), (display-mode: standalone)';
export const useCompact = device(compactQuery);
export const useSplit = device('(min-width: 760px)');

export function AppRuntime({children}:{children:ReactNode}) {
  const [installed,setInstalled] = useState(false);
  const [prompt,setPrompt] = useState<InstallEvent|null>(null);
  const [offline,setOffline] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(()=>{
    const capture = (e:Event) => {if(matchMedia(compactQuery).matches)e.preventDefault(); setPrompt(e as InstallEvent)};
    const done = () => {setInstalled(true); setPrompt(null)};
    const lost = () => {setOffline(true); if (!dialog.current?.open) dialog.current?.showModal()};
    const restored = () => setOffline(false);
    window.addEventListener('beforeinstallprompt',capture);
    window.addEventListener('appinstalled',done);
    window.addEventListener('offline',lost);
    window.addEventListener('online',restored);
    if (!navigator.onLine) lost();
    if (matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & {standalone?:boolean}).standalone) done();
    if (process.env.NODE_ENV==='production' && isSecureContext && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>console.warn('Offline-Hinweis nicht verfügbar.'));
    }
    return ()=>{
      window.removeEventListener('beforeinstallprompt',capture);
      window.removeEventListener('appinstalled',done);
      window.removeEventListener('offline',lost);
      window.removeEventListener('online',restored);
    };
  },[]);
  const install = prompt ? async()=>{
    setPrompt(null);
    await prompt.prompt();
    if ((await prompt.userChoice).outcome==='accepted') setInstalled(true);
  } : undefined;
  return <Installation.Provider value={{installed,install}}>
    {children}
    <dialog ref={dialog} onCancel={e=>e.preventDefault()} className={styles.connection}>
      <WifiOff size={28}/><h2>{offline?'Du bist offline.':'Wieder verbunden.'}</h2>
      <p>Prüfe nach dem Neuladen den Zahlungsstatus, bevor du erneut buchst. Nicht gespeicherte Eingaben gehen beim Neuladen verloren.</p>
      <button className="button primary" onClick={()=>location.reload()}>Neu laden</button>
      {!offline&&<button className="button secondary" onClick={()=>dialog.current?.close()}>Eingaben behalten</button>}
    </dialog>
  </Installation.Provider>;
}

export function InstallApp(){
  const {installed,install} = useContext(Installation);
  const [help,setHelp] = useState(false);
  if(installed)return <p className={styles.installed}><Smartphone size={18}/> App installiert</p>;
  return <>
    <button className={styles.menuItem} onClick={()=>{if(install)void install().catch(()=>setHelp(true));else setHelp(!help)}}>
      <Download size={20}/> App installieren
    </button>
    {help&&<div className={styles.help}>
      {!window.isSecureContext&&<p>Öffne Kundenraum über HTTPS, um die App zu installieren.</p>}
      <p><b>iPhone und iPad</b><br/>In Safari auf „Teilen“ und „Zum Home-Bildschirm“ tippen. „Als Web-App öffnen“ aktivieren und hinzufügen.</p>
      <p><b>Samsung und Android</b><br/>In Chrome im Menü ⋮ „Zum Startbildschirm hinzufügen“ wählen und „Installieren“ antippen.</p>
    </div>}
  </>;
}
