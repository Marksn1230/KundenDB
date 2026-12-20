#!/usr/bin/env python3
"""Local host controller for the standard Kundenraum Compose installation."""
import json
import os
import re
import shutil
import socketserver
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler
from pathlib import Path

APP = Path.cwd()
SOCKET = APP / '.runtime/gui-socket/control.sock'
HOME = Path('/var/lib/kundenraum-updater')
RUNNER = HOME / 'update-runner.sh'
STATE = HOME / 'status.json'
CURRENT = APP / '.runtime/server-update/current'
BUSY = ('checking', 'preparing', 'installing')
REMOTE = re.compile(r'(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)Marksn1230/KundenDB(?:\.git)?/?', re.I)
LOCK = threading.RLock()
job = {}


class Rejected(Exception):
    """Only these messages are safe for the web client."""


def save(**changes):
    with LOCK:
        job.update(changes)
        tmp = STATE.with_suffix('.tmp')
        tmp.write_text(json.dumps(job))
        tmp.replace(STATE)


def runner_phase():
    if CURRENT.is_file():
        directory = Path(CURRENT.read_text().strip())
        if directory.parent == APP / 'backups' and re.fullmatch('server-update-[0-9TZ-]+', directory.name):
            if (directory / 'target').read_text().strip() == job.get('target'):
                return (directory / 'phase').read_text().strip()
    return 'preflight'


def status(owner):
    with LOCK:
        if job.get('status') == 'ready' and time.time() >= job['expires']:
            save(status='failed', error='Die Sicherung ist abgelaufen. Bitte erneut prüfen und sichern.')
        data = {k: v for k, v in job.items() if k not in ('owner', 'remote', 'project', 'sent')}
        if data.get('status') == 'installing':
            data['phase'] = runner_phase()
        return dict(data, enabled=True, own=job.get('owner') == owner)


def command(*args, env=None, timeout=None, capture=False, capture_errors=False):
    result = subprocess.run(args, cwd=APP, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                            stderr=subprocess.PIPE if capture_errors else subprocess.DEVNULL,
                            env=env, timeout=timeout, check=True)
    return result.stdout.decode('utf-8', 'replace').strip() if capture else ''


def git(*args):
    return command('sudo', '-n', '-H', '-u', os.environ['SUDO_USER'], '--', 'env',
                   'GIT_TERMINAL_PROMPT=0', 'GCM_INTERACTIVE=Never', 'git', *args,
                   timeout=120, capture=True)


def check_previous_run():
    if CURRENT.is_file():
        previous = Path(CURRENT.read_text().strip())
        if previous.parent != APP / 'backups' or (previous / 'status').read_text().strip() != 'complete':
            raise Rejected('Ein früheres Update ist unvollständig. Bitte den Serverstatus prüfen.')


def preflight():
    check_previous_run()
    if git('rev-parse', 'HEAD') != job['current'] or git('rev-parse', 'refs/remotes/' + job['remote'] + '/master') != job['target']:
        raise Rejected('Der geprüfte Git-Stand hat sich geändert. Bitte erneut prüfen.')
    result = command('bash', RUNNER, 'check', *runner_options(), timeout=120, capture=True)
    project = re.search(r'^KUNDENRAUM_PROJECT=([a-z0-9][a-z0-9_-]*)$', result, re.M)
    if not project or (job.get('project') and project[1] != job['project']):
        raise Rejected('Das Docker-Projekt konnte nicht eindeutig zugeordnet werden.')
    save(project=project[1])


def runner_options():
    return ['--remote', job['remote'], '--expected-before', job['current'], '--expected-target', job['target']]


def check():
    check_previous_run()
    remotes = git('remote').splitlines()
    remote = 'origin' if 'origin' in remotes else 'orgin'
    if remote not in remotes or not REMOTE.fullmatch(git('remote', 'get-url', remote)):
        raise Rejected('Erwartet wird das GitHub-Repository Marksn1230/KundenDB über origin oder orgin.')
    if git('branch', '--show-current') != 'master':
        raise Rejected('Die Installation muss auf dem Branch master stehen.')
    before = git('rev-parse', 'HEAD')
    save(current=before, remote=remote)
    git('fetch', '--no-tags', '--no-recurse-submodules', remote, 'refs/heads/master:refs/remotes/' + remote + '/master')
    target = git('rev-parse', 'refs/remotes/' + remote + '/master')
    save(target=target)
    if before == target:
        save(status='current')
        return
    save(phase='preflight')
    shutil.copyfile(APP / 'scripts/update-server.sh', RUNNER)
    preflight()
    save(status='available')


