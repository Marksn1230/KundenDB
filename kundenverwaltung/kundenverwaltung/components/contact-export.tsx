'use client';

import {useState} from 'react';
import {Download, Loader2, Smartphone, X} from 'lucide-react';
import GoogleContacts from './google-contacts';

type Summary = {contacts: number; skipped: number; withoutMac: number; shared: number};

export default function ContactExport({api,flash}: {api:(path:string,method?:string,body?:unknown)=>Promise<unknown>; flash: (message: string, error: boolean) => void}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Summary | null>(null);

  async function download() {
    setBusy(true);
    setResult(null);
    try {
      const response = await fetch('/api/v1/customers/contacts.vcf', {cache: 'no-store'});
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message || 'Kontakte konnten nicht exportiert werden.');
      }
      const file = await response.blob();
      if (!file.size || !file.type.startsWith('text/x-vcard')) {
        throw new Error('Keine gültige Kontaktdatei erhalten. Bitte melde dich erneut an.');
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'kundenraum-kontakte.vcf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setResult({
        contacts: Number(response.headers.get('X-Contact-Count')),
        skipped: Number(response.headers.get('X-Contact-Skipped')),
        withoutMac: Number(response.headers.get('X-Contact-Without-Mac')),
        shared: Number(response.headers.get('X-Contact-Shared')),
      });
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Download fehlgeschlagen.', true);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="contacts-actions">
    <GoogleContacts api={api}/>
    <button className="button secondary export-contacts" type="button" disabled={busy} onClick={download} aria-label="Alle Kontakte exportieren"
      title="Alle Handykontakte mit Kundennummer und MAC-Adresse oder Benutzername herunterladen, unabhängig von Filtern und Auswahl">
      {busy ? <Loader2 className="spin" size={16}/> : <Download size={16}/>}
      VCF
    </button>
    </div>
    {result && <div role="status" className="contacts-result">
      <Smartphone size={21} aria-hidden="true"/>
      <div>
        <b>{result.contacts === 1 ? '1 Kontakt' : `${result.contacts} Kontakte`} · Download gestartet</b>
        <p>Öffne auf deinem Samsung unter <b>Eigene Dateien → Downloads</b> die VCF-Datei und bestätige den Import in Kontakte.</p>
        {(result.skipped > 0 || result.withoutMac > 0 || result.shared > 0) && <ul className="contacts-details">
          {result.skipped > 0 && <li><b>{result.skipped}</b> ohne gültige Handynummer übersprungen</li>}
          {result.withoutMac > 0 && <li><b>{result.withoutMac}</b> nur mit Kundennummer</li>}
          {result.shared > 0 && <li><b>{result.shared}</b> {result.shared === 1 ? 'Nummer' : 'Nummern'} mit mehreren Konten</li>}
        </ul>}
      </div>
      <button className="icon-button" aria-label="Exporthinweis schließen" onClick={() => setResult(null)}><X size={16}/></button>
    </div>}
  </>;
}
