import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const bash = process.env.TEST_BASH_BINARY || (process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash');

test('Serverbackup vergleicht bei geänderter Docker-Index-ID das laufende Plattform-Manifest', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'kundenraum-transfer-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  for (const dir of ['tools','deploy','keycloak/theme/kundenraum','scripts']) {
    mkdirSync(path.join(root,dir), {recursive:true});
  }
  for (const file of ['compose.server.yml','.env','keycloak/kundenraum-realm.json','keycloak/theme/kundenraum/theme.properties',
    ...['init-database.sh','domain-env.sh','start-caddy.sh','Caddyfile','Caddyfile.http','routes.caddy'].map(name=>'deploy/'+name)]) {
    writeFileSync(path.join(root,file),'fixture');
  }
  const install = (name:string, source:string) => writeFileSync(path.join(root,name),source.replaceAll('\r\n','\n'),{mode:0o755});
  install('scripts/server-transfer.sh',readFileSync('scripts/server-transfer.sh','utf8'));
  install('tools/docker',readFileSync('tests/fixtures/gui-docker.sh','utf8'));
  // This fixture inspects a plain tar of fictional data. The Linux suite uses real age and flock.
  install('tools/age','#!/bin/bash\ncat\n');
  install('tools/flock','#!/bin/bash\nexit 0\n');
  const run = (command:string, scenario:string) => spawnSync(bash, ['-c',
    'export PATH="$PWD/tools:$PATH" TEST_LOG="$PWD/$TEST_IMAGE.log"; '+command], {
    cwd:root, encoding:'utf8', windowsHide:true, env:{...process.env, SUDO_UID:'', TEST_IMAGE:scenario, UPDATE_RECIPIENT:'age1'+'a'.repeat(58)},
  });
  const create = 'bash scripts/server-transfer.sh create --update';
  for (const scenario of ['unknown','different','changed']) {
    const result = run(create, scenario);
    assert.notEqual(result.status,0);
    assert.match(result.stdout.trim().split('\n').at(-1)!, scenario==='changed' ? /STEP=image-check/ : /STEP=image-keycloak/);
    const calls = readFileSync(path.join(root,scenario+'.log'),'utf8');
    assert.doesNotMatch(calls,/ stop caddy | pg_dump /);
    assert.equal(readdirSync(path.join(root,'backups')).some(f=>f.endsWith('.age')),false);
  }
  const success = run(create,'same');
  assert.equal(success.status,0,success.stdout+success.stderr);
  assert.match(success.stdout,/Gleiches Plattform-Manifest für keycloak bestätigt/);
  const calls = readFileSync(path.join(root,'same.log'),'utf8');
  assert.equal(calls.match(/image inspect --platform linux\/amd64/g)?.length,1);
  assert.doesNotMatch(calls,/image (tag|rm)|image inspect .*previous-index/);
  assert.match(calls,/ pg_dump -U postgres -d kundenraum /);
  assert.match(calls,/ pg_dump -U postgres -d keycloak /);
  assert.match(calls,/ start caddy /);
  const inventory = run('tar -xOf backups/*.tar.age images','same');
  assert.equal(inventory.stdout.trim(),'test-image sha256:fixture');
});
