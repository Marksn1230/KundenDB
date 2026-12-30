import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer, type Server} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,mkdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {SignJWT,generateKeyPair,exportJWK} from 'jose';
import {chromium} from 'playwright';
import SwaggerParser from '@apidevtools/swagger-parser';
import {DatabaseSync} from 'node:sqlite';
import {addDays,addMonths,today} from '../lib/domain';
import {reportFixture} from './fixtures/report';
import {updateService} from './fixtures/update-service';

async function listen(server:Server){await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));return (server.address() as {port:number}).port;}
test('REST, OIDC/PKCE, Rollen, CSRF, widerrufbare Sitzungen und responsive Browserabläufe', {timeout:120000},async t=>{
  if(!existsSync(path.join(process.env.NEXT_DIST_DIR||'.next','BUILD_ID')))throw new Error('Vor dem HTTP-Test npm run build ausführen.');
  const {privateKey,publicKey}=await generateKeyPair('RS256'),jwk=await exportJWK(publicKey);Object.assign(jwk,{kid:'fixture-key',alg:'RS256',use:'sig'});
  let issuer='',origin='',tokenDiagnostic='';const codes=new Map<string,{nonce:string;challenge:string;redirect:string}>();
  let discoveryUnavailable=true,browserSubject='fixture-admin';
  let registration:'cancelled'|'fresh'|'old'|'unavailable'='cancelled';
  const identityUsers=new Map<string,any>();const identityOperations:any[]=[];
  const iat=Math.floor(Date.now()/1000);
  const fixture=createServer(async(req,res)=>{
    const url=new URL(req.url!,issuer||'http://localhost');res.setHeader('Content-Type','application/json');
    const send=(body:unknown,status=200)=>{res.statusCode=status;res.end(JSON.stringify(body));};
    if(url.pathname.endsWith('/.well-known/openid-configuration')&&discoveryUnavailable)return send({error:'temporarily_unavailable'},503);
    if(url.pathname.endsWith('/.well-known/openid-configuration'))return send({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',introspection_endpoint:issuer+'/introspect',jwks_uri:issuer+'/jwks',response_types_supported:['code'],subject_types_supported:['public'],id_token_signing_alg_values_supported:['RS256'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['client_secret_post']});
    if(url.pathname.endsWith('/jwks'))return send({keys:[jwk]});
    if(url.pathname.endsWith('/authorize')){
      assert.equal(url.searchParams.get('code_challenge_method'),'S256');
      const code=randomBytes(16).toString('hex');codes.set(code,{nonce:url.searchParams.get('nonce')!,challenge:url.searchParams.get('code_challenge')!,redirect:url.searchParams.get('redirect_uri')!});
      const redirect=new URL(url.searchParams.get('redirect_uri')!);redirect.searchParams.set('state',url.searchParams.get('state')!);redirect.searchParams.set('code',code);redirect.searchParams.set('iss',issuer);
      if(url.searchParams.get('kc_action')==='webauthn-register-passwordless'){
        redirect.searchParams.set('kc_action','webauthn-register-passwordless');
        redirect.searchParams.set('kc_action_status',registration==='cancelled'?'cancelled':'success');
      }
      res.writeHead(302,{Location:redirect.toString()});res.end();return;
    }
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk);const rawBody=Buffer.concat(chunks).toString();const body=new URLSearchParams(rawBody);
    if(url.pathname.startsWith('/admin/realms/kundenraum')){
      if(req.headers.authorization!=='Bearer fixture-management')return send({error:'unauthorized'},401);
      const resource=url.pathname.slice('/admin/realms/kundenraum'.length),data=rawBody?JSON.parse(rawBody):undefined;
      if(resource==='/users/fixture-admin/credentials'&&req.method==='GET'){
        if(registration==='unavailable')return send({},503);
        return send([{type:'webauthn-passwordless',createdDate:registration==='fresh'?Date.now():1,
          credentialData:'fixture-credential-private'}, {type:'otp',createdDate:Date.now()}]);
      }
      if(resource.startsWith('/roles/')&&req.method==='GET')return send({id:resource.split('/').pop(),name:resource.split('/').pop()});
      if(resource==='/users'&&req.method==='POST'){
        if([...identityUsers.values()].some(u=>u.username===data.username))return send({error:'conflict'},409);
        const id='managed-'+randomBytes(8).toString('hex');identityUsers.set(id,{...data,id});identityOperations.push({action:'create',subject:id,temporary:data.credentials[0].temporary,required_actions:data.requiredActions});
        res.setHeader('Location',issuer.split('/realms/')[0]+'/admin/realms/kundenraum/users/'+id);return send({},201);
      }
      const match=resource.match(/^\/users\/([^/]+)(.*)$/);
      if(match){const id=match[1],suffix=match[2],user=identityUsers.get(id);if(!user)return send({error:'not_found'},404);
        if(suffix==='/reset-password'&&req.method==='PUT'){identityOperations.push({action:'reset',subject:id,temporary:data.temporary});user.credentials=[data];return send({},204);}
        if(suffix==='/logout'){identityOperations.push({action:'logout',subject:id});return send({},204);}
        if(suffix==='/role-mappings/realm'){identityOperations.push({action:'role',subject:id});return send({},204);}
        if(suffix===''&&req.method==='PUT'){Object.assign(user,data);return send({},204);}
      }
      return send({error:'not_found'},404);
    }

    if(url.pathname.endsWith('/token')&&body.get('grant_type')==='client_credentials')return send({access_token:'fixture-management',token_type:'Bearer',expires_in:300});
    if(url.pathname.endsWith('/token')){
      const code=codes.get(body.get('code')||'');codes.delete(body.get('code')||'');
      if(!code||body.get('client_secret')!=='fixture-client-secret'||createHash('sha256').update(body.get('code_verifier')||'').digest('base64url')!==code.challenge||body.get('redirect_uri')!==code.redirect){tokenDiagnostic=JSON.stringify({code_found:!!code,secret_match:body.get('client_secret')==='fixture-client-secret',pkce_match:!!code&&createHash('sha256').update(body.get('code_verifier')||'').digest('base64url')===code.challenge,redirect_match:body.get('redirect_uri')===code?.redirect});return send({error:'invalid_grant'},400);}
      const idToken=await new SignJWT({nonce:code.nonce,acr:'2'}).setProtectedHeader({alg:'RS256',kid:'fixture-key'}).setIssuer(issuer).setSubject(browserSubject).setAudience('fixture-client').setIssuedAt().setExpirationTime('15m').sign(privateKey);
      return send({access_token:browserSubject,token_type:'Bearer',expires_in:900,id_token:idToken});
    }
    if(url.pathname.endsWith('/introspect')){
      const token=body.get('token')||'';
      if(token==='fixture-cashier')return send({active:true,sub:token,preferred_username:'kasse@example.invalid',name:'Demo Kasse',iat,exp:iat+3600,iss:issuer,aud:'kundenraum-api',acr:'1',realm_access:{roles:['kassierer']}});
      if(!['fixture-admin','fixture-employee','fixture-no-mfa','fixture-wrong-aud'].includes(token))return send({active:false});
      return send({active:true,sub:token==='fixture-employee'?'fixture-employee':'fixture-admin',preferred_username:token==='fixture-employee'?'mitarbeiter@example.invalid':'admin@example.invalid',name:token==='fixture-employee'?'Demo Mitarbeiter':'Demo Administrator',iat,exp:iat+3600,iss:issuer,aud:token==='fixture-wrong-aud'?'other-api':'kundenraum-api',acr:token==='fixture-no-mfa'?'1':'2',realm_access:{roles:[token==='fixture-employee'?'mitarbeiter':'administrator']}});
    }
    return send({error:'not_found'},404);
  });
  issuer='http://127.0.0.1:'+await listen(fixture)+'/realms/fixture';
  const portServer=createServer();const port=await listen(portServer);await new Promise<void>(resolve=>portServer.close(()=>resolve()));origin='http://127.0.0.1:'+port;
  const dir=mkdtempSync(path.join(tmpdir(),'kundenraum-api-')),database=path.join(dir,'test.sqlite');
  const updater = await updateService(dir);
  t.after(()=>updater.server.close());
  let serverLog='';
  const googleLog=path.join(dir,'google.log');
  const realMaps=process.env.KUNDENRAUM_TEST_MAPS;
  const mapEnv=realMaps?{KUNDENRAUM_MAPS_DIR:realMaps}:{KUNDENRAUM_MAPS_DIR:path.join(dir,'maps'),KUNDENRAUM_ROUTER_HOME:dir};
  const botEnv={SESSION_ENCRYPTION_KEY:randomBytes(32).toString('hex'),TELEGRAM_BOT_TOKEN:'123:fixture',TELEGRAM_CHAT_ID:'987654',TELEGRAM_TEST_FILE:path.join(dir,'telegram.json')};
  const child=spawn(process.execPath,['--import','./tests/fixtures/google-people.mjs','--import','./tests/fixtures/telegram.mjs',...realMaps?[]:['--import','./tests/fixtures/local-router.mjs'],'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{env:{...process.env,...mapEnv,GOOGLE_TEST_LOG:googleLog,UPDATE_SOCKET:updater.socket,APP_URL:origin,DATABASE_PATH:database,OIDC_ISSUER:issuer,OIDC_CLIENT_ID:'fixture-client',OIDC_CLIENT_SECRET:'fixture-client-secret',...botEnv,ALLOW_LOCAL_HTTP:'true',OIDC_INTERNAL_URL:'',DATABASE_URL:'',OIDC_PROXY_ENABLED:'false',OIDC_ADMIN_URL:issuer.split('/realms/')[0]+'/admin/realms/kundenraum'},stdio:['ignore','pipe','pipe'],windowsHide:true});
  child.stdout.on('data',d=>serverLog+=d);child.stderr.on('data',d=>serverLog+=d);
  t.after(async()=>{child.kill();await new Promise<void>(resolve=>fixture.close(()=>resolve()));});
  for(let i=0;i<100;i++){try{if((await fetch(origin+'/api/v1/me')).ok)break;}catch{}if(i===99)throw new Error('Server nicht bereit: '+serverLog);await new Promise(r=>setTimeout(r,100));}
  const call=(endpoint:string,token?:string,method='GET',body?:unknown)=>fetch(origin+'/api/v1/'+endpoint,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  await t.test('Nicht erreichbarer Anmeldedienst zeigt HTML-Loginhinweis und erholt sich ohne Serverneustart',async()=>{
    const unavailable=await fetch(origin+'/api/auth/login',{redirect:'manual'});assert.equal(unavailable.status,302);assert.match(unavailable.headers.get('location')||'',/auth_error=provider_unavailable/);
    discoveryUnavailable=false;
    const recovered=await fetch(origin+'/api/auth/login',{redirect:'manual'});assert.equal(recovered.status,302);assert.ok((recovered.headers.get('location')||'').startsWith(issuer+'/authorize'));
  });
  await t.test('Jeder geschützte API-Bereich verweigert anonymen Zugriff und unpassende Rollen',async()=>{
    for(const endpoint of ['customers','customers/1','customers/due?group=expired','reports','settings','users','audit','deliveries','messages/preview','backups'])assert.equal((await call(endpoint)).status,401,endpoint);
    assert.equal((await call('customers',undefined,'POST',{})).status,401);
    assert.equal((await call('imports/commit',undefined,'POST',{})).status,401);
    assert.equal((await call('customers','invalid')).status,401);
    assert.equal((await call('settings','fixture-employee')).status,403);
    for(const endpoint of ['settings/cashier-telegram','settings/versions','updates','google-contacts','settings/telegram-control']){assert.equal((await call(endpoint)).status,401);assert.equal((await call(endpoint,'fixture-employee')).status,403);assert.equal((await call(endpoint,'fixture-no-mfa')).status,403);}
    assert.equal((await call('updates','fixture-admin')).status,403);
    assert.equal((await call('updates/check','fixture-admin','POST',{})).status,403);
    assert.deepEqual(updater.calls,[]);
    assert.equal((await call('messages/cashier-telegram-test','fixture-employee','POST',{subject:'other'})).status,403);
    assert.equal((await call('messages/cashier-telegram-chats','fixture-employee','POST',{})).status,403);
    assert.equal((await call('backups','fixture-employee')).status,403);assert.equal((await call('backups','fixture-admin')).status,403);
    assert.equal((await call('audit','fixture-employee')).status,403);
    assert.equal((await call('users','fixture-employee')).status,403);
    assert.equal((await call('settings','fixture-no-mfa')).status,403);
    assert.equal((await call('customers','fixture-wrong-aud')).status,401);
  });
  await t.test('Kontakt-Export erfordert Administratorrechte und liefert bei leerer Liste keine leere Datei',async()=>{
    const endpoint = 'customers/contacts.vcf';
    assert.equal((await call(endpoint)).status,401);
    for (const token of ['fixture-employee','fixture-no-mfa']) assert.equal((await call(endpoint,token)).status,403);
    const empty = await call(endpoint,'fixture-admin');
    assert.equal(empty.status,400);
    assert.match((await empty.json()).error.message,/Handynummer/);
  });
  await t.test('REST-CRUD nutzt dieselben Regeln, Versionen und getrennten Rechte',async()=>{
    const data={name:'Fiktives API-Konto',mac_address:'02-11-22-33-44-01',provider:'Art',assignee:'Marko',package_months:1,service_start:'2026-01-31',payment_status:'Unbezahlt',postal_code:'00123'};
    const response=await call('customers','fixture-employee','POST',data);assert.equal(response.status,201);const c=await response.json();assert.equal(c.service_end,'2026-02-28');assert.match(c.customer_number,/^[A-Z0-9]{6}$/);assert.equal(c.postal_code,'00123');
    const list=await(await call('customers?q='+c.customer_number,'fixture-employee')).json();assert.equal(list.total,1);
    assert.equal((await call('customers/'+c.id,'fixture-employee','DELETE',{version:c.version,confirm:true})).status,403);
    assert.equal((await call('customers/'+c.id,'fixture-admin','PATCH',{version:c.version,data:{customer_number:'HACKED'}})).status,400);
    const changed=await call('customers/'+c.id,'fixture-employee','PATCH',{version:c.version,data:{comment:'Fiktive Änderung'}});assert.equal(changed.status,200);
    const updated=await changed.json();for(const field of ['provider','assignee','service_start','service_end','package_months','payment_status','due_date','postal_code','customer_number','period_id'])assert.equal(updated[field],c[field],'PATCH muss '+field+' erhalten');
    assert.equal((await call('customers/'+c.id,'fixture-employee','PATCH',{version:c.version,data:{comment:'Veraltet'}})).status,409);
    assert.equal((await call('customers?per_page=1000','fixture-employee')).status,400);
    assert.equal((await call('settings','fixture-admin')).status,200);
    const cashierBot=await(await call('settings/cashier-telegram','fixture-admin')).json();assert.equal(cashierBot.enabled,false);assert.equal(cashierBot.token_configured,false);assert.equal('token_ciphertext' in cashierBot,false);
    const inventory=await(await call('settings/versions','fixture-admin')).json();assert.ok(inventory.components.some((v:{name:string})=>v.name==='Node.js'));
    for(let i=0;i<8;i++)assert.equal((await call('customers','fixture-admin','POST',{name:'demo.konto.'+(i+1),mac_address:'02:22:00:00:00:'+String(i+1).padStart(2,'0'),provider:i%2?'Art':'2GO',assignee:['Marko','Mirko','Satem'][i%3],package_months:12,service_start:addDays(today(),-60),service_end:addDays(today(),i*7-8),payment_status:['Bezahlt','Unbezahlt','Unbekannt'][i%3]})).status,201);
  });
  await t.test('Fälligkeits-API ist geschützt, paginiert und verwendet nur aktuelle Enddaten',async()=>{
    const response=await call('customers/due?group=upcoming&page=1&per_page=1','fixture-employee');assert.equal(response.status,200);const due=await response.json();assert.equal(due.total,2);assert.equal(due.data.length,1);assert.ok(due.data.every((c:any)=>c.service_end>=due.as_of&&c.service_end<=due.through));
    const expired=await(await call('customers/due?group=expired','fixture-admin')).json();assert.equal(expired.total,3);assert.ok(expired.data.every((c:any)=>c.service_end<expired.as_of));assert.equal((await call('customers/due?group=ungültig','fixture-admin')).status,400);
  });
  await t.test('Administrator legt Benutzer mit temporärem Passwort an und setzt Passwörter ohne E-Mail zurück',async()=>{
    const secret='Nur-fuer-den-Test-123456!';
    assert.equal((await call('users','fixture-employee','POST',{action:'create',username:'neuer.mitarbeiter',role:'employee',password:secret})).status,403);
    const creation=await call('users','fixture-admin','POST',{action:'create',username:'neuer.mitarbeiter',role:'employee',password:secret});assert.equal(creation.status,200);
    const text=await creation.text();assert.equal(text.includes(secret),false);const created=JSON.parse(text);
    assert.deepEqual(identityOperations.find(x=>x.action==='create')?.required_actions,['UPDATE_PASSWORD']);
    assert.equal(identityOperations.find(x=>x.action==='create')?.temporary,true);
    const accounts=await(await call('users','fixture-admin')).json();assert.ok(accounts.data.some((u:any)=>u.subject===created.subject&&u.username==='neuer.mitarbeiter'));assert.equal(JSON.stringify(accounts).includes(secret),false);
    const connection=new DatabaseSync(database);connection.prepare('INSERT INTO web_sessions(token_hash,subject,access_token,expires_at,csrf) VALUES(?,?,?,?,?)').run('fixture-old-session',created.subject,'opaque-test-only',Date.now()+60000,'test-only');connection.close();
    assert.equal((await call('users','fixture-employee','POST',{action:'reset',subject:created.subject,password:'Neues-Testpasswort-123!'})).status,403);
    const reset=await call('users','fixture-admin','POST',{action:'reset',subject:created.subject,password:'Neues-Testpasswort-123!'});assert.equal(reset.status,200);
    assert.equal(identityOperations.find(x=>x.action==='reset')?.temporary,true);
    const after=new DatabaseSync(database);assert.equal(after.prepare('SELECT COUNT(*) AS n FROM web_sessions WHERE subject=?').get(created.subject)!.n,0);assert.ok(Number(after.prepare('SELECT not_before FROM principals WHERE subject=?').get(created.subject)!.not_before)>0);
    assert.equal(after.prepare("SELECT changes FROM audit_log WHERE action='identity.password.reset'").all().some(x=>String(x.changes).includes('Neues-Testpasswort')),false);after.close();
  });
  await t.test('Massenaktionen prüfen HTTP-Berechtigung und aktuelle Zahlungszeiträume',async()=>{
    assert.equal((await call('bulk/preview',undefined,'POST',{action:'paid',customers:[{id:1,version:1}]})).status,401);
    const details=await(await call('customers/1','fixture-employee')).json(),c=details.data;
    assert.equal((await call('bulk/preview','fixture-employee','POST',{action:'whatsapp',customers:[{id:c.id,version:c.version}]})).status,403);
    const preview=await(await call('bulk/preview','fixture-employee','POST',{action:'paid',customers:[{id:c.id,version:c.version}]})).json();
    const result=await(await call('bulk/commit','fixture-employee','POST',{batch_id:preview.id,confirm:true})).json();assert.equal(result.successful,1);
    const repeated=await(await call('bulk/commit','fixture-employee','POST',{batch_id:preview.id,confirm:true})).json();assert.deepEqual(repeated,result);
  });
  await t.test('OpenAPI-Dokument ist strukturell gültig',async()=>{const spec=await(await call('openapi.json')).json();await SwaggerParser.validate(spec);});
  const browser=await chromium.launch({headless:true,executablePath:existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined});t.after(()=>browser.close());
  await t.test('Passkey-Erstellung trennt lokalen Passwortmanager und externe Geräte, respektiert Keycloak und erlaubt Wiederholung',async()=>{
    const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
    try{
      const p=await ctx.newPage();
      p.setDefaultTimeout(4000);
      const base='http://localhost:'+port;
      const script=readFileSync('keycloak/theme/kundenraum/login/resources/js/passkey-registration.js','utf8');
      await p.route(base+'/register.js',route=>route.fulfill({contentType:'text/javascript',body:script}));
      // Only the Keycloak import map and the provider response are simulated.
      await p.route(base+'/codec.js',route=>route.fulfill({contentType:'text/javascript',body:`
        export const base64url={
          parse:s=>Uint8Array.fromBase64(s,{alphabet:"base64url"}),
          stringify:b=>b.toBase64({alphabet:"base64url",omitPadding:true})
        };
      `}));
      await p.route(base+'/register',route=>route.fulfill({contentType:'text/html',body:`
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <script type="importmap">{"imports":{"rfc4648":"/codec.js"}}</script>
        <form id="register">
          ${['authenticatorLabel','publicKeyCredentialId','clientDataJSON','attestationObject','authenticatorAttachment','transports'].map(k=>'<input type="hidden" name="'+k+'">').join('')}
          <button type="button" disabled id="registerWebAuthn">Auf diesem Gerät speichern</button>
          <button type="button" disabled id="registerWebAuthnOther">QR-Code oder Sicherheitsschlüssel</button>
          <details id="kr-provider-help"><summary>Hilfe</summary></details>
        </form>
        <p id="kr-passkey-status" role="status"></p>
        <script type="module">
          import {setupRegistration} from '/register.js';
          let attempts=0;
          Object.defineProperty(navigator.credentials,'create',{value:async({publicKey})=>{
            document.body.dataset.active=String(navigator.userActivation.isActive);
            document.body.dataset.options=JSON.stringify(publicKey.authenticatorSelection);
            document.body.dataset.hints=JSON.stringify(publicKey.hints);
            if(!attempts++)throw new DOMException('Cancel','NotAllowedError');
            return {rawId:new Uint8Array([0]),response:{clientDataJSON:new Uint8Array([1]),attestationObject:new Uint8Array([2])}};
          }});
          document.querySelector('form').onsubmit=e=>{e.preventDefault();document.body.dataset.saved='yes'};
          setupRegistration({challenge:'YQ',userId:'Yg',username:'demo',rpName:'Kundenraum',rpId:'localhost',algorithms:[-7],
            attachment:location.hash.slice(1)||'not specified',residentKey:'required',userVerification:'required'});
        </script>
      `}));
      let prompts=0;
      p.on('dialog',async dialog=>{prompts++;await dialog.dismiss()});
      const labels=new Set<string>();
      for(const local of [true,false]){
        await p.goto(base+'/register');
        const button=p.locator(local?'#registerWebAuthn':'#registerWebAuthnOther');
        await button.tap();
        await p.getByText(local?/Dialog wurde geschlossen/:/andere Gerät oder der Sicherheitsschlüssel/).waitFor();
        assert.equal(await p.locator('body').getAttribute('data-active'),'true');
        assert.deepEqual(JSON.parse((await p.locator('body').getAttribute('data-options'))!),{
          userVerification:'required',residentKey:'required',requireResidentKey:true,
          authenticatorAttachment:local?'platform':'cross-platform',
        });
        assert.deepEqual(JSON.parse((await p.locator('body').getAttribute('data-hints'))!),local?['client-device']:['hybrid','security-key']);
        assert.equal(await p.locator('details[open]').count(),local?1:0);
        await button.tap();
        await p.locator('body[data-saved=yes]').waitFor();
        labels.add(await p.locator('[name=authenticatorLabel]').inputValue());
      }
      for(const attachment of ['platform','cross-platform']){
        await p.goto(base+'/register#'+attachment);
        await p.reload();
        assert.equal(await p.locator('#registerWebAuthn').isEnabled(),attachment==='platform');
        assert.equal(await p.locator('#registerWebAuthnOther').isEnabled(),attachment==='cross-platform');
      }
      assert.equal(labels.size,2);
      assert.equal(prompts,0);
    }finally{await ctx.close()}
  });
  await t.test('Passkey-Rückkehr bestätigt nur eine neue Registrierung, einmalig und ohne Anmeldedaten im Browser',async()=>{
    const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
    try{
      const p=await ctx.newPage();
      p.setDefaultTimeout(5000);
      for(const [scenario,title] of [
        ['cancelled','Einrichtung abgebrochen'],['fresh','Passkey registriert'],
        ['old','Passkey nicht bestätigt'],['unavailable','Passkey nicht bestätigt'],
      ] as const){
        registration=scenario;
        const response=p.waitForResponse(r=>r.url()===origin+'/api/v1/me');
        await p.goto(origin+'/api/auth/login?action=passkey');
        await p.getByRole('dialog',{name:title,exact:true}).waitFor();
        assert.doesNotMatch(await(await response).text(),/fixture-credential-private|credentialData/);
        await p.getByRole('button',{name:'Verstanden'}).click();
        const me=await(await ctx.request.get(origin+'/api/v1/me')).json();
        assert.equal(me.user.role,'admin');
        assert.equal(me.passkeyResult,undefined);
      }
    }finally{await ctx.close()}
  });
  await t.test('Geschützter interner Link kehrt nach Login zurück und lädt vorher keine Kunden',async()=>{
    const redirect=await fetch(origin+'/kunden?provider=Art&q=Fiktives',{redirect:'manual'});assert.equal(redirect.status,307);assert.ok(redirect.headers.get('location')?.includes('returnTo='));
    const isolated=await browser.newContext(),protectedPage=await isolated.newPage();let premature=false;
    protectedPage.on('request',r=>{if(r.url().includes('/api/v1/customers')&&!r.headers().cookie?.includes('kr_session='))premature=true;});
    await protectedPage.goto(origin+'/kunden?provider=Art&q=Fiktives');await protectedPage.getByRole('heading',{name:'Kunden',exact:true}).waitFor();assert.equal(new URL(protectedPage.url()).pathname,'/kunden');assert.equal(new URL(protectedPage.url()).search,'?provider=Art&q=Fiktives');assert.equal(await protectedPage.getByRole('textbox',{name:'Kunden suchen'}).inputValue(),'Fiktives');assert.equal(premature,false);await isolated.close();
  });
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();const pageErrors:string[]=[];page.on('pageerror',e=>pageErrors.push(e.message));
  mkdirSync('test-results',{recursive:true});
  await t.test('Browser: OIDC-Rücksprung, Kundensuche, Formularvorschau, Importfreigabe und mobile Navigation',async()=>{
    await page.goto(origin+'/?auth_error=1');await page.getByRole('link',{name:/Sicher anmelden/}).waitFor();await page.screenshot({path:'test-results/login-desktop.png',fullPage:true,animations:'disabled'});
    await page.getByRole('link',{name:/Sicher anmelden/}).click();await page.getByRole('heading',{name:/^Guten Tag, /}).waitFor({timeout:8000}).catch(()=>{throw new Error('OIDC-Test fehlgeschlagen: '+page.url()+'; Diagnose: '+tokenDiagnostic+'; Server: '+serverLog);});const quick=page.getByRole('group',{name:'Kunden filtern'});
    await quick.getByRole('button',{name:'Alle 9',exact:true}).waitFor();
    assert.equal(await quick.getByRole('button',{name:'Alle 9'}).getAttribute('aria-pressed'),'true');
    await page.screenshot({path:'test-results/dashboard-desktop.png',fullPage:true,animations:'disabled'});
    await quick.getByRole('button',{name:/^Serviceende/}).click();
    const expiredRow=page.locator('tr[data-customer-id]').filter({hasText:'demo.konto.1'});
    await expiredRow.getByText('Abgelaufen',{exact:true}).waitFor();
    await expiredRow.click();
    const expiredGroup=page.getByRole('complementary',{name:'Kundenblatt'});
    await expiredGroup.getByRole('button',{name:'demo.konto.1 löschen',exact:true}).click();const deletion=page.getByRole('dialog');assert.ok((await deletion.innerText()).includes('demo.konto.1'));assert.match(await deletion.innerText(),/[A-Z0-9]{6}/);await deletion.getByRole('button',{name:'Abbrechen',exact:true}).click();await expiredGroup.getByRole('button',{name:'demo.konto.1 verlängern',exact:true}).click();const renewal=page.getByRole('dialog');await renewal.getByLabel('Zahlungsstatus für den neuen Zeitraum').selectOption('keep');await renewal.getByText('Fälligkeit: '+addMonths(today(),1).split('-').reverse().join('.'),{exact:true}).waitFor();await renewal.getByRole('button',{name:'Verbindlich verlängern'}).click();await expiredRow.waitFor({state:'hidden'});
    await page.locator('.nav-link').filter({hasText:'Kunden'}).click();
    await page.keyboard.press('Control+k');
    assert.ok(await page.getByRole('textbox',{name:'Kunden suchen'}).evaluate(el=>el===document.activeElement));
    await page.getByRole('textbox',{name:'Kunden suchen'}).fill('Fiktives API-Konto');await page.getByRole('button',{name:/Fiktives API-Konto/}).first().waitFor();
    await page.getByRole('textbox',{name:'Kunden suchen'}).fill('demo.konto.2');const paymentRow=page.locator('tr[data-customer-id]').filter({hasText:'demo.konto.2'});
    await paymentRow.click();
    const paidButton=expiredGroup.getByRole('button',{name:'Als bezahlt markieren',exact:true});
    await paidButton.click();
    await page.getByRole('button',{name:'Zahlung buchen'}).click();
    await paidButton.waitFor({state:'hidden'});
    await paymentRow.getByText('Bezahlt',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await expiredGroup.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Kunde anlegen',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByLabel('Servicebeginn *',{exact:true}).fill('2026-01-31');await dialog.getByLabel('Paket *').selectOption('1');
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('input')).some(e=>e.readOnly&&e.value==='28.02.2026'));await dialog.getByRole('button',{name:'Abbrechen',exact:true}).click();await page.getByRole('button',{name:'Änderungen verwerfen',exact:true}).click();
    await page.locator('.nav-link').filter({hasText:'Import'}).click();await page.locator('input[type=file]').setInputFiles({name:'mgmt.csv',mimeType:'text/csv',buffer:Buffer.from('Name;MAC-Adresse;Serviceende\nDemo Import;02:33:00:00:00:01;31.12.2027')});await page.getByRole('button',{name:'Vorschau erstellen'}).click();await page.getByRole('button',{name:'Auswahl importieren'}).waitFor();assert.equal(await page.getByRole('button',{name:'Auswahl importieren'}).isDisabled(),true);
    await page.getByRole('checkbox',{name:'Zeile 2 freigeben'}).check();await page.getByRole('button',{name:'Auswahl importieren'}).click();await page.getByRole('button',{name:'Jetzt importieren'}).click();await page.getByText('Import abgeschlossen',{exact:true}).waitFor();
    await page.getByRole('checkbox',{name:'Nur bestehende Kunden aktualisieren',exact:true}).check();await page.locator('input[type=file]').setInputFiles({name:'bestehende.csv',mimeType:'text/csv',buffer:Buffer.from('Name;MAC-Adresse;Serviceende\nFiktives API-Konto;02:11:22:33:44:55;31.12.2028\ndemo.konto.2;02:22:00:00:00:02;31.12.2028\nKein Konto;Unknown.Account;31.12.2028')});await page.getByRole('button',{name:'Vorschau erstellen'}).click();const row2=page.getByRole('checkbox',{name:'Zeile 2 freigeben',exact:true});assert.equal(await row2.isDisabled(),false);await page.getByRole('button',{name:'Alle in dieser Kategorie auswählen / abwählen',exact:true}).click();assert.equal(await row2.isChecked(),true);assert.equal(await page.getByRole('checkbox',{name:'MAC-Adresse Zeile 2 aktualisieren',exact:true}).isChecked(),false);assert.equal(await page.getByRole('checkbox',{name:'Zeile 3 freigeben',exact:true}).isChecked(),true);await page.getByRole('checkbox',{name:'MAC-Adresse Zeile 2 aktualisieren',exact:true}).check();await row2.check();await page.screenshot({path:'test-results/import-existing-desktop.png',fullPage:true});await page.getByRole('button',{name:'Auswahl importieren'}).click();await page.getByRole('button',{name:'Jetzt importieren'}).click();await page.getByText('Import abgeschlossen',{exact:true}).waitFor();
    await page.locator('input[type=file]').setInputFiles({name:'nur-mac.csv',mimeType:'text/csv',buffer:Buffer.from('Name;MAC-Adresse;Serviceende\nNeu benanntes Testkonto;02:11:22:33:44:55;31.12.2029')});await page.getByRole('button',{name:'Vorschau erstellen'}).click();assert.equal(await page.getByRole('checkbox',{name:'Name Zeile 2 aktualisieren',exact:true}).isChecked(),false);await page.getByRole('checkbox',{name:'Serviceende Zeile 2 übernehmen',exact:true}).check();await page.getByRole('button',{name:'Auswahl importieren'}).click();await page.getByRole('button',{name:'Jetzt importieren'}).click();await page.getByText('Import abgeschlossen',{exact:true}).waitFor();const afterEnd=await(await call('customers/1','fixture-admin')).json();assert.equal(afterEnd.data.name,'Fiktives API-Konto');assert.equal(afterEnd.data.service_end,'2029-12-31');
    await page.getByRole('checkbox',{name:'Nur bestehende Kunden aktualisieren',exact:true}).uncheck();await page.locator('input[type=file]').setInputFiles({name:'ohne-ende.csv',mimeType:'text/csv',buffer:Buffer.from('Name;MAC-Adresse\nBrowser ohne Ende;Browser.NoEnd')});await page.getByRole('button',{name:'Vorschau erstellen'}).click();await page.getByRole('checkbox',{name:'Zeile 2 freigeben',exact:true}).check();await page.getByRole('button',{name:'Auswahl importieren'}).click();await page.getByRole('button',{name:'Jetzt importieren'}).click();await page.getByText('Import abgeschlossen',{exact:true}).waitFor();const undated=await(await call('customers?q=Browser%20ohne%20Ende','fixture-admin')).json();assert.equal(undated.data[0].service_end,null);
    await page.locator('.nav-link').filter({hasText:'Monatsreport'}).click();await page.getByRole('heading',{name:'Monatsreport'}).waitFor();await page.screenshot({path:'test-results/reports-desktop.png',fullPage:true,animations:'disabled'});
    await page.locator('.nav-link').filter({hasText:'Einstellungen'}).click();await page.getByRole('button',{name:'Datenbank-Backup',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Backup erstellen und herunterladen',exact:true}).isDisabled(),true);
    await page.setViewportSize({width:390,height:844});
    const navigation=page.getByRole('navigation',{name:'Hauptnavigation'});
    await navigation.getByRole('button',{name:'Übersicht'}).click();
    await page.getByRole('heading',{name:/Übersicht/}).waitFor();
    const card=page.locator('[data-customer="1"]');
    await card.waitFor();
    const customer=(await(await call('customers/1','fixture-admin')).json()).data;
    assert.equal(await page.getByRole('button',{name:'Alle',exact:true}).getAttribute('aria-pressed'),'true');
    for(const value of [customer.name,customer.customer_number,customer.mac_address,customer.phone||'Nicht angegeben','31.12.2029',customer.payment_status]){
      assert.ok(await card.getByText(value,{exact:true}).isVisible(),value+' fehlt in der Übersicht');
    }
    await card.getByRole('button',{name:/ öffnen$/}).click();
    await page.getByRole('dialog',{name:customer.name}).getByRole('button',{name:'Verlängern'}).waitFor();
    await page.getByRole('button',{name:'Schließen',exact:true}).click();
    await page.getByRole('button',{name:'Bezahlt',exact:true}).click();
    await page.locator('[data-customer]').filter({hasText:'Bezahlt'}).first().waitFor();
    await page.waitForFunction(()=>![...document.querySelectorAll('[data-customer]')].some(c=>c.textContent?.includes('Unbezahlt')));
    await page.getByRole('button',{name:'Alle',exact:true}).click();
    await card.waitFor();
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:'test-results/dashboard-mobile.png',fullPage:true,animations:'disabled'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,JSON.stringify(await page.evaluate(()=>Array.from(document.querySelectorAll('body *')).map(e=>({tag:e.tagName,cls:e.className,right:Math.round(e.getBoundingClientRect().right)})).filter(e=>e.right>window.innerWidth+2).slice(0,20))));
    await navigation.getByRole('button',{name:'Kunden'}).click();
    await card.waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await page.screenshot({path:'test-results/customers-mobile.png',fullPage:true,animations:'disabled'});
    assert.deepEqual(pageErrors,[]);
  });
  await t.test('PWA auf dem Tablet, Passkey-Registrierung und Offline-Hinweis ohne Kundendaten',async()=>{
    await page.setViewportSize({width:1024,height:820});
    await page.locator('[data-customer="1"]').getByRole('button',{name:/ öffnen$/}).click();
    await page.getByRole('complementary',{name:'Kundendetails'}).getByRole('button',{name:'Bearbeiten'}).waitFor();
    await page.getByRole('button',{name:'Mehr',exact:true}).click();
    const menu=page.getByRole('dialog');
    await menu.getByRole('button',{name:'App installieren'}).waitFor();
    const href=await menu.getByRole('link',{name:'Passkey einrichten'}).getAttribute('href');
    const location=(await fetch(origin+href,{redirect:'manual'})).headers.get('location')!;
    const params=new URL(location).searchParams;
    assert.equal(params.get('kc_action'),'webauthn-register-passwordless');
    assert.equal(params.get('acr_values'),'2');
    assert.equal(params.get('prompt'),'login');
    assert.equal(params.get('code_challenge_method'),'S256');
    await menu.getByRole('button',{name:'Schließen'}).click();
    const manifest=await (await fetch(origin+'/manifest.webmanifest')).json();
    assert.equal(manifest.display,'standalone');
    for(const icon of manifest.icons)assert.equal((await fetch(origin+icon.src)).status,200);
    await page.evaluate(async()=>{await navigator.serviceWorker.ready});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
    const offline=await context.newPage();
    try{
      await context.setOffline(true);
      await offline.goto(origin+'/kunden');
      await offline.getByText('Du bist offline.').waitFor({timeout:4000});
      assert.doesNotMatch(await offline.locator('body').innerText(),/Fiktives API-Konto/);
    }finally{
      await context.setOffline(false);
      await offline.close();
    }
  });
  await t.test('Reports: Bezahl-Button bucht den angezeigten historischen oder aktuellen Zeitraum und offene Posten ohne Datum',async()=>{
    const created=await call('customers','fixture-admin','POST',{name:'Report Zahlungsaktion',mac_mode:'identifier',mac_address:'Report.Payment.Test',provider:'Art',assignee:'Marko',package_months:12,service_start:'2025-01-31',payment_status:'Unbezahlt'});assert.equal(created.status,201);const c=await created.json();
    const renewed=await call('customers/'+c.id+'/renew','fixture-admin','POST',{version:c.version,package_months:6,service_start:'2026-01-31',payment:'unpaid'});assert.equal(renewed.status,200);const current=await renewed.json();
    await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/reports');await page.getByRole('heading',{name:'Monatsreport'}).waitFor();
    await page.getByRole('button',{name:/^Alle offenen Posten/}).click();
    const historicalRow=page.locator('tr[data-period-id="'+c.period_id+'"]');await historicalRow.getByText('12 Monate',{exact:true}).waitFor();
    await historicalRow.getByText('31.01.2026',{exact:true}).waitFor();
    await historicalRow.getByRole('button',{name:'Als bezahlt markieren',exact:true}).click();await historicalRow.waitFor({state:'hidden'});
    const after=await(await call('customers/'+c.id,'fixture-admin')).json();assert.equal(after.periods.find((p:any)=>p.id===c.period_id).payment_status,'Bezahlt');assert.equal(after.data.payment_status,'Unbezahlt');
    const currentRow=page.locator('tr[data-period-id="'+current.period_id+'"]');await currentRow.getByText('6 Monate',{exact:true}).waitFor();
    await currentRow.getByText('31.07.2026',{exact:true}).waitFor();
    await currentRow.getByRole('button',{name:'Als bezahlt markieren',exact:true}).click();await currentRow.waitFor({state:'hidden'});assert.equal((await(await call('customers/'+c.id,'fixture-admin')).json()).data.payment_status,'Bezahlt');
    const undated=(await(await call('customers?q=Browser%20ohne%20Ende','fixture-admin')).json()).data[0];assert.equal(undated.due_date,null);assert.equal((await call('customers/'+undated.id+'/payment','fixture-admin','PATCH',{version:undated.version,period_id:undated.period_id,payment_status:'Unbezahlt'})).status,200);
    await page.reload();const row=page.locator('tr[data-period-id="'+undated.period_id+'"]');await row.getByRole('button',{name:'Als bezahlt markieren',exact:true}).click();await row.waitFor({state:'hidden'});assert.equal((await(await call('customers/'+undated.id,'fixture-admin')).json()).data.payment_status,'Bezahlt');
    await page.getByRole('button',{name:/^Kassiert/}).click();
    for(const id of [c.period_id,current.period_id,undated.period_id]){
      await page.locator('tr[data-period-id="'+id+'"]').waitFor();
    }
    assert.deepEqual(pageErrors,[]);
  });
  await t.test('Monatsreport trennt Fälligkeiten und Eingänge, filtert auf Mobilgeräten und navigiert im Jahr',async()=>{
    const fixture = reportFixture();
    await page.route('**/api/v1/reports*', route => route.fulfill({json:fixture}));
    try {
      await page.goto(origin+'/reports');
      const button = (name: RegExp) => page.getByRole('button',{name});
      const rows = page.locator('tr[data-period-id]');
      await button(/^27 von 36 Fälligkeiten bezahlt/).waitFor();
      await button(/^Dezember 2026 · 32 kassiert/).waitFor();
      assert.equal(await rows.count(),7);
      await page.screenshot({path:'test-results/monatsreport.png', animations:'disabled'});
      await button(/^Überfällig/).click();
      assert.equal(await rows.count(),4);
      await button(/^Ab heute/).click();
      assert.equal(await rows.count(),3);
      await button(/^Kassiert/).click();
      assert.equal(await rows.count(),25);
      await button(/^Mehr anzeigen/).click();
      assert.equal(await rows.count(),32);
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:'test-results/monatsreport-kassiert.png', animations:'disabled'});
      await button(/^Nachgeholt/).click();
      assert.equal(await rows.count(),6);
      await button(/^Unbekannt/).click();
      assert.equal(await rows.count(),2);
      await button(/^November 2026 · 23 kassiert/).click();
      assert.equal(await rows.count(),23);
      await button(/^Folgemonat$/).click();
      await button(/^Dezember 2026$/).click();
      await page.screenshot({path:'test-results/monatsreport-jahr.png', animations:'disabled'});
      await button(/^Dezember · Serviceende/).click();
      assert.equal(await rows.count(),5);
      await page.getByRole('region',{name:'Servicezeiträume'}).getByRole('button',{name:'Offen 7'}).click();
      assert.equal(await rows.count(),7);
      await page.setViewportSize({width:390,height:844});
      await page.mouse.move(0,0);
      await page.screenshot({path:'test-results/monatsreport-mobil.png', animations:'disabled'});
      const mobileList = page.getByRole('combobox',{name:'Posten auswählen'});
      await mobileList.selectOption('all-open');
      await button(/^Ohne Datum/).click();
      assert.equal(await rows.count(),1);
      await mobileList.selectOption('open');
      assert.equal(await rows.count(),7);
      for(const width of [320,390,680,681,768,1024,1180,1280,1440]){
        await page.setViewportSize({width,height:900});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Reportbreite '+width);
      }
      await button(/^Report filtern/).click();
      await page.getByRole('combobox',{name:'Anbieter'}).selectOption('Art');
      assert.equal(await rows.count(),4);
      await page.getByRole('searchbox').fill('Berger');
      assert.equal(await rows.count(),1);
      await button(/^Alle offenen Posten/).click();
      await button(/^Ohne Datum/).click();
      assert.equal(await rows.count(),1);
      assert.deepEqual(pageErrors,[]);
    } finally {await page.unroute('**/api/v1/reports*');}
  });
  await t.test('Einstellungen: separater Kassierer-Bot ohne Tokenrückgabe und durchsuchbare Komponenten-Versionen',async()=>{
    const db=new DatabaseSync(database);
    try {
      // The reports page may still be writing session activity to the shared test fixture.
      db.exec('PRAGMA busy_timeout=5000');
      db.prepare("INSERT INTO principals(subject,username,name,role) VALUES('ui-cashier','ui.cashier','UI Kassierer','cashier')").run();
    } finally { db.close(); }
    await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/einstellungen');
    await page.getByText('Tagesberichte, Monatsreport und Kassiererzahlungen',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Kassierer-Telegram',exact:true}).click();await page.getByRole('heading',{name:'Telegram für Kassierer'}).waitFor();
    const secret='876543:ui_fixture_token_never_sent_12345';
    await page.getByLabel('Separater Telegram-Bot-Token',{exact:true}).fill(secret);await page.getByLabel('Tägliche Kassierer-Meldung',{exact:true}).fill('09:45');await page.getByLabel('Telegram-Chat-ID für UI Kassierer',{exact:true}).fill('314159');
    await page.getByRole('button',{name:'Kassierer-Bot speichern',exact:true}).click();await page.getByText('Kassierer-Bot gespeichert.',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Separater Telegram-Bot-Token',{exact:true}).inputValue(),'');
    const stored=await(await call('settings/cashier-telegram','fixture-admin')).json();assert.equal(stored.enabled,false);assert.equal(stored.token_configured,true);assert.equal(stored.daily_time,'09:45');assert.equal(JSON.stringify(stored).includes(secret),false);
    await page.route('**/api/v1/messages/cashier-telegram-chats',route=>route.fulfill({json:{chats:[{chat_id:'314159',name:'Privater UI Chat',username:'uichat'}]}}));
    await page.getByRole('button',{name:'Gestartete Chats laden',exact:true}).click();await page.getByLabel('Gestarteten Chat für UI Kassierer auswählen',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Versionen',exact:true}).click();await page.getByRole('heading',{name:'Komponenten und Versionen'}).waitFor();
    await page.getByRole('searchbox',{name:'Komponenten durchsuchen'}).fill('guava');await page.getByRole('cell',{name:'com.google.guava:guava',exact:true}).waitFor();assert.equal(await page.getByRole('cell',{name:'33.7.2-jre',exact:true}).count(),1);
    await page.getByRole('searchbox',{name:'Komponenten durchsuchen'}).fill('Node.js');await page.getByRole('cell',{name:'Node.js',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.screenshot({path:'test-results/component-versions.png',fullPage:true});
    await page.getByRole('button',{name:'Kassierer-Telegram',exact:true}).click();await page.getByLabel('Telegram-Chat-ID für UI Kassierer',{exact:true}).waitFor();assert.equal(await page.getByLabel('Telegram-Chat-ID für UI Kassierer',{exact:true}).inputValue(),'314159');
    await page.screenshot({path:'test-results/cashier-telegram-settings.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});await page.getByRole('heading',{name:'Telegram für Kassierer'}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    assert.deepEqual(pageErrors,[]);
  });
  await t.test('Telegram-Steuerung koppelt nur mit Admin-Sitzung, privatem Chat und ausdrücklicher Freigabe',async()=>{
    const endpoint='settings/telegram-control';
    assert.equal((await call(endpoint,'fixture-admin')).status,403);
    const root=origin+'/api/v1/'+endpoint;
    assert.equal((await context.request.post(root,{headers:{Origin:origin},data:{action:'pair',version:0}})).status(),403);
    const status=async()=>await (await context.request.get(root)).json();
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    page.setDefaultTimeout(7500);
    try {
      await page.setViewportSize({width:1440,height:960});
      await button('Telegram-Steuerung').click();
      await button('Anfrage an Telegram senden').waitFor();
      assert.equal((await status()).state,'off');
      assert.equal(existsSync(botEnv.TELEGRAM_TEST_FILE),false);
      await page.screenshot({path:'test-results/telegram-start.png',animations:'disabled'});
      await button('Anfrage an Telegram senden').click();
      await page.getByRole('heading',{name:'In Telegram bestätigen'}).waitFor();
      const pending=await status();
      assert.equal(pending.state,'pending');
      assert.doesNotMatch(JSON.stringify(pending),/123:fixture|987654|callback_data/);
      execFileSync(process.execPath,['--import','tsx','--import','./tests/fixtures/telegram.mjs','--input-type=module','--eval',
        "import {pollTelegram} from './lib/telegram-poller.ts';if(await pollTelegram()!==100)process.exitCode=1;"],
        {env:{...process.env,...botEnv,APP_URL:origin,DATABASE_PATH:database,DATABASE_URL:''},windowsHide:true,timeout:6000});
      await button('Für 15 Minuten freigeben').click();
      await button('Jetzt sperren').waitFor();
      assert.ok((await status()).writeUntil>Date.now());
      await page.screenshot({path:'test-results/telegram-steuerung.png',fullPage:true,animations:'disabled'});
      await page.setViewportSize({width:390,height:844});
      await page.screenshot({path:'test-results/telegram-steuerung-mobil.png',fullPage:true,animations:'disabled'});
      for(const width of [390,320]){
        await page.setViewportSize({width,height:844});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      }
      await button('Jetzt sperren').click();
      await button('Für 15 Minuten freigeben').waitFor();
      await page.getByRole('switch',{name:'Kunden anlegen'}).uncheck();
      await button('Berechtigungen speichern').click();
      await page.getByText('Berechtigungen gespeichert.').waitFor();
      assert.equal((await status()).permissions.create,false);
      await button('Verbindung testen').click();
      await page.getByText('Testnachricht an den Hauptbot gesendet.').waitFor();
      await button('Verbindung trennen').click();
      await button('Anfrage an Telegram senden').waitFor();
      assert.equal((await status()).state,'off');
      assert.deepEqual(pageErrors,[]);
    }catch(error){
      await page.screenshot({path:'test-results/telegram-failure.png',fullPage:true});
      throw error;
    }finally{page.setDefaultTimeout(30000);}
  });
  await t.test('GUI-Update erfordert Administratorsitzung, CSRF, Sicherung und bestätigte lokale Datei',async()=>{
    await page.setViewportSize({width:1440,height:960});
    await page.goto(origin+'/einstellungen?tab=updates');
    await page.evaluate(()=>Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:undefined}));
    const button = (name:string) => page.getByRole('button',{name,exact:true});
    await button('Auf Updates prüfen').waitFor();
    const cookie='kr_session='+((await context.cookies()).find(c=>c.name==='kr_session')!.value);
    const me=await (await fetch(origin+'/api/v1/me',{headers:{cookie}})).json();
    const post = (action:string,body:unknown,csrf=me.user.csrf) => fetch(origin+'/api/v1/updates/'+action,{
      method:'POST',headers:{cookie,Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body),
    });
    assert.equal((await post('check',{},'wrong')).status,403);
    assert.equal((await post('check',{remote:'custom',branch:'other'})).status,400);
    assert.equal((await post('install',{id:updater.id(),confirm:true})).status,400);
    await button('Auf Updates prüfen').click();
    await button('Backup erstellen und herunterladen').waitFor();
    await page.screenshot({path:'test-results/update-available.png',animations:'disabled'});
    assert.equal((await post('install',{id:updater.id(),confirm:true,receipt:'0'.repeat(64)})).status,409);
    await button('Backup erstellen und herunterladen').click();
    const waiting = page.waitForEvent('download');
    await button('Backup starten').click();
    const file = await waiting;
    assert.equal(file.suggestedFilename(),updater.files.filename);
    assert.equal(await button('Update installieren').count(),0);
    const input = page.locator('input[type=file]');
    await input.setInputFiles({name:'incomplete.tar.age',mimeType:'application/octet-stream',buffer:updater.bytes.subarray(0,128)});
    await page.getByText(/Dateigröße stimmt nicht/).waitFor();
    assert.equal(await button('Update installieren').count(),0);
    await input.setInputFiles(await file.path());
    await button('Update installieren').waitFor();
    await page.screenshot({path:'test-results/update-saved.png',animations:'disabled'});
    await button('Update installieren').click();
    await button('Jetzt installieren').click();
    await page.getByRole('heading',{name:'Update erfolgreich installiert'}).waitFor();
    assert.deepEqual(updater.calls.filter(s=>s!=='status'),['check','install','backup','download','install']);
    // Stream to a browser file handle, then read the saved file back for the receipt.
    await page.evaluate(`Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:async()=>{
      const chunks=[];
      return {createWritable:()=>new WritableStream({write(chunk){chunks.push(chunk);}}),
        getFile:()=>new File(chunks,'backup.tar.age')};
    }})`);
    await button('Auf Updates prüfen').click();
    await button('Backup erstellen und herunterladen').click();
    await button('Backup starten').click();
    await button('Update installieren').waitFor();
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('navigation',{name:'Hauptnavigation'}).getByRole('button',{name:'Mehr'}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.screenshot({path:'test-results/update-mobile.png',animations:'disabled'});
    await button('Update installieren').click();
    await button('Jetzt installieren').click();
    await page.getByText('Update erfolgreich installiert',{exact:true}).waitFor();
    assert.deepEqual(pageErrors,[]);
  });
  await t.test('Ein Klick lädt trotz Suche und Auswahl alle Seiten als Android-Kontakte herunter',async()=>{
    const entries: {customer_number:string; mac_mode:string; mac_address:string; phone:string}[] = [];
    for (let i=0; i<18; i++) {
      const data = {
        name: i===0 ? 'Nora Muster' : 'Musterkonto '+i,
        phone: '+120255501'+(10+i%17), mac_address: i===16 ? 'privat@example.invalid' : '02:72:30:45:62:'+(10+i),
        mac_mode: i===16 ? 'identifier' : 'mac', provider:'Art', assignee:'Marko', package_months:12,
        service_start:today(), payment_status:'Bezahlt', comment:'Interner Vermerk',
      };
      const response = await call('customers','fixture-admin','POST',data);
      assert.equal(response.status,201);
      entries.push(await response.json());
    }
    await page.setViewportSize({width:1440,height:940});
    await page.goto(origin+'/kunden?q=Nora');
    await page.getByRole('checkbox',{name:'Nora Muster auswählen'}).check();
    const button = page.getByRole('button',{name:'Alle Kontakte exportieren',exact:true});
    const [download, response] = await Promise.all([
      page.waitForEvent('download'),page.waitForResponse('**/api/v1/customers/contacts.vcf'),button.click(),
    ]);
    assert.equal(download.suggestedFilename(),`kundenraum-kontakte-${today()}.vcf`);
    assert.equal(response.headers()['content-type'],'text/x-vcard; charset=utf-8');
    assert.match(response.headers()['cache-control'],/no-store/);
    assert.equal(response.headers()['x-contact-count'],'17');
    assert.equal(response.headers()['x-contact-skipped'],'12');
    assert.equal(response.headers()['x-contact-without-mac'],'0');
    assert.equal(response.headers()['x-contact-shared'],'1');
    const vcf = readFileSync(await download.path(),'utf8');
    assert.equal(vcf.match(/BEGIN:VCARD\r\nVERSION:3.0\r\n/g)?.length,17);
    assert.equal(vcf.match(/TEL;TYPE=CELL:\+12025550110\r\n/g)?.length,1);
    for (const c of entries) {
      const label = c.customer_number+' - '+c.mac_address;
      const card = vcf.split('END:VCARD').find(part => part.includes('TEL;TYPE=CELL:'+c.phone+'\r\n'));
      assert.ok(card?.split('\r\n').find(line=>line.startsWith('FN:'))?.includes(label));
    }
    assert.match(vcf,/privat@example\.invalid/);
    assert.doesNotMatch(vcf,/Nora|Musterkonto|Vermerk/);
    await download.saveAs('test-results/kontakte-test.vcf');
    await page.getByText('17 Kontakte · Download gestartet',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Suche leeren'}).click();
    await page.getByRole('button',{name:/^Musterkonto 17 .* öffnen$/}).waitFor();
    await page.screenshot({path:'test-results/kontakte-export.png',animations:'disabled'});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.getByRole('button',{name:'Exporthinweis schließen'}).click();
    const mobile = page.waitForEvent('download');
    await button.click();
    assert.equal(readFileSync(await (await mobile).path(),'utf8'),vcf);
    await page.getByText('17 Kontakte · Download gestartet',{exact:true}).waitFor();
    await page.screenshot({path:'test-results/kontakte-mobil.png',animations:'disabled'});
    await page.setViewportSize({width:320,height:740});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    const db = new DatabaseSync(database);
    try {
      const log = db.prepare("SELECT changes FROM audit_log WHERE action='contacts.export'").all();
      assert.equal(log.length,2);
      assert.deepEqual(JSON.parse(String(log[0].changes)),{contacts:17,skipped:12,withoutMac:0,shared:1});
    } finally {db.close();}
    assert.deepEqual(pageErrors,[]);
  });
  await t.test('Google Kontakte schreibt nur nach Freigabe einer aktuellen Vorschau und schützt private Kontakte',async()=>{
    assert.equal((await call('google-contacts','fixture-admin')).status,403);
    const root=origin+'/api/v1/google-contacts';
    const log=()=>existsSync(googleLog) ? readFileSync(googleLog,'utf8') : '';
    const writes=()=>log().match(/POST \/v1\/people:\w+/g)||[];
    const me=await (await context.request.get(origin+'/api/v1/me')).json();
    const post=(path:string,data:unknown)=>context.request.post(root+'/'+path,{headers:{Origin:origin,'X-CSRF-Token':me.user.csrf},data});
    assert.equal((await context.request.post(root+'/preview',{headers:{Origin:origin},data:{}})).status(),403);
    assert.equal((await post('sync',{confirm:true})).status(),409);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    page.setDefaultTimeout(7500);
    await page.setViewportSize({width:1440,height:940});
    await page.goto(origin+'/kunden?q=Nora');
    await button('Google Kontakte').click();
    await page.getByText('Einmalig einrichten').waitFor();
    assert.equal(log(),'');
    await page.screenshot({path:'test-results/google-einrichtung.png',animations:'disabled'});
    const uri=origin+'/auth-google-kontakte';
    const web={client_id:'test-client.apps.googleusercontent.com',client_secret:'test-client-secret',redirect_uris:[uri]};
    const attempt=await post('connect',{client:{client_id:web.client_id,client_secret:web.client_secret}});
    assert.equal(attempt.status(),200);
    const pending=(await context.cookies(root+'/finish')).find(c=>c.name==='kr_google_oauth')!;
    assert.equal(pending.httpOnly,true);
    assert.equal(pending.sameSite,'Strict');
    assert.doesNotMatch(pending.value,/test-client-secret/);
    assert.equal((await post('finish',{code:'unused',state:'different-session'})).status(),403);
    assert.equal(log(),'');
    const file=page.getByLabel('Google-Clientdatei',{exact:true});
    const upload=(value:unknown)=>file.setInputFiles({name:'google.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
    await upload({web:{...web,redirect_uris:['https://example.invalid']}});
    await page.getByText(/Die Weiterleitungs-URI fehlt/).waitFor();
    assert.equal(await button('Google-Konto verbinden').isDisabled(),true);
    await upload({web});
    await page.route('https://accounts.google.com/**',async route=>{
      const url=new URL(route.request().url()),p=url.searchParams;
      assert.equal(p.get('redirect_uri'),uri);
      assert.equal(p.get('code_challenge_method'),'S256');
      assert.equal(p.get('access_type'),'offline');
      assert.equal(p.get('scope'),'openid email https://www.googleapis.com/auth/contacts');
      assert.equal(p.has('client_secret'),false);
      const target=new URL(uri);
      target.searchParams.set('state',p.get('state')!);
      target.searchParams.set('code',Buffer.from(JSON.stringify({nonce:p.get('nonce'),challenge:p.get('code_challenge')})).toString('base64url'));
      await route.fulfill({status:302,headers:{location:target.href}});
    });
    try {
      await button('Google-Konto verbinden').click();
      await button('Vorschau erstellen').waitFor();
      assert.equal(log(),'POST /token\n');
      assert.ok(!page.url().includes('code='));
      assert.ok(!(await context.cookies()).some(c=>c.name==='kr_google_oauth'));
      assert.equal((await post('finish',{code:'old',state:'old'})).status(),409);
      const db=new DatabaseSync(database);
      try {
        const saved=db.prepare('SELECT * FROM google_contacts').get()!;
        assert.ok(saved.data);
        assert.equal(saved.pending,'');
        assert.doesNotMatch(JSON.stringify(saved),/test-client-secret|fixture-only-refresh-token|galaxy@/);
      } finally {db.close();}
      const preview=async(name:string)=>{
        const [response]=await Promise.all([page.waitForResponse(root+'/preview'),button(name).click()]);
        assert.equal(response.status(),200,await response.text());
        return response.json();
      };
      const first=await preview('Vorschau erstellen');
      assert.deepEqual(first.counts,{contacts:17,skipped:12,withoutMac:0,shared:1,create:16,update:0,unchanged:0,protected:1,retained:0});
      assert.equal(writes().length,0);
      assert.equal((await post('sync',{id:first.id,confirm:false})).status(),400);
      assert.equal(first.changes.length,16);
      assert.doesNotMatch(JSON.stringify(first),/Privat|12025550111|Nora|resourceName|etag|Musterkonto/);
      const review=page.getByText('Alle 16 Änderungen ansehen');
      await review.click();
      await button('Weitere anzeigen').click();
      assert.equal(await page.locator('.modal details[open] li').count(),16);
      await review.click();
      await button('Jetzt synchronisieren').waitFor();
      await page.screenshot({path:'test-results/google-kontakte.png',animations:'disabled'});
      for(const width of [390,320]) {
        await page.setViewportSize({width,height:844});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && Array.from(document.querySelectorAll('.modal')).every(m=>m.scrollWidth<=m.clientWidth)),true);
        if (width===390) await page.screenshot({path:'test-results/google-kontakte-mobil.png',animations:'disabled'});
      }
      const edit=async (mac:string)=>{
        const customer=(await (await call('customers?q=Nora','fixture-admin')).json()).data[0];
        const changed=await call('customers/'+customer.id,'fixture-admin','PATCH',{version:customer.version,data:{mac_address:mac}});
        assert.equal(changed.status,200,await changed.text());
      };
      await edit('02:11:22:33:44:55');
      await button('Jetzt synchronisieren').click();
      await page.getByText(/Vorschau ist nicht mehr aktuell/).waitFor();
      assert.equal(writes().length,0);
      const current=await preview('Vorschau erstellen');
      await button('Jetzt synchronisieren').click();
      await page.getByText('16 neu · 0 aktualisiert').waitFor();
      assert.equal((await post('sync',{id:current.id,confirm:true})).status(),409);
      const next=await preview('Erneut prüfen');
      assert.equal(next.counts.unchanged,16);
      await page.getByText('Keine übertragbaren Änderungen.').waitFor();
      assert.equal(await button('Jetzt synchronisieren').count(),0);
      await edit('02:11:22:33:44:56');
      assert.deepEqual(writes(),['POST /v1/people:batchCreateContacts']);
      assert.equal((await preview('Erneut prüfen')).counts.update,1);
      await button('Jetzt synchronisieren').click();
      await page.getByText('0 neu · 1 aktualisiert').waitFor();
      assert.deepEqual(writes(),['POST /v1/people:batchCreateContacts','POST /v1/people:batchUpdateContacts']);
      const before=log();
      await button('Google-Konto trennen').click();
      await button('Konto trennen').click();
      await page.getByText('Einmalig einrichten').waitFor();
      assert.equal((await post('preview',{})).status(),409);
      assert.equal(log(),before);
      await upload({web});
      await button('Google-Konto verbinden').click();
      await button('Vorschau erstellen').waitFor();
      const reconnected=await preview('Vorschau erstellen');
      assert.equal(reconnected.counts.unchanged,16);
      assert.equal(reconnected.counts.create,0);
      assert.equal(writes().length,2);
      assert.deepEqual(pageErrors,[]);
    } catch (error) {
      await page.screenshot({path:'test-results/google-fehler.png',animations:'disabled'});
      throw error;
    } finally {page.setDefaultTimeout(30000);}
  });
  await t.test('Kassierer auf Desktop und PWA zeigt nur die eigenen offenen Kunden und bestätigt Zahlungen erst nach dem Speichern',async()=>{
    const cash=await browser.newContext({viewport:{width:412,height:915},hasTouch:true});
    try{
      const p=await cash.newPage();
      p.setDefaultTimeout(6000);
      browserSubject='fixture-cashier';
      await p.goto(origin+'/');
      await p.getByRole('heading',{name:'Meine Liste'}).waitFor();
      assert.equal(await p.locator('[data-customer]').count(),0);
      assert.equal(await p.getByRole('button',{name:'Reports'}).count(),0);
      const created=await call('customers','fixture-admin','POST',{
        name:'Kassenkunde',mac_address:'02:16:35:12:34:93',phone:'+436641234593',provider:'Art',
        assignee:'Marko',package_months:12,service_start:'2026-03-10',payment_status:'Unbezahlt',cashier_subject:browserSubject,
      });
      assert.equal(created.status,201);
      const customer=await created.json();
      await p.reload();
      const desktop=await browser.newPage({viewport:{width:1440,height:940}});
      try{
        await desktop.goto(origin+'/');
        const desktopRow=desktop.locator('tr[data-customer-id="'+customer.id+'"]');
        await desktopRow.waitFor();
        await desktop.locator('table[data-paired=false]').waitFor();
        assert.equal(await desktop.getByRole('button',{name:'Monatsreport'}).count(),0);
        assert.equal(await desktop.getByRole('button',{name:'Kunde anlegen'}).count(),0);
        const desktopCustomer=(await(await call('customers/'+customer.id,'fixture-admin')).json()).data;
        assert.ok(desktopCustomer.cashier_name);
        for(const width of [1440,1280,1181,1920]){
          await desktop.setViewportSize({width,height:940});
          for(const open of [false,true]){
            if(open)await desktopRow.click();
            const sheet=desktop.getByRole('complementary',{name:'Kundenblatt'});
            if(open)await sheet.waitFor();
            for(const value of [customer.name,customer.customer_number,customer.mac_address,customer.phone,
              '10.03.2027','Unbezahlt','Art','12 Monate',desktopCustomer.cashier_name]){
              assert.ok(await desktopRow.getByText(value,{exact:true}).isVisible(),width+' · '+value);
            }
            assert.ok(await desktop.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth&&
              [...document.querySelectorAll('th,td')].every(cell=>cell.scrollWidth<=cell.clientWidth+1)));
            if(open){
              await sheet.getByRole('textbox',{name:/Kommentar/}).fill('Test');
              assert.ok(await sheet.getByRole('button',{name:'Als bezahlt markieren'}).isDisabled());
              await sheet.getByRole('textbox',{name:/Kommentar/}).fill('');
              await sheet.getByRole('button',{name:'Kundenblatt schließen'}).click();
            }
          }
        }
      }finally{await desktop.close()}
      const card=p.locator('[data-customer]');
      await card.waitFor();
      assert.equal(await card.count(),1);
      for(const value of [customer.name,customer.customer_number,customer.mac_address,customer.phone,'10.03.2027','Unbezahlt']){
        assert.ok(await card.getByText(value,{exact:true}).isVisible());
      }
      await card.getByRole('button',{name:/ öffnen$/}).click();
      const pay=p.getByRole('button',{name:'Als bezahlt markieren'});
      await p.getByRole('textbox',{name:'Kommentar'}).fill('Beim Kunden kassiert');
      assert.ok(await pay.isDisabled());
      await p.getByRole('button',{name:'Kommentar speichern'}).click();
      await p.getByText('Kommentar gespeichert.').waitFor();
      await pay.click();
      await p.getByRole('button',{name:'Abbrechen'}).click();
      assert.equal((await(await call('customers/'+customer.id,'fixture-admin')).json()).data.payment_status,'Unbezahlt');
      await pay.click();
      await p.getByRole('button',{name:'Zahlung bestätigen'}).click();
      await p.getByText('Keine offenen Kunden.').waitFor();
      const saved=(await(await call('customers/'+customer.id,'fixture-admin')).json()).data;
      assert.equal(saved.comment,'Beim Kunden kassiert');
      assert.equal(saved.payment_status,'Bezahlt');
    }finally{
      browserSubject='fixture-admin';
      await cash.close();
    }
  });
  await t.test('Desktop zeigt sämtliche Kontodaten bei allen Zahlungsstatus auch neben dem Kundenblatt',async()=>{
    const created=await call('customers','fixture-admin','POST',{
      name:'Ansicht Desktop',mac_address:'02:16:35:10:33:44',phone:'+436641234588',provider:'2GO',assignee:'Marko',
      package_months:6,service_start:'2026-09-11',payment_status:'Unbekannt',cashier_subject:'fixture-cashier',
    });
    assert.equal(created.status,201);
    const c=await created.json();
    assert.ok(c.cashier_name);
    const desk=await context.newPage();
    try{
      desk.setDefaultTimeout(6000);
      await desk.setViewportSize({width:1440,height:960});
      await desk.goto(origin+'/');
      const quick=desk.getByRole('group',{name:'Kunden filtern'});
      const row=desk.locator('tr[data-customer-id="'+c.id+'"]');
      const sheet=desk.getByRole('complementary',{name:'Kundenblatt'});
      const checkValues=async()=>{
        await row.waitFor();
        for(const value of [c.name,c.customer_number,c.mac_address,c.phone,c.provider,'6 Monate','11.03.2027','Unbekannt',c.cashier_name]){
          assert.ok(await row.getByText(value,{exact:true}).isVisible(),value+' fehlt in der Zeile');
        }
        assert.ok(await row.getByRole('button',{name:'Telefonnummer kopieren'}).isVisible());
        assert.ok(await desk.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      };
      await checkValues();
      await quick.getByRole('button',{name:/^Unbezahlt/}).click();
      await row.waitFor({state:'hidden'});
      await quick.getByRole('button',{name:/^Unbekannt/}).click();
      await checkValues();
      await desk.locator('.nav-link').filter({hasText:'Kunden'}).click();
      await desk.locator('table[data-paired=false]').waitFor();
      assert.equal(await quick.getByRole('button',{name:/^Alle /}).getAttribute('aria-pressed'),'true');
      for(const label of ['Kunde / Nr.','MAC-Adresse','Telefonnummer','Anbieter','Paket','Serviceende','Zahlung','Kassierer']){
        assert.ok(await desk.getByRole('columnheader',{name:label,exact:true}).isVisible(),label);
      }
      await checkValues();
      await row.click();
      await sheet.waitFor();
      await desk.setViewportSize({width:1181,height:800});
      await desk.locator('table[data-narrow=true]').waitFor();
      await checkValues();
      await desk.keyboard.press('Escape');
      await sheet.waitFor({state:'hidden'});
      await desk.getByRole('textbox',{name:'Kunden suchen'}).fill(c.mac_address.replaceAll(':',''));
      await checkValues();
      assert.equal(await desk.locator('tbody tr[data-customer-id]').count(),1);
    }finally{await desk.close()}
  });
  await t.test('Kundennummer, MAC, Kennung und Telefon kopieren ohne Öffnen oder Auswählen mit manuellem Fallback',async()=>{
    const p=await browser.newPage({viewport:{width:1540,height:910},hasTouch:true});
    try{
      p.setDefaultTimeout(6000);
      const phone='+12025550110';
      const copy={name:'Telefonnummer kopieren',exact:true};
      const customer=(await (await call('customers?q=Nora','fixture-admin')).json()).data[0];
      const fields=[['Kundennummer',customer.customer_number],['MAC-Adresse',customer.mac_address]] as const;
      await p.addInitScript(()=>{
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
          async writeText(value:string){document.documentElement.dataset.copied=value},
        }});
      });
      await p.goto(origin+'/kunden?q=Nora');
      const row=p.locator('tr[data-customer-id]').filter({hasText:'Nora Muster'});
      const sheet=p.getByRole('complementary',{name:'Kundenblatt'});
      assert.ok(await p.evaluate(()=>Object.hasOwn(navigator,'clipboard')));
      for(const [label,value] of fields){
        await row.getByText(value,{exact:true}).click();
        await row.getByText(label+' kopiert',{exact:true}).waitFor();
        assert.equal(await p.locator('html').getAttribute('data-copied'),value);
        assert.equal(await row.getByRole('checkbox').isChecked(),false);
        assert.equal(await sheet.count(),0);
        if(label==='Kundennummer')await p.screenshot({path:'test-results/kundennummer-kopieren.png',animations:'disabled'});
      }
      await row.getByText(phone,{exact:true}).click();
      await row.getByText('Telefonnummer kopiert',{exact:true}).waitFor();
      assert.equal(await row.getByText(/ kopiert$/).count(),1);
      assert.equal(await p.locator('html').getAttribute('data-copied'),phone);
      assert.equal(await sheet.count(),0);
      await p.screenshot({path:'test-results/telefon-desktop.png',animations:'disabled'});
      await row.getByRole('button',{name:/Nora Muster/}).click();
      assert.equal(await sheet.getByRole('link',{name:'Anrufen'}).getAttribute('href'),'tel:'+phone);
      await p.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{value:{
        async writeText(){throw new DOMException('Denied','NotAllowedError')},
      }})});
      for(const [label,value] of fields){
        await sheet.getByRole('button',{name:label+' kopieren',exact:true}).press('Enter');
        await sheet.getByText('Bitte manuell kopieren').waitFor();
        assert.equal(await p.evaluate(()=>window.getSelection()?.toString()),value);
      }
      await sheet.getByRole('button',copy).press('Enter');
      await sheet.getByText('Bitte manuell kopieren').waitFor();
      assert.equal(await p.evaluate(()=>window.getSelection()?.toString()),phone);
      await p.setViewportSize({width:390,height:844});
      await p.goto(origin+'/kunden?q=Nora');
      const card=p.locator('[data-customer]').filter({hasText:'Nora Muster'});
      for(const [label,value] of fields){
        await card.getByRole('button',{name:label+' kopieren',exact:true}).tap();
        await card.getByText(label+' kopiert',{exact:true}).waitFor();
        assert.equal(await p.locator('html').getAttribute('data-copied'),value);
        assert.equal(await p.getByRole('dialog').count(),0);
        if(label==='MAC-Adresse')await p.screenshot({path:'test-results/mac-kopieren-mobil.png',animations:'disabled'});
      }
      await card.getByRole('button',copy).tap();
      await card.getByText('Telefonnummer kopiert',{exact:true}).waitFor();
      assert.equal(await p.locator('html').getAttribute('data-copied'),phone);
      assert.equal(await p.getByRole('dialog').count(),0);
      await p.screenshot({path:'test-results/telefon-mobil.png',animations:'disabled'});
      await card.getByRole('button',{name:/Nora Muster/}).tap();
      const details=p.getByRole('dialog',{name:'Nora Muster'});
      assert.equal(await details.getByRole('link',{name:'Anrufen'}).getAttribute('href'),'tel:'+phone);
      for(const [label,value] of fields){
        await details.getByRole('button',{name:label+' kopieren',exact:true}).tap();
        assert.equal(await p.locator('html').getAttribute('data-copied'),value);
      }
      await details.getByRole('button',copy).tap();
      await details.getByText('Telefonnummer kopiert',{exact:true}).waitFor();
      await details.getByRole('button',{name:'Schließen',exact:true}).tap();
      await p.setViewportSize({width:1024,height:820});
      const side=p.getByRole('complementary',{name:'Kundendetails'});
      await side.waitFor();
      await card.getByText(phone,{exact:true}).tap();
      assert.equal(await side.getByRole('link',{name:'Anrufen'}).count(),0);
      await card.getByRole('button',{name:/Nora Muster/}).tap();
      await side.getByRole('button',copy).tap();
      await side.getByText('Telefonnummer kopiert',{exact:true}).waitFor();
      for(const [label,value] of fields){
        await side.getByRole('button',{name:label+' kopieren',exact:true}).tap();
        assert.equal(await p.locator('html').getAttribute('data-copied'),value);
      }
      await p.setViewportSize({width:320,height:760});
      await p.goto(origin+'/kunden?q=Musterkonto%2016');
      const identifier=p.getByRole('button',{name:'Kennung kopieren',exact:true});
      await identifier.tap();
      await p.getByText('Kennung kopiert',{exact:true}).waitFor();
      assert.equal(await p.locator('html').getAttribute('data-copied'),'privat@example.invalid');
      assert.equal(await p.getByRole('dialog').count(),0);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await p.getByRole('button',{name:'Filter, Export & Sammelaktionen'}).tap();
      await p.locator('.mobile-customer').getByRole('button',{name:'Kundennummer kopieren'}).tap();
      await p.locator('.mobile-customer').getByText('Kundennummer kopiert',{exact:true}).waitFor();
      assert.equal(await p.getByRole('dialog').count(),0);
      await p.locator('.mobile-customer').getByRole('button',{name:/^Musterkonto 16 .* öffnen$/}).tap();
      await p.getByRole('dialog').getByRole('button',{name:'Kennung kopieren'}).tap();
      assert.equal(await p.locator('html').getAttribute('data-copied'),'privat@example.invalid');
    }finally{await p.close()}
  });
  await t.test('Admin konfiguriert den monatlichen CSV-Report und lädt die Datei ohne Telegram-Versand herunter',async()=>{
    const endpoint='messages/telegram-monthly.csv';
    assert.equal((await call(endpoint)).status,401);
    for(const role of ['fixture-employee','fixture-cashier','fixture-no-mfa']){
      assert.equal((await call(endpoint,role)).status,403);
    }
    const before=(await(await call('deliveries','fixture-admin')).json()).data;
    const created=await call('customers','fixture-admin','POST',{
      name:'CSV Musterkunde',mac_address:'02:10:23:36:44:55',provider:'Art',assignee:'Marko',
      payment_status:'Unbezahlt',package_months:6,service_start:addMonths(today().slice(0,7)+'-01',-1),
    });
    assert.equal(created.status,201);
    const customer=await created.json();
    const browserPage=await context.newPage();
    try{
      browserPage.setDefaultTimeout(6500);
      await browserPage.setViewportSize({width:1440,height:940});
      await browserPage.goto(origin+'/einstellungen');
      const section=browserPage.getByRole('region',{name:'Monatlicher CSV-Report'});
      const day=section.getByRole('combobox',{name:'Versandtag des Monatsreports'});
      assert.equal(await day.inputValue(),'');
      assert.deepEqual(await day.locator('option').allTextContents(),['Aus','Am 1. des Monats','Am 15. des Monats','Am letzten Tag des Monats']);
      await day.selectOption('last');
      await browserPage.getByLabel('Telegram-Produktivversand').check({force:true});
      const save=browserPage.getByRole('button',{name:'Einstellungen speichern',exact:true});
      await save.click();
      await browserPage.getByText('Integrationseinstellungen gespeichert.',{exact:true}).waitFor();
      await browserPage.reload();
      assert.equal(await day.inputValue(),'last');
      await section.getByText(/Nächster Versand am/).waitFor();
      const saved=await(await call('settings','fixture-admin')).json();
      assert.equal(saved.settings.telegram_monthly_day,'last');
      assert.equal(saved.next_monthly_telegram_run.date,addDays(addMonths(today().slice(0,7)+'-01',1),-1));
      await section.screenshot({path:'test-results/telegram-monatsreport.png',animations:'disabled'});
      // Chromium exposes an attachment as a download, without a page response event.
      const response=await call(endpoint,'fixture-admin');
      assert.equal(response.status,200);
      const [download]=await Promise.all([
        browserPage.waitForEvent('download'),
        section.getByRole('link',{name:'Aktuelle CSV herunterladen'}).click(),
      ]);
      assert.equal(download.suggestedFilename(),'Kundenraum-Unbezahlt-'+today().slice(0,7)+'.csv');
      assert.match(response.headers.get('content-type')||'',/^text\/csv/);
      assert.match(response.headers.get('cache-control')||'',/no-store/);
      const downloaded=readFileSync(await download.path());
      assert.deepEqual(downloaded,Buffer.from(await response.arrayBuffer()));
      const csv=downloaded.toString('utf8');
      assert.ok(csv.includes(customer.customer_number));
      assert.ok(csv.includes('CSV Musterkunde'));
      assert.equal((await(await call('deliveries','fixture-admin')).json()).data.length,before.length);
      await browserPage.setViewportSize({width:390,height:844});
      await browserPage.getByRole('button',{name:'Mehr',exact:true}).waitFor();
      assert.ok(await section.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await day.selectOption('');
      await save.click();
      await browserPage.getByText('Integrationseinstellungen gespeichert.',{exact:true}).waitFor();
      const disabled=await(await call('settings','fixture-admin')).json();
      assert.equal(disabled.settings.telegram_monthly_day,null);
      assert.equal(disabled.next_monthly_telegram_run,null);
    }finally{await browserPage.close()}
  });
  await t.test('Runden vom Desktop auf das Handy, Kassieren, verpasste Besuche und unabhängiges Löschen',async()=>{
    assert.equal((await call('rounds')).status,401);
    const customers:{id:number;name:string}[]=[];
    for(const [i,name] of ['Nora Beispiel','Elias Beispiel','Lena Beispiel','Paul Beispiel'].entries()){
      const res=await call('customers','fixture-admin','POST',{
        name,mac_address:'02:19:24:31:70:0'+i,phone:'+1202555016'+i,provider:'Art',assignee:'Marko',
        package_months:6,service_start:'2026-09-10',payment_status:'Unbezahlt',
        address:['Märzstraße 12','Hütteldorfer Str. 84','Linzer Straße 212','Keißlergasse 6'][i]+', Wien',
        postal_code:i<2?'1150':'1140',
      });
      assert.equal(res.status,201);
      customers.push(await res.json());
    }
    const p=await context.newPage();
    p.setDefaultTimeout(5000);
    const button=(name:string)=>p.getByRole('button',{name,exact:true});
    const layout=async(name:string)=>{
      await p.screenshot({path:'test-results/runden-'+name+'.png',animations:'disabled',fullPage:name!=='handy'&&name!=='verpasst'});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Überbreite bei '+name);
    };
    try{
      await p.setViewportSize({width:1440,height:950});
      await p.goto(origin+'/kunden?q=Beispiel');
      await p.getByRole('checkbox',{name:'Nora Beispiel auswählen'}).check();
      await button('Zur Runde').click();
      await p.getByLabel('Name der Runde').fill('Wien West');
      await p.getByLabel('Startadresse').fill('Westbahnhof, Wien');
      const goal=p.getByLabel('Zieladresse',{exact:true});
      const mode=(name:string)=>p.getByRole('radio',{name,exact:true});
      assert.equal(await mode('Zurück zum Start').isChecked(),true);
      assert.equal(await goal.inputValue(),'Westbahnhof, Wien');
      assert.equal(await goal.isEditable(),false);
      await mode('Anderes Ziel').check();
      await goal.fill('St. Pölten');
      await p.getByLabel('Abfahrt').fill('16:00');
      await button('Kunden hinzufügen').click();
      const search=p.getByRole('textbox',{name:'Kunden für Runde suchen'});
      await search.fill('Beispiel');
      for(const c of customers.slice(1))await button(c.name+' hinzufügen').click();
      await button('Fertig').click();
      const lastLeg=new URL((await p.getByRole('link',{name:'Etappe 2 von 2'}).getAttribute('href'))!);
      assert.equal(lastLeg.searchParams.get('destination'),'St. Pölten');
      assert.equal(lastLeg.searchParams.has('dir_action'),false);
      await layout('planung');
      await p.setViewportSize({width:320,height:740});
      await layout('planung-klein');
      await p.setViewportSize({width:1440,height:950});
      await button('Speichern').click();
      await button('Bearbeiten').waitFor();
      const saved=(await (await call('rounds','fixture-admin')).json()).rounds[0];
      assert.equal(saved.stops.length,4);
      assert.equal(saved.mode,'custom');
      assert.equal(saved.end,'St. Pölten');
      assert.equal((await call('rounds/'+saved.id,'fixture-employee','DELETE',{revision:1,confirm:true})).status,404);
      assert.equal((await call('rounds/'+saved.id,'fixture-cashier','PATCH',{revision:1,action:'start'})).status,403);
      await button('Runde starten').click();
      const pay=button('Erledigt · als bezahlt buchen');
      await pay.waitFor();
      const checkAddress=async(link:string,address:string)=>{
        const href=new URL((await p.getByRole('link',{name:link,exact:true}).getAttribute('href'))!);
        assert.equal(href.origin,'https://www.google.com');
        assert.equal(href.pathname,'/maps/search/');
        assert.deepEqual(Object.fromEntries(href.searchParams),{api:'1',query:address});
      };
      await checkAddress('Route','Märzstraße 12, 1150 Wien');
      const nora=p.getByRole('textbox',{name:'Kommentar zu Nora Beispiel'});
      await nora.fill('Rückruf bestätigt');
      await layout('desktop');
      await button('Kommentar speichern').click();
      await p.getByText('Rückruf bestätigt',{exact:true}).waitFor();
      const readCustomer=async(i:number)=>(await (await call('customers/'+customers[i].id,'fixture-admin')).json()).data;
      assert.equal((await readCustomer(0)).payment_status,'Unbezahlt');
      await p.setViewportSize({width:390,height:844});
      await p.waitForLoadState('networkidle');
      await p.reload();
      await pay.waitFor();
      await checkAddress('Route','Märzstraße 12, 1150 Wien');
      assert.equal(await nora.inputValue(),'');
      await layout('handy');
      await nora.fill('Bar kassiert');
      await pay.dblclick();
      await p.getByRole('heading',{name:'Elias Beispiel',exact:true}).waitFor();
      assert.match((await readCustomer(0)).comment,/^\d{2}\.\d{2}\.\d{4} · Runde „Wien West“ · Rückruf bestätigt\n\d{2}\.\d{2}\.\d{4} · Runde „Wien West“ · Bar kassiert$/);
      const elias=p.getByRole('textbox',{name:'Kommentar zu Elias Beispiel'});
      assert.equal(await elias.inputValue(),'');
      await elias.fill('Morgen wiederkommen');
      await button('Nicht angetroffen').click();
      await p.getByRole('heading',{name:'Lena Beispiel',exact:true}).waitFor();
      await button('Später einplanen').waitFor();
      await button('Später einplanen').scrollIntoViewIfNeeded();
      await layout('verpasst');
      await pay.click();
      await p.getByRole('heading',{name:'Paul Beispiel',exact:true}).waitFor();
      await pay.click();
      await checkAddress('Zum Ziel','St. Pölten');
      await button('Runde abschließen').click();
      await button('Verpasste neu einplanen (1)').waitFor();
      await p.getByText('Morgen wiederkommen',{exact:true}).waitFor();
      await p.setViewportSize({width:1024,height:820});
      await p.getByText('Runde abgeschlossen.',{exact:true}).waitFor({state:'hidden',timeout:6500});
      await layout('verlauf');
      await button('Verpasste neu einplanen (1)').click();
      await p.getByText('1 Stopp',{exact:true}).waitFor();
      assert.equal(await p.getByLabel('Name der Runde').inputValue(),'Wien West · Nachrunde');
      assert.equal(await goal.inputValue(),'St. Pölten');
      await p.locator('main').getByRole('button',{name:'Runden',exact:true}).click();
      await button('Runde löschen').click();
      await button('Endgültig löschen').click();
      await p.getByText('Noch keine abgeschlossene Runde').waitFor();
      assert.match((await readCustomer(1)).comment,/Runde „Wien West“ · Morgen wiederkommen$/);
      await p.setViewportSize({width:375,height:812});
      await button('Neue Runde').click();
      await p.getByLabel('Kunden für Runde suchen').fill('Elias Beispiel');
      await button('Elias Beispiel hinzufügen').click();
      await button('Fertig').click();
      await p.getByText('Hütteldorfer Str. 84, 1150 Wien',{exact:true}).first().click();
      const address=p.getByLabel('Adresse für diese Runde');
      await address.clear();
      await address.pressSequentially('Hauptstraße 23, 1150 Wien');
      assert.equal(await address.inputValue(),'Hauptstraße 23, 1150 Wien');
      await p.getByLabel('Startadresse').fill('Bahnhof');
      await mode('Letzter Stopp').check();
      assert.equal(await goal.inputValue(),'Hauptstraße 23, 1150 Wien');
      await mode('Zurück zum Start').check();
      assert.equal(await goal.inputValue(),'Bahnhof');
      await layout('adresse');
      await button('Runde starten').click();
      await p.getByRole('heading',{name:'Elias Beispiel'}).waitFor();
      await checkAddress('Route','Hauptstraße 23, 1150 Wien');
      await button('Überspringen').click();
      await checkAddress('Zurück zum Start','Bahnhof');
      assert.equal((await (await call('customers/'+customers[1].id,'fixture-admin')).json()).data.address,'Hütteldorfer Str. 84, Wien');
      for(const [i,c] of customers.entries()){
        assert.equal((await (await call('customers/'+c.id,'fixture-admin')).json()).data.payment_status,i===1?'Unbezahlt':'Bezahlt');
      }
    }catch(error){
      await p.screenshot({path:'test-results/runden-fehler.png',fullPage:true,animations:'disabled'});throw error;
    }finally{await p.close()}
  });
  await t.test('Kartenstatus erholt sich nach leerer und abgeschnittener Antwort ohne zweiten Download',async()=>{
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    let writes=0,reads=0;
    const initial={configured:true,requested:false,step:'',error:'',free:9800000000};
    const running={...initial,requested:true,step:'Verbinde die drei Regionen',checked:Date.now()};
    await page.route('**/api/v1/settings/rounds',async route=>{
      if(route.request().method()==='POST'){
        writes++;
        // Proxy drops the response to an already accepted install command.
        return route.fulfill({status:502,body:''});
      }
      if(!writes)return route.fulfill({json:initial});
      reads++;
      if(reads===1)return route.fulfill({json:running});
      if(reads===2)return route.fulfill({status:502,body:''});
      if(reads===3)return route.fulfill({status:200,contentType:'application/json',body:'{"step":'});
      return route.fulfill({json:{...running,step:'',bytes:249000000,dataAt:Date.now(),next:Date.now()+604800000}});
    });
    try{
      await page.goto(origin+'/einstellungen?tab=rounds');
      await button('Karten installieren').click();
      await page.getByText(/Verbinde die drei Regionen/).waitFor();
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.getByText(/Kartenstatus momentan nicht erreichbar \(HTTP 502\)/).waitFor();
      assert.equal(await button('Karten installieren').isDisabled(),true);
      assert.equal(await page.getByText(/Unexpected end|SyntaxError/).count(),0);
      assert.equal(await page.getByText(/Letzter Stand · Verbinde die drei Regionen/).count(),1);
      await page.getByText(/Kartenstatus momentan nicht erreichbar \(HTTP 200\)/).waitFor();
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.getByText('Lokal verfügbar').waitFor();
      assert.equal(await page.getByText(/Kartenstatus momentan|Unexpected end|SyntaxError/).count(),0);
      assert.equal(await button('Jetzt aktualisieren').isEnabled(),true);
      assert.equal(writes,1);
    }finally{await page.close()}
  });
  await t.test('Routenplanung in den Einstellungen, Umwegprüfung und vollständiger Ausschluss von Kassierern',async()=>{
    for(const role of ['fixture-employee','fixture-cashier','fixture-admin']){
      assert.equal((await call('settings/rounds',role)).status,403);
    }
    const p=await context.newPage();
    p.setDefaultTimeout(6000);
    const button=(name:string)=>p.getByRole('button',{name,exact:true});
    const names=['Amelie','Felix','Maja'];
    const ids=[];
    try{
      for(const [i,name] of names.entries()){
        const res=await call('customers','fixture-admin','POST',{
          name:name+' Plan',mac_address:'02:19:24:31:71:0'+i,provider:'Art',assignee:'Marko',
          package_months:6,service_start:'2026-09-10',payment_status:'Unbezahlt',
          address:['Hütteldorfer Str. 84, Wien','Märzstraße 1, Wien','Keißlergasse 6, Wien'][i],postal_code:i===1?'1150':'1140',cashier_subject:i?'fixture-cashier':null,
        });
        assert.equal(res.status,201);ids.push(await res.json());
      }
      await p.goto(origin+'/einstellungen?tab=rounds');
      await p.getByRole('heading',{name:'Regionale Karten'}).waitFor();
      assert.equal(await p.getByLabel('Google Maps API-Schlüssel').count(),0);
      await button('Karten installieren').click();
      await p.getByText('Alle 7 Tage').waitFor();
      p.setDefaultTimeout(15000);
      await p.getByRole('navigation',{name:'Hauptnavigation'}).getByRole('button',{name:'Runden'}).click();
      await button('Neue Runde').click();
      await p.getByLabel('Startadresse').fill('Westbahnhof, Wien');
      await p.getByLabel('Abfahrt').fill('16:00');
      await p.getByLabel('Fertig bis').fill('16:30');
      await p.getByLabel('Kunden für Runde suchen').fill('Plan');
      await p.getByText('Gebiet auf der Karte markieren',{exact:true}).click();
      await button('Gebiet auf Karte laden').click();
      const area=button('Zwei Ecken auf der Karte markieren');
      await area.waitFor();
      await area.locator('img').evaluate((img:HTMLImageElement)=>img.decode());
      const rect=await area.boundingBox();
      assert.ok(rect);
      await area.click({position:{x:1,y:1}});
      await area.click({position:{x:rect.width-2,y:rect.height-2}});
      await button('3 übernehmen').waitFor();
      await p.getByText('Gebiet auf der Karte markieren',{exact:true}).click();
      for(const name of names.slice(0,2))await button(name+' Plan hinzufügen').click();
      await button('Route optimieren').click();
      await p.getByAltText('Straßenkarte mit den Stopps der Runde').waitFor();
      await button('Karte vergrößern').click();
      await button('Karte verkleinern').click();
      if(!realMaps)await p.getByText('16:28',{exact:true}).waitFor();
      // The fixture reverses the order on each request. The detour starts from this optimized pair.
      const sequence=()=>p.locator('main strong').filter({hasText:/ Plan$/}).allTextContents();
      if(!realMaps)assert.deepEqual(await sequence(),['Felix Plan','Amelie Plan']);
      await button('Passt noch jemand rein?').click();
      await button('Umweg prüfen').click();
      if(!realMaps){
        await p.getByText('Maja Plan · +8 Min.').waitFor();
        await p.getByText('6 Min. über dem Zeitlimit').waitFor();
      }
      await button('Vorschlag übernehmen').click();
      if(!realMaps)await p.getByText('16:36',{exact:true}).waitFor();
      else {
        await p.screenshot({path:'test-results/runden-lokal.png',fullPage:true,animations:'disabled'});
        const viewport=p.viewportSize()!;
        await p.setViewportSize({width:390,height:844});
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await p.getByAltText('Straßenkarte mit den Stopps der Runde').evaluate(img=>img.scrollIntoView({block:'start',behavior:'instant'}));
        await p.screenshot({path:'test-results/runden-lokal-mobil.png',animations:'disabled'});
        await p.setViewportSize(viewport);
      }
      await button('Speichern').click();
      await button('Bearbeiten').waitFor();
      const saved=(await (await call('rounds','fixture-admin')).json()).rounds.find((r:{phase:string})=>r.phase==='planned');
      const savedNames=saved.stops.map((s:{name:string})=>s.name);
      if(!realMaps)assert.deepEqual(savedNames,['Maja Plan','Amelie Plan','Felix Plan']);
      assert.deepEqual(savedNames.sort(),['Amelie Plan','Felix Plan','Maja Plan']);
      assert.equal((await call('rounds','fixture-cashier')).status,403);
      assert.equal((await call('rounds/'+saved.id,'fixture-cashier','DELETE',{revision:1,confirm:true})).status,403);
      assert.equal((await call('rounds/'+saved.id+'/map','fixture-cashier','POST',{revision:1})).status,403);
      assert.equal((await call('rounds/area','fixture-cashier','POST',{ids:[ids[1].id]})).status,403);
      const plan={name:'Tour',date:'2026-12-10',start:'Wien',time:'15:00',minutes:4,deadline:'',mode:'auto',end:'',
        stops:ids.map(c=>({id:c.id,period:c.period_id,address:c.address,from:'',until:''}))};
      assert.equal((await call('rounds','fixture-cashier','POST',{plan,start:true})).status,403);
      plan.stops.shift();
      assert.equal((await call('rounds','fixture-cashier','POST',{plan,start:true})).status,403);
      assert.equal((await call('rounds/plan','fixture-cashier','POST',plan)).status,403);
      assert.equal((await call('rounds','fixture-employee','POST',{plan,start:true})).status,201);
      assert.equal((await (await call('rounds','fixture-employee')).json()).rounds.length,1);
      await p.goto(origin+'/einstellungen?tab=rounds');
      await p.getByText('Alle 7 Tage').waitFor();
      if(realMaps)await p.screenshot({path:'test-results/runden-karten.png',fullPage:true,animations:'disabled'});
      browserSubject='fixture-cashier';
      const cash=await browser.newPage({viewport:{width:375,height:810}});
      try{
        cash.setDefaultTimeout(6000);
        await cash.goto(origin+'/runden');
        await cash.getByRole('heading',{name:'Meine Liste'}).waitFor();
        assert.equal(new URL(cash.url()).pathname,'/meine-offenen-kunden');
        assert.equal(await cash.getByRole('button',{name:'Runden'}).count(),0);
        await cash.setViewportSize({width:1440,height:940});
        await cash.goto(origin+'/runden');
        await cash.getByRole('heading',{name:'Meine offenen Kunden'}).waitFor();
        assert.equal(new URL(cash.url()).pathname,'/meine-offenen-kunden');
        assert.equal(await cash.getByRole('button',{name:'Runden'}).count(),0);
      }finally{await cash.close()}
    }finally{browserSubject='fixture-admin';await p.close()}
  });
  await t.test('Notizverlauf und bestätigte Sammellöschung auf Desktop und Handy',async()=>{
    const created=[];
    for(const name of ['Hanna Stern','Tom Winter','Alex Sommer','Ines König']){
      const response=await call('customers','fixture-employee','POST',{
        name,mac_address:'Notiz.'+created.length,mac_mode:'identifier',provider:'Art',assignee:'Marko',
        service_start:today(),package_months:6,payment_status:'Unbezahlt',comment:'Anruf vereinbart',
      });
      assert.equal(response.status,201);
      created.push(await response.json());
    }
    const [a,b,x,y]=created;
    const path='customers/'+a.id,notes=path+'/notes',first=a.notes[0];
    const read=async(id:number)=>(await (await call('customers/'+id,'fixture-admin')).json()).data;
    assert.equal(first.author,'Demo Mitarbeiter');
    assert.ok(Number.isFinite(Date.parse(first.at)));
    assert.equal(a.notes_json,undefined);
    for(const token of ['fixture-employee','fixture-cashier']){
      assert.equal((await call(notes+'/'+first.id,token,'DELETE',{version:a.version,confirm:true})).status,403);
      assert.equal((await call('bulk/customers',token,'DELETE',{customers:[{id:a.id,version:a.version}],confirm:true})).status,403);
    }
    for(const input of [{text:'  '},{text:'Test',author:'Admin'},{text:'Test',at:first.at}]){
      assert.equal((await call(notes,'fixture-employee','POST',{version:a.version,...input})).status,400);
    }
    const batch=(customers:{id:number;version:number}[],confirm=true)=>call('bulk/customers','fixture-admin','DELETE',{customers,confirm});
    const snapshots=[b,a].map(({id,version})=>({id,version}));
    assert.equal((await batch(snapshots,false)).status,400);
    assert.equal((await batch([snapshots[0],snapshots[0]])).status,400);
    const p=await context.newPage();
    p.setDefaultTimeout(5000);
    const button=(name:string)=>p.getByRole('button',{name,exact:true});
    try{
      await p.setViewportSize({width:1520,height:1000});
      await p.goto(origin+'/kunden?q='+a.customer_number);
      await button(a.name+' · '+a.customer_number+' öffnen').click();
      const sheet=p.getByRole('complementary',{name:'Kundenblatt'});
      const field=sheet.getByRole('textbox',{name:'Kommentar zu '+a.name});
      assert.equal(await field.inputValue(),'');
      await sheet.getByText('Anruf vereinbart').waitFor();
      await field.fill('Kundin möchte abends zurückgerufen werden.');
      await sheet.getByRole('button',{name:'Kommentar speichern'}).click();
      await sheet.getByText('Kommentar gespeichert.').waitFor();
      assert.equal(await field.inputValue(),'');
      assert.equal(await sheet.locator('time[datetime]').count(),2);
      await sheet.getByText('Demo Administrator',{exact:true}).waitFor();
      await sheet.getByText('Demo Mitarbeiter',{exact:true}).waitFor();
      await sheet.locator('section[aria-label="Notizen"]').screenshot({path:'test-results/notizen-desktop.png',animations:'disabled'});
      assert.equal((await batch(snapshots)).status,409);
      assert.equal((await read(b.id)).customer_number,b.customer_number);
      assert.equal((await call(notes,'fixture-employee','POST',{version:a.version,text:'Veraltet'})).status,409);
      const version=(await read(a.id)).version;
      assert.equal((await call(notes+'/'+first.id,'fixture-admin','DELETE',{version,confirm:false})).status,400);
      await p.setViewportSize({width:390,height:844});
      await p.goto(origin+'/?q='+a.customer_number);
      await p.locator('[data-customer="'+a.id+'"] button[aria-expanded]').click();
      const history=p.locator('section[aria-label="Notizen"]');
      await history.getByText('Anruf vereinbart').waitFor();
      await history.getByRole('textbox').fill('Termin am Freitag');
      await history.getByRole('button',{name:'Kommentar speichern'}).click();
      await history.getByText('Termin am Freitag').waitFor();
      await history.screenshot({path:'test-results/notizen-handy.png',animations:'disabled'});
      await history.locator('li').filter({hasText:'Anruf vereinbart'}).getByRole('button',{name:'Notiz löschen'}).click();
      await button('Löschen bestätigen').click();
      await history.getByText('Notiz gelöscht.').waitFor();
      const after=await read(a.id);
      assert.deepEqual(after.notes.map((n:{text:string})=>n.text),['Kundin möchte abends zurückgerufen werden.','Termin am Freitag']);
      assert.equal(after.comment.includes('Anruf vereinbart'),false);
      await button('Bearbeiten').click();
      const editor=p.getByRole('dialog',{name:'Kundenkonto bearbeiten'});
      const input=editor.getByRole('textbox',{name:'Kommentar zu '+a.name});
      assert.equal(await input.inputValue(),'');
      await editor.getByLabel('Adresse',{exact:true}).fill('Musterstraße 20');
      await input.fill('Vor dem Besuch anrufen');
      await editor.getByRole('button',{name:'Kommentar speichern'}).click();
      await editor.getByText('Kommentar gespeichert.').waitFor();
      await editor.getByRole('button',{name:'Konto speichern'}).click();
      await editor.waitFor({state:'hidden'});
      const edited=await read(a.id);
      assert.equal(edited.notes.length,3);
      assert.equal(edited.notes[2].text,'Vor dem Besuch anrufen');
      assert.equal(edited.address,'Musterstraße 20');
      for(const [width,rows] of [[1520,[a,b]],[390,[x,y]]] as const){
        await p.setViewportSize({width,height:900});
        await p.goto(origin+'/kunden');
        if(width===390)await button('Filter, Export & Sammelaktionen').click();
        for(const row of rows)await p.getByRole('checkbox',{name:row.name+' auswählen'}).check();
        await button('Auswahl löschen').click();
        const modal=p.getByRole('dialog',{name:'Ausgewählte Kunden löschen?'});
        for(const row of rows)await modal.getByText(row.customer_number,{exact:true}).waitFor();
        await modal.getByRole('button',{name:'Abbrechen'}).click();
        assert.ok(await read(rows[0].id));
        await button('Auswahl löschen').click();
        await modal.screenshot({path:'test-results/sammelloeschen-'+width+'.png',animations:'disabled'});
        await button('2 endgültig löschen').click();
        await p.getByText('2 Kundenkonten gelöscht.').waitFor();
        for(const row of rows)assert.equal((await call('customers/'+row.id,'fixture-admin')).status,404);
      }
    }finally{await p.close()}
  });
  await t.test('Sitzungscookies sind HttpOnly/Strict, CSRF ist verpflichtend, Logout widerruft serverseitig',async()=>{
    const cookies=await context.cookies(),session=cookies.find(c=>c.name==='kr_session')!;assert.equal(session.httpOnly,true);assert.equal(session.sameSite,'Strict');
    const cookie=session.name+'='+session.value;const me=await(await fetch(origin+'/api/v1/me',{headers:{cookie}})).json();assert.equal(me.user.role,'admin');
    const body=JSON.stringify({service_start:'2026-01-31',package_months:1});
    assert.equal((await fetch(origin+'/api/v1/service-preview',{method:'POST',headers:{cookie,Origin:origin,'Content-Type':'application/json'},body})).status,403);
    assert.equal((await fetch(origin+'/api/v1/service-preview',{method:'POST',headers:{cookie,Origin:'https://untrusted.invalid','X-CSRF-Token':me.user.csrf,'Content-Type':'application/json'},body})).status,403);
    assert.equal((await fetch(origin+'/api/v1/service-preview',{method:'POST',headers:{cookie,Origin:origin,'X-CSRF-Token':me.user.csrf,'Content-Type':'application/json'},body})).status,200);
    assert.equal((await fetch(origin+'/api/v1/logout',{method:'POST',headers:{cookie,Origin:origin,'X-CSRF-Token':me.user.csrf,'Content-Type':'application/json'},body:'{}'})).status,200);
    assert.equal((await fetch(origin+'/api/v1/customers',{headers:{cookie}})).status,401);
    const databaseConnection=new DatabaseSync(database);databaseConnection.prepare("UPDATE principals SET active=0 WHERE subject='fixture-employee'").run();databaseConnection.close();assert.equal((await call('customers','fixture-employee')).status,401);
  });
});
