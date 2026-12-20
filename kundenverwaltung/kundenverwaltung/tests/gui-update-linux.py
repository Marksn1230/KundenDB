"""Run with python3 on Linux. Uses real Git, age, curl and a stand-in for Docker."""
import importlib.util
import json
import os
import shutil
import socketserver
import subprocess
import tarfile
import tempfile
import threading
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OWNER = 'a' * 64
OTHER = 'b' * 64


def run(*args, **kwargs):
    return subprocess.check_output(args, **kwargs).decode().strip()


def script(path, body):
    path.write_text(body)
    path.chmod(0o755)


def test(root):
    app, tools, state = root / 'app', root / 'tools', root / 'state'
    for folder in (app, tools, state, app / 'deploy', app / 'scripts', app / 'keycloak/theme/kundenraum',
                   app / '.runtime/gui-socket'):
        folder.mkdir(parents=True)
    for name in ('init-database.sh', 'domain-env.sh', 'start-caddy.sh', 'Caddyfile', 'Caddyfile.http', 'routes.caddy'):
        (app / 'deploy' / name).touch()
    (app / 'keycloak/kundenraum-realm.json').touch()
    (app / 'compose.server.yml').write_text('{}')
    (app / '.env').write_text('FAKE_VALUE=fixture')
    (app / '.gitignore').write_text('.env\n.runtime/\nbackups/\n')
    for name in ('update-server.sh', 'server-transfer.sh'):
        shutil.copyfile(REPO / 'scripts' / name, app / 'scripts' / name)

    os.chdir(app)
    os.environ['SUDO_USER'] = 'fixture'
    os.environ['TEST_LOG'] = str(root / 'docker.log')
    os.environ['REAL_GIT'] = shutil.which('git')
    os.environ['PATH'] = str(tools) + ':' + os.environ['PATH']
    # Preserve the expected remote name while fetching exclusively from a local repository.
    script(tools / 'git', '''#!/bin/bash
if [[ $* == 'remote get-url orgin' ]]; then echo git@github.com:Marksn1230/KundenDB.git; exit 0; fi
exec "$REAL_GIT" "$@"
''')
    script(tools / 'sudo', '''#!/bin/bash
while [[ $# -gt 0 && $1 != -- ]]; do shift; done
shift
exec "$@"
''')
    script(tools / 'docker', (REPO / 'tests/fixtures/gui-docker.sh').read_text())
    run('git','init','-q','--initial-branch=master')
    run('git','add','.')
    run('git','-c','user.name=Demo','-c','user.email=test@example.invalid','commit','-qm','Initial')
    before = run('git','rev-parse','HEAD')
    upstream = root / 'upstream'
    run('git','clone','-q',app,upstream)
    run('git','remote','add','orgin',upstream)
    (upstream / 'feature').write_text('new')
    run('git','-C',upstream,'add','feature')
    run('git','-C',upstream,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Update')
    target = run('git','-C',upstream,'rev-parse','HEAD')
    key = root / 'private.key'
    run('age-keygen','-o',key,stderr=subprocess.DEVNULL)
    (state / 'recipient').write_text(run('age-keygen','-y',key))

    spec = importlib.util.spec_from_file_location('updater', REPO / 'scripts/gui-updater.py')
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    helper.HOME = state
    helper.RUNNER = state / 'runner.sh'
    helper.STATE = state / 'status.json'
    helper.save(status='idle')
    server = socketserver.ThreadingUnixStreamServer(str(helper.SOCKET),helper.Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()

    def call(action, job_id='', owner=OWNER, proof='', code=None, output=None):
        method = 'GET' if action in ('status','download') else 'POST'
        result = run('curl','-sS','--max-time','5','--unix-socket',helper.SOCKET,
                     '-H','X-Owner: '+owner,'-H','X-Job: '+job_id,'-H','X-Receipt: '+proof,
                     '-X',method,'-o',output or root / 'response','-w','%{http_code}','http://localhost/'+action)
        assert int(result) == (code or (200 if method=='GET' else 202)), (action,result)
        if not output:
            return json.loads((root / 'response').read_text())

    def wait(expected):
        for _ in range(250):
            data = call('status')
            if data['status'] not in helper.BUSY:
                if data['status'] != expected:
                    log = app / '.runtime/server-update/last-attempt.log'
                    if log.is_file():
                        print(log.read_text()[-1500:])
                assert data['status'] == expected, data
                return data
            time.sleep(0.05)
        raise AssertionError('timeout in '+expected)

    def prepare():
        call('check')
        job = wait('available')
        assert job['current'] == before and job['target'] == target
        call('backup',job['id'],owner=OTHER,code=409)
        call('backup',job['id'])
        call('backup',job['id'],code=409)
        return job['id']

    def download(job_id):
        job = wait('ready')
        assert run('git','rev-parse','HEAD') == before
        call('install',job_id,proof='0'*64,code=409)
        call('download',job_id,owner=OTHER,code=409)
        saved = root / 'saved.tar.age'
        call('download',job_id,output=saved)
        assert saved.stat().st_size == job['bytes']
        assert 'receipt' not in job and 'owner' not in job and 'sent' not in job
        with (root / 'archive.tar').open('wb') as archive:
            subprocess.run(['age','-d','-i',key,saved],stdout=archive,check=True)
        with tarfile.open(root / 'archive.tar') as archive:
            assert {'server.env','images.tar','kundenraum.dump','keycloak.dump','inventory'} <= set(archive.getnames())
            assert archive.extractfile('server.env').read() == b'FAKE_VALUE=fixture'
        proof = saved.read_bytes()[-32:].hex()
        call('install',job_id,proof='f'*64,code=409)
        call('install',job_id,owner=OTHER,proof=proof,code=409)
        return proof

    try:
        # A changed or unverifiable manifest must never reach the maintenance step.
        for scenario in ('different', 'unknown', 'changed'):
            os.environ['TEST_IMAGE'] = scenario
            blocked = prepare()
            message = wait('failed')['error']
            assert ('Docker-Images' if scenario == 'changed' else 'keycloak') in message, message
            assert ' stop caddy ' not in (root / 'docker.log').read_text()
            call('install',blocked,code=409)
        os.environ['TEST_IMAGE'] = 'same'
        # A partial dump must restart writers and prevent both download and installation.
        failure = root / 'docker.log.fail'
        failure.touch()
        bad = prepare()
        assert 'Kundendatenbank' in wait('failed')['error']
        call('download',bad,code=409)
        call('install',bad,code=409)
        assert ' start caddy ' in (root / 'docker.log').read_text()
        failure.unlink()
        # Another fetch between preview and installation must invalidate the snapshot.
        old = prepare()
        proof = download(old)
        run('git','update-ref','refs/remotes/orgin/master',before)
        call('install',old,proof=proof)
        wait('failed')
        assert run('git','rev-parse','HEAD') == before
        # The old Git checkout remains untouched, even during a one-time repair.
        repair = state / ('transfer-' + before + '.sh')
        repair.write_text('touch "$TEST_LOG.repaired"\nexec bash scripts/server-transfer.sh "$@"\n')
        active = prepare()
        proof = download(active)
        assert (root / 'docker.log.repaired').exists()
        call('install',old,proof=proof,code=409)
        call('install',active,proof=proof)
        wait('complete')
        assert run('git','rev-parse','HEAD') == target
        assert (app / '.env').read_text() == 'FAKE_VALUE=fixture'
        assert (root / 'docker.log').read_text().count(' run --rm -T migrate') == 1
        call('install',active,proof=proof,code=409)
        call('check')
        wait('current')
        # Run the same transfer command documented for a fresh machine.
        destination = root / 'restored'
        shutil.copytree(app, destination, ignore=shutil.ignore_patterns('.git','.runtime','.env','backups'))
        restore = ['bash','scripts/server-transfer.sh','restore',root / 'saved.tar.age','--identity']
        wrong_key = root / 'other.key'
        run('age-keygen','-o',wrong_key,stderr=subprocess.DEVNULL)
        rejected = subprocess.run([*restore,wrong_key], cwd=destination, capture_output=True)
        assert rejected.returncode != 0 and not (destination / '.env').exists()
        run(*restore,key,cwd=destination)
        assert (destination / '.env').read_bytes() == (app / '.env').read_bytes()
        print('PASS: Unix socket, Git fetch, failed backup, ownership, receipt, changed revision, install, replay, age restore and wrong key')
    finally:
        server.shutdown()
        server.server_close()
        os.chdir(REPO)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='kr-ui-') as tmp:
        test(Path(tmp))
