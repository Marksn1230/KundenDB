'use strict';
const byId = id => document.getElementById(id);
const text = (id, value) => { byId(id).textContent = value; };
const show = (id, visible) => { byId(id).hidden = !visible; };
const format = bytes => new Intl.NumberFormat('de-AT', { maximumFractionDigits: 1 }).format(
  bytes / (bytes >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2)
) + (bytes >= 1024 ** 3 ? ' GiB' : ' MiB');

const pages = {
  welcome: ['Ersteinrichtung', 'Willkommen bei Kundenraum', 'Der Server ist leer. Wie möchtest du beginnen?'],
  choose: ['Import · 1 von 4', 'Backup auswählen', 'Die Datei wird in kleinen Abschnitten direkt zum neuen Server übertragen.'],
  upload: ['Import · 1 von 4', 'Backup übertragen', 'Lass diese Seite bis zum Ende der Übertragung geöffnet.'],
  credential: ['Import · 2 von 4', 'Backup entsperren', 'Verwende den Schlüssel, der zu dieser Sicherung gehört.'],
  checking: ['Import · 2 von 4', 'Backup wird geprüft', 'Der Server prüft das Archiv und die Kompatibilität der Installation.'],
  preview: ['Import · 3 von 4', 'Bestand prüfen', 'Die Angaben stammen aus dem Backup. Bestätige den Umzug innerhalb von 15 Minuten.'],
  restoring: ['Import · 4 von 4', 'Wiederherstellung läuft', 'Nach dem Einspielen werden Konten, Rollen, Anmeldedaten und Bestandszahlen verglichen.'],
  cancel: ['Import', 'Abbruch läuft', 'Die temporären Dateien werden entfernt.'],
  done: ['Abgeschlossen', 'Kundenraum ist bereit', 'Die Dienste auf dem neuen Server laufen.'],
  install: ['Ersteinrichtung', 'Neue Installation', 'Du erhältst nach der Einrichtung ein temporäres Startpasswort.'],
  installing: ['Ersteinrichtung', 'Installation läuft', 'Der Server baut die Images und richtet dein Konto ein.'],
  failed: ['Unterbrochen', 'Vorgang angehalten', ''],
  export: ['Bisheriger Server', 'Server sichern', 'Alle Konten mit 2FA, Kundendaten, Einstellungen, Schlüssel, Zertifikate und Docker-Images in einer Datei.'],
  saving: ['Bisheriger Server', 'Sicherung läuft', 'Kundenraum ist während der Datenbanksicherung kurz nicht erreichbar.'],
  download: ['Abgeschlossen', 'Sicherung erstellt', 'Lade das Backup herunter und bewahre den Schlüssel getrennt davon auf.'],
};
const steps = {
  prepare: 'Voraussetzungen prüfen', decrypt: 'Datei entschlüsseln', archive: 'Archiv prüfen',
  configuration: 'Serverkonfiguration abgleichen', target: 'Ziel prüfen', conflicts: 'Docker-Images abgleichen',
  images: 'Softwarestand laden', databases: 'Datenbanken einrichten', verify: 'Bestand und Anmeldedaten vergleichen',
  services: 'Dienste starten und testen', build: 'Docker-Images bauen', 'image-save': 'Docker-Images sichern',
  stop: 'Schreibzugriffe anhalten', customers: 'Kundendaten sichern', keycloak: 'Konten und 2FA sichern',
  inventory: 'Bestand zählen', caddy: 'Zertifikate sichern', safety: 'Sicherheitsbackups kopieren',
  restart: 'Dienste neu starten', encrypt: 'Archiv verschlüsseln',
};
let token = sessionStorage.getItem('kundenraum-session');
let status, view, timer, uploading = false;
function message(value) {
  text('error', value || '');
  show('error', Boolean(value));
}

