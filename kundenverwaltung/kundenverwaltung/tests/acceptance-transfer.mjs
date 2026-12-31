// Run from the application directory. Requires the four server images, Docker and Chrome.
// Only the two disposable Compose projects generated here are started or removed.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHmac,randomBytes} from 'node:crypto';
import {cpSync,existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';

const tag='kr-transfer-'+randomBytes(6).toString('hex');
const root=path.resolve('.test-data',tag);
const linux=process.platform==='win32'?'/run/desktop/mnt/host/'+root[0].toLowerCase()+root.slice(2).replaceAll('\\','/'):root;
const domain='transfer-kundenraum.localhost', origin='https://'+domain;
const docker=(args,input)=>execFileSync('docker',args,{input,windowsHide:true,timeout:360000,encoding:'utf8',stdio:['pipe','pipe','inherit']}).trim();
const run=(side,...args)=>docker(['exec','--workdir',linux+'/'+side,'-e','COMPOSE_PROJECT_NAME='+tag+'-'+side,tag,...args]);
const dc=(side,...args)=>run(side,'docker','compose','-f','compose.server.yml',...args);
const sql=(side,query)=>dc(side,'exec','-T','db','psql','-XAtq','-U','postgres','-d','kundenraum','-v','ON_ERROR_STOP=1','-c',query);
const write=(name,body)=>writeFileSync(path.join(root,name),body,{mode:name.endsWith('.mjs')?0o644:0o600});
const fixture=JSON.parse(readFileSync('compose.server.yml','utf8').replaceAll('172.30.93.','172.30.97.'));
fixture.services.caddy.ports=['127.0.0.3:80:80','127.0.0.3:443:443'];
for(const service of Object.values(fixture.services))if(service.healthcheck)service.healthcheck.interval='2s';
for(const service of [fixture.services.worker,fixture.services.web]){
  service.extra_hosts=['api.telegram.org:127.0.0.1'];
  service.environment.NODE_OPTIONS='--import=file:///app/telegram-fixture.mjs';
  service.volumes=[...(service.volumes||[]),'./telegram-fixture.mjs:/app/telegram-fixture.mjs:ro'];
}
const aliases=new Map();
const wizard=process.env.TEST_WIZARD; // key, phrase, install or unset for the existing console path
const secret=()=>randomBytes(32).toString('hex');
const admin={username:'test.umzug',password:secret()},cashier={username:'test.kasse',password:secret()};
let browser,helper=false;
const openBrowser=()=>chromium.launch({headless:true,executablePath:process.env.TEST_CHROME_BINARY||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined),args:['--host-resolver-rules=MAP '+domain+' 127.0.0.3']});