BACKUP_ERRORS = {
    'requirements': 'Die Backup-Werkzeuge oder Serverdateien fehlen.',
    'docker': 'Docker oder Docker Compose ist nicht erreichbar.',
    'directory': 'Der Backup-Ordner ist nicht beschreibbar.',
    'locked': 'Eine andere Sicherung oder Wiederherstellung läuft bereits.',
    'configuration': 'Die Serverkonfiguration fehlt, ist ungültig oder wurde während der Sicherung geändert.',
    'image-check': 'Die Docker-Images passen nicht mehr zur Konfiguration oder wurden während der Sicherung geändert.',
    'image-save': 'Docker konnte die Images nicht speichern. Bitte Speicherplatz und Docker-Status prüfen.',
    'stop': 'Die Dienste konnten für die Sicherung nicht angehalten werden.',
    'customers': 'Die Sicherung der Kundendatenbank ist fehlgeschlagen.',
    'keycloak': 'Die Sicherung der Keycloak-Datenbank ist fehlgeschlagen.',
    'verify': 'Die Prüfung der Datenbanksicherungen oder der Anmeldedaten ist fehlgeschlagen.',
    'inventory': 'Der Abgleich der Kunden, Konten und 2FA-Daten ist fehlgeschlagen.',
    'caddy': 'Die Caddy-Daten und Zertifikate konnten nicht gesichert werden.',
    'safety': 'Das Volume für die bisherigen Sicherheitsbackups konnte nicht kopiert werden.',
    'restart': 'Die Dienste konnten nicht neu gestartet werden. Bitte sofort den Docker-Status prüfen.',
    'encrypt': 'Das Backup konnte nicht verschlüsselt werden. Bitte age und den öffentlichen Empfänger prüfen.',
    'archive': 'Das verschlüsselte Archiv konnte nicht im Backup-Ordner gespeichert werden.',
}


def backup_error(exc):
    # Docker diagnostics may contain credentials. Only pass known messages to the UI.
    steps = re.findall(rb'^KUNDENRAUM_BACKUP_STEP=([a-z-]+)$', exc.stdout or b'', re.M)
    step = steps[-1].decode('ascii') if steps else ''
    message = BACKUP_ERRORS.get(step, 'Das Backup-Skript ist fehlgeschlagen.')
    service = re.fullmatch(r'(service|project|image)-(db|identity-db|restore-db|caddy|web|worker|security-controller|keycloak)', step)
    if service:
        message = {
            'service': f'Der Docker-Dienst {service[2]} läuft nicht oder ist nicht erreichbar.',
            'project': f'Der Dienst {service[2]} gehört nicht zur erwarteten Compose-Konfiguration.',
            'image': f'Das lokale Image für {service[2]} fehlt oder passt nicht nachweislich zum laufenden Container. Bitte Image und Plattform prüfen.',
        }[service[1]]
    if step != 'restart' and b'no space left on device' in (exc.stderr or b'').lower():
        message = 'Zu wenig Speicherplatz für die Sicherung. Bitte freien Platz im Backup-Ordner und bei Docker prüfen.'
    return f'{message} Das Update wurde nicht gestartet. (Exit {exc.returncode})'


def prepare():
    try:
        preflight()
    except (subprocess.SubprocessError, OSError):
        raise Rejected('Die erneute Vorprüfung vor dem Backup ist fehlgeschlagen. Bitte den Serverstatus prüfen.') from None
    try:
        recipient = (HOME / 'recipient').read_text().strip()
    except OSError:
        raise Rejected('Der öffentliche Schlüssel für die Sicherung ist nicht lesbar.') from None
    if not re.fullmatch('age1[a-z0-9]{58}', recipient):
        raise Rejected('Der öffentliche Schlüssel für die Sicherung fehlt.')
    # A repair can supply a transfer script for the old checkout only. Never
    # change the Git working tree before the administrator confirms the backup.
    repair = HOME / ('transfer-' + job['current'] + '.sh')
    transfer = repair if repair.is_file() else APP / 'scripts/server-transfer.sh'
    try:
        output = command('bash', transfer, 'create', '--update', capture=True, capture_errors=True,
                         env=dict(os.environ, COMPOSE_PROJECT_NAME=job['project'], UPDATE_RECIPIENT=recipient))
    except subprocess.CalledProcessError as exc:
        raise Rejected(backup_error(exc)) from None
    match = re.search(r'^Umzugsbackup erstellt: (.+)$', output, re.M)
    if not match:
        raise Rejected('Keine fertige Sicherung gefunden.')
    archive = Path(match[1])
    if (archive.parent != APP / 'backups' or not re.fullmatch(r'kundenraum-\d{8}T\d{6}Z-\d+\.tar\.age', archive.name)
            or not archive.is_file() or archive.is_symlink() or archive.stat().st_size < 128):
        raise Rejected('Die erzeugte Sicherungsdatei ist ungültig.')
    save(status='ready', filename=archive.name, bytes=archive.stat().st_size,
         expires=int(time.time()) + 3600, sent=False)


def install():
    preflight()
    command('bash', RUNNER, 'run', *runner_options(), '--project', job['project'])
    if runner_phase() != 'complete' or git('rev-parse', 'HEAD') != job['target']:
        raise Rejected('Die Abschlussprüfung ist fehlgeschlagen.')
    save(status='complete', current=job['target'], phase='complete')