async function api(path, body = {}, offset) {
  const part = offset !== undefined;
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': part ? 'application/octet-stream' : 'application/json' };
  if (part) headers['X-Offset'] = String(offset);
  let response;
  try {
    response = await fetch('/' + path, { method: 'POST', headers, body: part ? body : JSON.stringify(body) });
  } catch {
    throw Error('Verbindung unterbrochen. Prüfe das SSH-Fenster und lade die Seite neu.');
  }
  if (response.status === 403) throw Error('Zugang abgelaufen. Starte den Assistenten erneut und öffne den persönlichen Link.');
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Anfrage fehlgeschlagen.');
  return result;
}

function page(name) {
  if (name === view) return;
  view = name;
  message('');
  const panel = ['saving', 'checking', 'restoring', 'installing', 'cancel'].includes(name) ? 'busy' : name;
  for (const section of document.querySelectorAll('section')) section.hidden = section.id !== panel;
  const [step, title, intro] = pages[name];
  text('step', step);
  text('subtitle', intro);
  const heading = document.querySelector('h1');
  heading.textContent = title;
  heading.focus();
}

function counts(id, values) {
  byId(id).replaceChildren();
  ['Kunden', 'Zeiträume', 'Zuordnungen', 'Keycloak-Konten', '2FA (OTP)'].forEach((label, index) => {
    const row = document.createElement('div'), term = document.createElement('dt'), number = document.createElement('dd');
    term.textContent = label;
    number.textContent = values[index].toLocaleString('de-AT');
    row.append(term, number);
    byId(id).append(row);
  });
}

function render(result) {
  clearTimeout(timer);
  status = result;
  const { phase, step, domain } = status;
  page(phase);
  message(status.error);
  text('space', format(status.free) + ' frei auf dem Server');
  text('activity', steps[step] || 'Vorgang wird vorbereitet');
  if (phase === 'upload') {
    const ratio = status.offset / status.size;
    byId('upload').querySelector('progress').value = ratio;
    text('bytes', Math.floor(ratio * 100) + ' % · ' + format(status.offset) + ' von ' + format(status.size));
    show('resume', !uploading);
  } else if (phase === 'preview') {
    text('domain', domain);
    counts('counts', status.counts);
  } else if (phase === 'done') {
    byId('open').href = 'https://' + domain + '/';
    show('initial', !!status.username);
    show('verified', !status.username);
    if (status.username) text('admin', status.username);
    else counts('verifiedCounts', status.counts);
  } else if (phase === 'failed') {
    byId('failed').querySelector('.reset').hidden = status.source;
    text('failure', status.source
      ? 'Prüfe vor einem neuen Versuch den Dienststatus auf dem bisherigen Server.'
      : 'Bei einem teilweise eingerichteten Ziel bleiben die Daten erhalten. Verwende für einen neuen Import ein leeres Ziel. Starte niemals beide Server gleichzeitig.');
  } else if (phase === 'download') {
    text('filename', status.filename);
    text('fileSize', format(status.size));
    text('afterBackup', status.stopped
      ? 'Die bisherigen Anwendungsdienste sind gestoppt. Öffne den Starter für den neuen Server und wähle „Backup importieren“.'
      : 'Der bisherige Server läuft wieder. Für einen späteren Umzug brauchst du eine aktuelle Sicherung ohne nachträgliche Änderungen.');
  }
  if (['checking', 'restoring', 'installing', 'saving', 'cancel', 'preview'].includes(phase)) {
    timer = setTimeout(() => refresh(result), phase === 'preview' ? 10000 : 1500);
  }
}

async function refresh(previous) {
  try {
    const next = await api('state');
    if (status !== previous) return;
    if (next.phase === 'preview' && previous.phase === 'preview') {
      timer = setTimeout(() => refresh(previous), 10000);
    } else render(next);
  } catch (error) { message(error.message); }
}

