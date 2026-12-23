'use client';
import {CalendarClock, Download, FileSpreadsheet} from 'lucide-react';
import type {Settings} from '@/lib/messages';
import {telegramSlots} from '@/lib/telegram-schedule';
import {fmt} from './ui';
import s from './monthly-telegram.module.css';

type Props = {
  draft:Settings;
  saved:Settings;
  ready:boolean;
  next:{date:string;time:string}|null;
  onChange:(day:Settings['telegram_monthly_day'])=>void;
};

export default function MonthlyTelegram({draft,saved,ready,next,onChange}:Props) {
  const day=draft.telegram_monthly_day;
  const time=telegramSlots(draft)[0].time;
  const changed=day!==saved.telegram_monthly_day||draft.telegram_enabled!==saved.telegram_enabled||
    time!==telegramSlots(saved)[0].time;
  const hint=!day?'Automatischer Monatsversand aus':
    !draft.telegram_enabled?'Für den Versand oben den Telegram-Produktivversand aktivieren.':
    !ready?'Bitte den Hauptbot und die private Chat-ID einrichten.':
    changed||!next?'Nach dem Speichern am gewählten Tag ab '+time+' Uhr (Wien)':
    'Nächster Versand am '+fmt(next.date)+' ab '+next.time+' Uhr (Wien)';
  return <section className={s.card} aria-label="Monatlicher CSV-Report">
    <div className={s.heading}><span><FileSpreadsheet size={20}/></span>
      <div><h3>Unbezahlte Kunden</h3><p>Monatlicher CSV-Report · Hauptbot</p></div>
    </div>
    <p>Alle unbezahlten Zeiträume mit Fälligkeit im aktuellen Monat, auch nach dem Versandtag. Eine Zeile pro Zeitraum.</p>
    <label>Versandtag
      <select aria-label="Versandtag des Monatsreports" value={day??''}
        onChange={e=>onChange((e.target.value||null) as Settings['telegram_monthly_day'])}>
        <option value="">Aus</option>
        <option value="1">Am 1. des Monats</option>
        <option value="15">Am 15. des Monats</option>
        <option value="last">Am letzten Tag des Monats</option>
      </select>
    </label>
    <div className={s.hint} aria-live="polite"><CalendarClock size={16}/><span>{hint}</span></div>
    {day&&<p>Der Hauptbot schickt die Datei einmal zur ersten täglichen Versandzeit in deinen privaten Chat. Auch bei null offenen Zahlungen erhältst du eine Datei.</p>}
    <a className={s.download} href="/api/v1/messages/telegram-monthly.csv" download>
      <Download size={15}/>Aktuelle CSV herunterladen
    </a>
  </section>;
}