def run(action):
    try:
        {'check': check, 'backup': prepare, 'install': install}[action]()
    except Rejected as exc:
        save(status='failed', error=str(exc))
    except Exception:
        message = {
            'check': 'GitHub konnte nicht abgerufen werden. Bitte Git-Zugriff und Netzwerk prüfen.',
            'backup': 'Die Serversicherung ist fehlgeschlagen. Das Update wurde nicht gestartet.',
            'install': 'Update fehlgeschlagen. Sicherung und Fortschritt bleiben auf dem Server erhalten.',
        }[action]
        if action == 'check' and job.get('phase') == 'preflight':
            message = 'Vorprüfung fehlgeschlagen. Bitte lokale Änderungen, Speicherplatz und Compose-Projekt prüfen.'
        if action == 'install':
            try:
                phase = runner_phase()
                if phase != 'preflight':
                    message = 'Update bei Schritt ' + phase + ' angehalten. Bitte den gespeicherten Lauf auf dem Server prüfen und fortsetzen.'
            except OSError:
                pass
        save(status='failed', error=message)


def require_job(owner, job_id, expected):
    if (status(owner)['status'] != expected or job.get('id') != job_id or job.get('owner') != owner):
        raise Rejected('Der Schritt passt nicht zur aktuellen Sicherung oder zum angemeldeten Konto.')


def open_archive(owner, job_id):
    require_job(owner, job_id, 'ready')
    path = APP / 'backups' / job['filename']
    if path.is_symlink() or not path.is_file() or path.stat().st_size != job['bytes']:
        raise Rejected('Die Sicherung ist nicht mehr vollständig vorhanden.')
    return path.open('rb')


def start(action, owner, job_id, proof):
    with LOCK:
        state = status(owner)
        if state['status'] in BUSY:
            raise Rejected('Ein Updatevorgang läuft bereits.')
        if action == 'check':
            if state['status'] == 'ready' and not state['own']:
                raise Rejected('Ein anderes Administratorkonto hat bereits eine Sicherung vorbereitet.')
            job.clear()
            save(id=str(uuid.uuid4()), owner=owner, status='checking', phase='fetch')
        elif action == 'backup':
            require_job(owner, job_id, 'available')
            save(status='preparing', phase='backup')
        elif action == 'install':
            with open_archive(owner, job_id) as archive:
                archive.seek(-32, os.SEEK_END)
                if not job.get('sent') or proof != archive.read().hex():
                    raise Rejected('Bitte die vollständige Sicherung zuerst herunterladen und speichern.')
            save(status='installing', phase='preflight')
        else:
            raise Rejected('Unbekannte Aktion.')
        threading.Thread(target=run, args=(action,), daemon=True).start()
        return status(owner)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_json(self, code, payload):
        data = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def download(self, owner, job_id):
        with LOCK:
            stream = open_archive(owner, job_id)
            size = job['bytes']
            filename = job['filename']
        with stream:
            self.send_response(200)
            self.send_header('Content-Length', str(size))
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Disposition', 'attachment; filename="' + filename + '"')
            self.end_headers()
            shutil.copyfileobj(stream, self.wfile, length=256 * 1024)
            self.wfile.flush()
            with LOCK:
                if job.get('id') == job_id and job['status'] == 'ready' and stream.tell() == size:
                    save(sent=True)

    def dispatch(self):
        try:
            self.connection.settimeout(120)
            owner = self.headers.get('X-Owner', '')
            job_id = self.headers.get('X-Job', '')
            if not re.fullmatch('[a-f0-9]{64}', owner):
                raise Rejected('Administratorsitzung fehlt.')
            if self.command == 'GET' and self.path == '/status':
                self.send_json(200, status(owner))
            elif self.command == 'GET' and self.path == '/download':
                self.download(owner, job_id)
            elif self.command == 'POST' and self.path in ('/check', '/backup', '/install'):
                self.send_json(202, start(self.path[1:], owner, job_id, self.headers.get('X-Receipt', '')))
            else:
                self.send_json(404, {})
        except Rejected as exc:
            self.send_json(409, {'message': str(exc)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    do_GET = do_POST = dispatch


def main():
    os.umask(0o077)
    if STATE.is_file():
        job.update(json.loads(STATE.read_text()))
        if job.get('status') in BUSY:
            save(status='failed', error='Der Updatedienst wurde unterbrochen. Bitte Serverstatus prüfen.')
    else:
        save(status='idle')
    SOCKET.unlink(missing_ok=True)
    with socketserver.ThreadingUnixStreamServer(str(SOCKET), Handler) as server:
        os.chown(SOCKET, 0, 1000)  # Only the node group in the web container.
        SOCKET.chmod(0o660)
        server.serve_forever()


if __name__ == '__main__':
    main()