function otp(key){
  const bits=Array.from(key.replace(/\s/g,'').toUpperCase(),c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  const bytes=Buffer.from(bits.match(/.{8}/g).map(s=>parseInt(s,2)));
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const mac=createHmac('sha256',bytes).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
}
async function login(account,initial){
  const page=await browser.newPage({ignoreHTTPSErrors:true});
  page.setDefaultTimeout(25000);
  await page.goto(origin+'/kunden');
  await page.locator('#username').fill(account.username);
  await page.locator('#password').fill(initial||account.password);
  await page.locator('#kc-login').click();
  const submit=()=>page.locator('input[type=submit],button[type=submit]').first().click();
  const ready=page.getByRole('heading',{name:account===admin?'Kunden':'Meine offenen Kunden',exact:true});
  let challenged=false;
  for(let n=0;n<5;n++){
    await page.locator('#password-new,#totp,#otp,#input-error').or(ready).first().waitFor();
    if(await ready.count())break;
    if(await page.locator('#password-new').count()){
      assert.ok(initial);
      await page.locator('#password-new').fill(account.password);
      await page.locator('#password-confirm').fill(account.password);
    }else if(await page.locator('#totp').count()){
      assert.ok(initial && account===admin);
      if(await page.locator('#mode-manual').count())await page.locator('#mode-manual').click();
      account.secret=await page.locator('#kc-totp-secret-key').textContent();
      if(await page.locator('#userLabel').count())await page.locator('#userLabel').fill('Test Umzug');
      await page.locator('#totp').fill(otp(account.secret));
      challenged=true;
    }else if(await page.locator('#otp').count()){
      await page.locator('#otp').fill(otp(account.secret));
      challenged=true;
    }else throw Error('Testanmeldung fehlgeschlagen: '+new URL(page.url()).pathname);
    await submit();
  }
  await ready.waitFor();
  assert.equal(challenged,account===admin);
  return page;
}
async function api(page,resource,method='GET',body){
  const result=await page.evaluate(async({resource,method,body})=>{
    const me=await(await fetch('/api/v1/me')).json();
    const res=await fetch('/api/v1/'+resource,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':me.user.csrf},body:body&&JSON.stringify(body)});
    return {ok:res.ok,status:res.status,data:await res.json()};
  },{resource,method,body});
  assert.ok(result.ok,resource+' HTTP '+result.status);
  return result.data;
}

try{
  mkdirSync(root,{recursive:true});
  const env=readFileSync('deploy/.env.example','utf8').replaceAll('GENERIEREN',secret)
    .replace(/^TELEGRAM_CHAT_ID=.*$/m,'TELEGRAM_CHAT_ID=12345').replace(/^TELEGRAM_BOT_TOKEN=.*$/m,'TELEGRAM_BOT_TOKEN=test_admin_only')
    .replace(/^APP_DOMAIN=.*$/m,'APP_DOMAIN='+domain).replace(/^INITIAL_ADMIN_USERNAME=.*$/m,'INITIAL_ADMIN_USERNAME='+admin.username)
    .replace(/^APP_VERSION=.*$/m,'APP_VERSION='+tag);
  const adminInitial=env.match(/^INITIAL_ADMIN_PASSWORD=(.+)$/m)[1],cashierInitial=secret();
  const dbPassword=env.match(/^POSTGRES_PASSWORD=(.+)$/m)[1];
  for(const entry of Object.values(fixture.services)){
    if(entry.image.startsWith('kundenraum:')){
      entry.image='kundenraum:'+tag;
      aliases.set(process.env.TEST_APP_IMAGE||'kundenraum:payment-transfer-fixture',entry.image);
    }else{
      const image=entry.image;
      entry.image=image.split(':')[0]+':'+tag;
      aliases.set(image,entry.image);
    }
  }
  for(const [base,image] of aliases)docker(['image','tag',base,image]);
  for(const side of ['old','new']){
    const dir=path.join(root,side);
    mkdirSync(path.join(dir,'scripts'),{recursive:true});
    for(const file of ['deploy','keycloak','scripts/server-transfer.sh','scripts/setup-server.mjs','scripts/first-start'])cpSync(file,path.join(dir,file),{recursive:true});
    cpSync('tests/fixtures/first-start.py',path.join(dir,'wizard.py'));
    write(side+'/compose.server.yml',JSON.stringify(fixture));
    write(side+'/telegram-fixture.mjs',`
      import {appendFileSync} from 'node:fs';
      const request=globalThis.fetch;
      globalThis.fetch=async (url,init)=>{
        if(!String(url).startsWith('https://api.telegram.org/'))return request(url,init);
        appendFileSync('/tmp/telegram.jsonl',JSON.stringify({url:String(url),...JSON.parse(init.body)})+'\\n');
        return Response.json({ok:true});
      };
    `);
    cpSync('deploy/Caddyfile.test',path.join(dir,'deploy/Caddyfile'));
  }
  if(wizard!=='install')write('old/.env',env.replace(/^DATABASE_URL=.*$/m,'DATABASE_URL=postgresql://kundenraum:'+dbPassword+'@db:5432/kundenraum'));
  // Drive the real age terminal prompt. The passphrase only belongs to this disposable test.
  write('prompt.exp',String.raw`set timeout 300
spawn -noecho bash scripts/server-transfer.sh {*}$argv
expect {
  -re "(Enter passphrase|Confirm passphrase).*: " { send "fixture-transfer-abc123-fake-only\r"; exp_continue }
  timeout { exit 124 }
  eof { exit [lindex [wait] 3] }
}
`);
  docker(['run','-d','--name',tag,'--mount','type=bind,source='+root+',target='+linux,
    '--mount','type=volume,target='+linux+'/old/backups',
    ...(wizard==='install'?[]:['--mount','type=volume,target='+linux+'/new/backups']),
    '--mount','type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock',
    '--entrypoint','sh','kundenraum-transfer-runner:test','-c','sleep infinity']);
  helper=true;
  await runScenario(adminInitial,cashierInitial);
}finally{
  await browser?.close();
  if(helper){
    for(const side of ['old','new'])if(existsSync(path.join(root,side,'.env')))dc(side,'down','--volumes');
    docker(['rm','-fv',tag]);
  }
  for(const image of aliases.values())if(image.endsWith(':'+tag)&&docker(['image','ls','-q',image]))docker(['image','rm',image]);
  if(path.dirname(root)===path.resolve('.test-data')&&path.basename(root)===tag)rmSync(root,{force:true,recursive:true,maxRetries:3});
}

async function runScenario(adminInitial,cashierInitial){
  if(wizard==='install'){
    console.log(run('new','python3','-IB','wizard.py','install'));
    const initial=readFileSync(path.join(root,'new','.env'),'utf8').match(/^INITIAL_ADMIN_PASSWORD=(.+)$/m)[1];
    browser=await openBrowser();
    await login(admin,initial);
    console.log('PASS Neuinstallation, persönlicher Administrator und OTP');
    return;
  }
  dc('old','up','-d','--wait','db','identity-db');
  dc('old','run','--rm','-T','migrate');
  dc('old','up','-d','keycloak');
  dc('old','run','--rm','-T','bootstrap');
  dc('old','run','--rm','-T','identity-config');
  dc('old','up','-d','--wait','web','worker','caddy');
  browser=await openBrowser();
  const adminPage=await login(admin,adminInitial);
  const cashierId=(await api(adminPage,'users','POST',{action:'create',username:cashier.username,role:'cashier',password:cashierInitial})).subject;
  const customer=await api(adminPage,'customers','POST',{name:'Kunde Umzug',mac_address:'02:10:20:30:40:50',cashier_subject:cashierId,provider:'Art',assignee:'Marko',package_months:1,service_start:'2026-01-31',payment_status:'Unbezahlt'});
  const cashierPage=await login(cashier,cashierInitial);
  sql('old','UPDATE integration_settings SET telegram_enabled=1');
  for(let n=0;n<2;n++)await api(cashierPage,'customers/'+customer.id+'/payment','PATCH',{period_id:customer.period_id,version:customer.version,payment_status:'Bezahlt'});
  await new Promise(resolve=>setTimeout(resolve,1000));
  assert.equal(sql('old',"SELECT status FROM deliveries WHERE notification_kind='cashier_payment'"),'accepted');
  const notice=JSON.parse(dc('old','exec','-T','web','cat','/tmp/telegram.jsonl'));
  assert.equal(notice.chat_id,'12345');
  assert.equal(notice.url,'https://api.telegram.org/bottest_admin_only/sendMessage');
  assert.match(notice.text,/Kunde Umzug[\s\S]+02:10:20:30:40:50[\s\S]+Bezahlt am/);
  dc('old','exec','-T','web','sh','-c','echo fixture > /app/backups/safety-test.dump');
  const cert=dc('old','exec','-T','caddy','sha256sum','/data/caddy/pki/authorities/local/root.crt');
  console.log('PASS Login, OTP, Kassiererkonto und Zahlung vor dem Umzug');
  function transfer(side,...args){
    try{return run(side,'expect','../prompt.exp',...args);}
    catch(e){console.error(e.stdout?.slice(-1700));throw e;}
  }
  if(wizard==='key')console.log(run('old','python3','-IB','wizard.py','export'));
  else console.log(transfer('old','create','--stop').slice(-400));
  const backups=run('old','ls','-1','backups').split('\n');
  assert.equal(backups.length,1);
  assert.match(backups[0],/\.tar\.age$/);
  const backup='../old/backups/'+backups[0];
  assert.throws(()=>run('old','bash','scripts/server-transfer.sh','restore','backups/'+backups[0]),/Command failed/);
  assert.equal(dc('old','ps','-q','web'),'');
  dc('old','down');
  // The target has no tags for the fixture images. Restore must recover them from the archive.
  for(const image of aliases.values())docker(['image','rm',image]);
  run('new','sh','-c','head -c 8192 "$1" > backups/truncated.age','sh',backup);
  assert.throws(()=>run('new','expect','../prompt.exp','restore','backups/truncated.age'),/Command failed/);
  assert.ok(!existsSync(path.join(root,'new','.env')));
  if(wizard)console.log(run('new','python3','-IB','wizard.py',wizard,backup));
  else console.log(transfer('new','restore',backup).slice(-600));
  assert.equal(dc('new','exec','-T','web','cat','/app/backups/safety-test.dump'),'fixture');
  assert.equal(dc('new','exec','-T','caddy','sha256sum','/data/caddy/pki/authorities/local/root.crt'),cert);
  assert.equal(sql('new','SELECT count(*) FROM web_sessions'),'0');
  assert.ok(readFileSync(path.join(root,'old/.env')).equals(readFileSync(path.join(root,'new/.env'))));
  const restoredAdmin=await login(admin),restoredCashier=await login(cashier);
  assert.equal((await api(restoredCashier,'me')).user.subject,cashierId);
  const restored=(await api(restoredAdmin,'customers/'+customer.id)).data;
  for(const k of ['id','name','customer_number','cashier_subject','mac_address'])assert.equal(restored[k],customer[k]);
  assert.equal(restored.payment_status,'Bezahlt');
  console.log('PASS Ein Archiv, beide Konten mit bisherigen Passwörtern, dasselbe OTP-Gerät, Kunde, Zuordnung, Zahlung, .env, Zertifikat und Sicherheitsbackup');
}