function handle(element, task) {
  const form = element.tagName === 'FORM';
  element.addEventListener(form ? 'submit' : 'click', async event => {
    event.preventDefault();
    const button = form ? event.submitter || element.querySelector('button:not([type])') : element;
    button.disabled = true;
    message('');
    try { await task(); } catch (error) { message(error.message); }
    finally { button.disabled = false; }
  });
}

async function readKey(id) {
  const file = byId(id).files[0];
  if (!file || file.size > 4096) throw Error('Bitte die kleine Schlüsseldatei auswählen.');
  return file.text();
}

byId('import').onclick = () => page('choose');
byId('fresh').onclick = () => page('install');
document.querySelectorAll('.back').forEach(button => { button.onclick = () => page('welcome'); });
document.querySelectorAll('.reset').forEach(button => handle(button, async () => {
  uploading = false;
  byId('confirmForm').reset();
  byId('key').value = byId('phrase').value = byId('archive').value = '';
  render(await api('reset'));
}));

handle(byId('fileForm'), async () => {
  const file = byId('archive').files[0];
  if (!file.name.toLowerCase().endsWith('.tar.age')) throw Error('Wähle ein Serverbackup mit der Endung .tar.age.');
  uploading = true;
  try {
    render(await api('begin', { size: file.size }));
    while (uploading && status.phase === 'upload') {
      const part = file.slice(status.offset, status.offset + status.chunk);
      const next = await api('chunk', part, status.offset);
      if (uploading) render(next);
    }
  } finally {
    uploading = false;
    show('resume', true);
  }
});

function method() {
  const key = byId('unlockForm').elements.method.value === 'key';
  byId('key').required = key;
  byId('phrase').required = !key;
  show('keyLabel', key);
  show('phraseLabel', !key);
}
byId('unlockForm').onchange = method;
handle(byId('unlockForm'), async () => {
  const body = byId('key').required ? { key: await readKey('key') } : { phrase: byId('phrase').value };
  byId('key').value = byId('phrase').value = '';
  render(await api('preview', body));
});
handle(byId('confirmForm'), async () => {
  const domain = byId('confirmation').value.trim();
  if (domain !== status.domain) throw Error('Gib die gesicherte Domain genau wie oben angezeigt ein.');
  render(await api('confirm', { confirmation: status.confirmation, domain,
    trusted: byId('trusted').checked, stopped: byId('stopped').checked }));
});
handle(byId('installForm'), async () => {
  render(await api('install', { ...Object.fromEntries(new FormData(byId('installForm'))), confirmed: true }));
});
handle(byId('show'), async () => {
  text('password', (await api('password')).password);
  show('show', false);
});
handle(byId('getKey'), async () => {
  const result = await api('key');
  byId('savedKey').value = '';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([result.key], { type: 'application/octet-stream' }));
  link.download = 'kundenraum-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '.key';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
});
function warning() {
  const stop = byId('stop').checked;
  byId('maintenance').checked = false;
  text('warning', stop
    ? 'Die bisherigen Anwendungsdienste bleiben nach der Sicherung aus. Wähle dies nur für den endgültigen Wechsel.'
    : 'Für die Sicherung pausiert Kundenraum kurz. Anschließend starten die Dienste automatisch wieder.');
  text('save', stop ? 'Sichern und gestoppt lassen' : 'Serversicherung starten');
}
byId('stop').onchange = warning;
handle(byId('saveForm'), async () => {
  const key = await readKey('savedKey');
  byId('savedKey').value = '';
  render(await api('export', { key, confirmed: byId('maintenance').checked, stop: byId('stop').checked }));
});
handle(byId('downloadForm'), async () => {
  byId('ticket').value = (await api('ticket')).ticket;
  byId('downloadForm').submit();
});

async function init() {
  const invite = location.hash.slice(1);
  history.replaceState(null, '', '/');
  if (invite) {
    token = invite;
    token = (await api('session')).session;
    sessionStorage.setItem('kundenraum-session', token);
  }
  method();
  warning();
  render(await api('state'));
}
init().catch(error => message(error.message));
