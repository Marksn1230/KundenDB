'use client';
import {useState} from 'react';
import {ArrowDownToLine, ChartNoAxesCombined, CircleUserRound, Fingerprint, House, ListChecks, LogOut, Route, Settings2, SlidersHorizontal, Users, Zap} from 'lucide-react';
import type {Actor} from '@/lib/auth';
import {InstallApp} from './pwa';
import {Modal} from './ui';
import styles from './pwa.module.css';

// Full-page navigation is required for the Keycloak redirect. Never prefetch this action.
export const registerPasskey='/api/auth/login?action=passkey';

export type View = 'Übersicht'|'Kunden'|'Runden'|'Import'|'Reports'|'Einstellungen';
export function initials(name:string) {
  return name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toLocaleUpperCase('de');
}

type Props = {
  user:Pick<Actor,'name'|'role'>;
  onLogout:()=>void;
  view?:View;
  onNavigate?:(view:View)=>void;
};

export function MobileNavigation({user,view,onNavigate,onLogout}:Props) {
  const [menu,setMenu]=useState(false);
  const cashier=user.role==='cashier';
  const role=cashier?'Kassierer':user.role==='admin'?'Admin':'Mitarbeiter';
  const go=(next:View)=>{
    setMenu(false);
    onNavigate?.(next);
    window.scrollTo(0,0);
  };
  return <>
    <header className={styles.top}>
      <div className={styles.brand}><i><Zap size={21} fill="currentColor"/></i>Kundenraum<span>.</span></div>
      <button className={styles.profile} aria-label="Mein Konto" onClick={()=>setMenu(true)}>
        <small>{role}</small><span>{initials(user.name)}</span>
      </button>
    </header>
    <nav className={styles.nav} aria-label="Hauptnavigation">
      {cashier?<button aria-current="page" onClick={()=>{setMenu(false);window.scrollTo(0,0)}}>
        <span><ListChecks size={21}/></span>Meine Liste
      </button>:([['Übersicht',House],['Kunden',Users],['Runden',Route],['Reports',ChartNoAxesCombined]] as const).map(([label,Icon])=>
        <button key={label} aria-current={view===label?'page':undefined} onClick={()=>go(label)}>
          <span><Icon size={20}/></span>{label}
        </button>)}
      <button aria-expanded={menu} aria-current={view==='Import'||view==='Einstellungen'?'page':undefined} onClick={()=>setMenu(true)}>
        <span>{cashier?<CircleUserRound size={20}/>:<SlidersHorizontal size={20}/>}</span>{cashier?'Konto':'Mehr'}
      </button>
    </nav>
    {menu&&<Modal title={user.name} subtitle={role+' · Kundenraum'} onClose={()=>setMenu(false)}>
      <div className={styles.menu}>
        {!cashier&&<>
          <button className={styles.menuItem} onClick={()=>go('Import')}><ArrowDownToLine size={20}/>Import</button>
          <button className={styles.menuItem} onClick={()=>go('Einstellungen')}><Settings2 size={20}/>Einstellungen</button>
        </>}
        <InstallApp/>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- OIDC requires a document navigation and must not be prefetched. */}
        <a className={styles.menuItem} href={registerPasskey}><Fingerprint size={21}/>Passkey einrichten</a>
        <p className={styles.help}>Melde dich für den ersten Passkey zunächst mit deinem Passwort und gegebenenfalls dem Bestätigungscode an. Tippe danach auf „Auf diesem Gerät speichern“ und wähle 1Password oder deinen bevorzugten Anbieter.</p>
        <button className={styles.menuItem} onClick={()=>{setMenu(false);onLogout()}}><LogOut size={20}/>Abmelden</button>
      </div>
    </Modal>}
  </>;
}
