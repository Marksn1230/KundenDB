import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {mkdir,writeFile,readdir} from 'node:fs/promises';
import {all,get,run,transaction} from '../lib/db';
import {createCustomer,customer,renewCustomer} from '../lib/customers';
import {removeNote} from '../lib/notes';
import {createRound,changeRound,removeRound,roundsApi} from '../lib/rounds';
import {destination,mapAddress,remaining,routeDraft,routeLegs,stopFor,type Draft,type Round} from '../lib/round';
import {optimizeOrder,viennaInstant} from '../lib/round-optimizer';
import {buildAddressIndex,resolveAddresses} from '../lib/round-address';
import {currentMap,mapsSettings,mapRoot,saved,regions,week,type Progress,type Sources} from '../lib/round-settings';
import {updateMaps} from '../scripts/map-update';

delete process.env.DATABASE_URL;
process.env.KUNDENRAUM_MAPS_DIR=mkdtempSync(path.join(tmpdir(),'kundenraum-maps-'));
process.env.SESSION_ENCRYPTION_KEY=randomBytes(32).toString('hex');
process.env.DATABASE_PATH=path.join(mkdtempSync(path.join(tmpdir(),'kundenraum-rounds-')),'db.sqlite');
const actor={name:'Test',subject:'employee',username:'employee',role:'employee' as const};
const cashier={name:'Test',subject:'cash',username:'cash',role:'cashier' as const};
const admin={...actor,role:'admin' as const,subject:'admin',csrf:'test'};
const plan:Draft={name:'Test',start:'Wien Westbahnhof',date:'2026-07-14',time:'16:00',minutes:5,mode:'auto',end:'',deadline:'17:00',stops:[]};
async function setup(){
  await run("INSERT INTO principals(subject,username,name,role) VALUES('employee','employee','Test','employee'),('cash','cash','Test','cashier'),('admin','admin','Demo','admin') ON CONFLICT(subject) DO NOTHING");
}
async function account(n:number){
  return createCustomer({name:'Kunde '+n,mac_address:'02:10:33:44:55:'+n,provider:'Art',assignee:'Marko',package_months:6,
    address:'Testgasse '+n,postal_code:'1150',cashier_subject:'cash',payment_status:'Unbezahlt',service_start:'2026-05-01'},'admin');
}
async function board(){
  return (await roundsApi(new Request('https://example.invalid'),['rounds'],actor)).json();
}

test('Maps-Links kodieren Sonderzeichen, bewahren alle Ziele und teilen lange Runden',()=>{
  const addresses=Array.from({length:11},(_,i)=>'Straße '+i+' & Hof, Wien');
  const legs=routeLegs('Start',addresses,'Ziel');
  assert.equal(legs.length,3);
  const seen:string[]=[];
  for(const leg of legs){
    const u=new URL(leg.url);
    assert.equal(u.origin,'https://www.google.com');
    assert.equal(u.pathname,'/maps/dir/');
    assert.equal(u.searchParams.has('dir_action'),false);
    assert.equal(u.searchParams.get('origin'),seen.at(-1)||'Start');
    const via=u.searchParams.get('waypoints')?.split('|')||[];
    assert.ok(via.length<=3);
    seen.push(...via,u.searchParams.get('destination')!);
  }
  assert.deepEqual(seen,[...addresses,'Ziel']);
  const solo=new URL(routeLegs('Start',['Stopp'],'')[0].url);
  assert.equal(solo.searchParams.has('dir_action'),false);
  for(const target of [addresses[0],'48.2082, 16.3738','Märzstraße 12/4, 1150 Wien #7 & Hof']){
    const url=new URL(mapAddress(target));
    assert.equal(url.origin,'https://www.google.com');
    assert.equal(url.pathname,'/maps/search/');
    assert.deepEqual(Object.fromEntries(url.searchParams),{api:'1',query:target});
  }
});
test('Eigene Stopps, Besuchsverlauf, doppelte Klicks, Rechte und unveränderliche Buchungen',async()=>{
  await setup();
  const a=await account(10),b=await account(11),stops=[stopFor(a),stopFor(b)];
  await assert.rejects(async()=>createRound(actor,{plan:{...plan,stops:[stops[0],stops[0]]},start:false}),/mehrfach/);
  const {id}=await createRound(actor,{plan:{...plan,stops},start:true});
  await assert.rejects(()=>removeRound(admin,id,{revision:1,confirm:true}),/nicht gefunden/);
  const missed={action:'visit',revision:1,id:a.id,result:'missed',version:a.version};
  await changeRound(actor,id,missed);
  assert.equal((await customer(a.id)).payment_status,'Unbezahlt');
  await changeRound(actor,id,{action:'retry',revision:2,id:a.id});
  const pay=()=>changeRound(actor,id,{action:'visit',revision:3,id:b.id,result:'paid',version:b.version});
  assert.equal((await Promise.allSettled([pay(),pay()])).filter(p=>p.status==='fulfilled').length,1);
  assert.equal((await customer(b.id)).payment_status,'Bezahlt');
  assert.equal((await all("SELECT * FROM audit_log WHERE action='payment.update' AND entity=?",String(b.id))).length,1);
  await changeRound(actor,id,{...missed,revision:4});
  await changeRound(actor,id,{revision:5,action:'finish'});
  const data=await board(),r=data.rounds[0] as Round;
  assert.equal(r.stops[1].misses.length,2);
  assert.deepEqual(r.stops.map(s=>s.result),['paid','missed']);
  assert.equal(data.customers.find((c:{id:number})=>c.id===b.id).payment_status,'Bezahlt');
  await assert.rejects(()=>changeRound(actor,id,{revision:6,action:'retry',id:a.id}),/abgeschlossen/);
  await assert.rejects(async()=>createRound(cashier,{plan:{...plan,stops:[stopFor(a)]},start:true}),/nur für/);
  await assert.rejects(async()=>changeRound(cashier,id,missed),/nur für/);
  await assert.rejects(async()=>removeRound(cashier,id,{revision:6,confirm:true}),/nur für/);
  await assert.rejects(()=>roundsApi(new Request('https://example.invalid'),['rounds'],cashier),/nur für/);
  await removeRound(actor,id,{revision:6,confirm:true});
  assert.equal((await board()).rounds.length,0);
  assert.equal((await customer(b.id)).payment_status,'Bezahlt');
});
test('Stopps behalten Kommentare und das ursprüngliche Rückfahrziel beim Neuplanen',async t=>{
  await setup();
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-30T23:15:00Z')});
  const a=await account(14),b=await account(15),c=await account(16);
  await run('UPDATE customers SET comment=? WHERE id=?','Vorhandener Kommentar',a.id);
  const stops=[a,b,c].map(stopFor);
  await assert.rejects(async()=>createRound(actor,{plan:{...plan,stops,mode:'custom',end:' '},start:false}));
  const {id}=await createRound(actor,{plan:{...plan,stops,mode:'return'},start:false});
  const read=async()=>((await board()).rounds as Round[]).find(r=>r.id===id)!;
  const note={action:'comment',id:a.id,version:a.version,revision:1,comment:'  Bitte anrufen  '};
  await assert.rejects(async()=>changeRound(cashier,id,note),/nur für/);
  await assert.rejects(()=>changeRound(admin,id,note),/nicht gefunden/);
  await assert.rejects(()=>changeRound(actor,id,{...note,id:999999}),/nicht gefunden/);
  await assert.rejects(()=>changeRound(actor,id,{...note,version:a.version+1}),/geändert/);
  await assert.rejects(async()=>changeRound(actor,id,{...note,comment:'  '}));
  await changeRound(actor,id,note);
  const dated='31.12.2026 · Runde „Test“ · ';
  const first=await customer(a.id);
  assert.equal(first.comment,'Vorhandener Kommentar\n'+dated+'Bitte anrufen');
  assert.equal(first.payment_status,'Unbezahlt');
  assert.equal((await read()).stops[0].result,'open');
  await changeRound(actor,id,{action:'start',revision:2});
  const missed={action:'visit',revision:3,id:a.id,result:'missed',version:first.version,comment:'Niemand da'};
  await changeRound(actor,id,missed);
  await assert.rejects(()=>changeRound(actor,id,missed),/geändert/);
  await changeRound(actor,id,{action:'retry',revision:4,id:a.id});
  const active=await read(),left=remaining(active);
  assert.equal(left.start,stops[0].address);
  assert.equal(destination(routeDraft(left,active)),plan.start);
  assert.equal(left.mode,'return');
  await changeRound(actor,id,{action:'edit',revision:5,draft:{...left,mode:'custom',end:'Eisenstadt'}});
  const updated=await read();
  assert.equal(updated.start,plan.start);
  assert.equal(destination(updated),'Eisenstadt');
  assert.deepEqual(updated.stops[2].comments?.map(n=>n.text),['Bitte anrufen','Niemand da']);
  const pay=()=>changeRound(actor,id,{action:'visit',revision:6,id:b.id,result:'paid',version:b.version,comment:'Bar erhalten'});
  assert.equal((await Promise.allSettled([pay(),pay()])).filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await customer(b.id)).comment,dated+'Bar erhalten');
  assert.equal((await customer(b.id)).payment_status,'Bezahlt');
  await changeRound(actor,id,{action:'visit',revision:7,id:c.id,result:'skipped',version:c.version,comment:'Termin verlegt'});
  assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
  assert.equal((await customer(c.id)).comment,dated+'Termin verlegt');
  assert.equal(remaining(await read()).start,stops[1].address);
  await changeRound(actor,id,{action:'finish',revision:8});
  assert.equal((await read()).stops[0].comments?.[0].text,'Bar erhalten');
  await removeRound(actor,id,{revision:9,confirm:true});
  assert.equal((await customer(a.id)).comment,first.comment+'\n'+dated+'Niemand da');
});
test('Nur Admins entfernen verknüpfte Notizen auch am Stopp und schützen die Rundenrevision',async()=>{
  await setup();
  const c=await account(72);
  const {id}=await createRound(actor,{plan:{...plan,stops:[stopFor(c)]},start:false});
  const post={action:'comment',id:c.id,version:c.version,revision:1,comment:'Bitte anrufen'};
  await changeRound(actor,id,post);
  const current=await customer(c.id);
  const [note]=current.notes!;
  assert.equal(note.author,actor.name);
  assert.equal(note.round?.id,id);
  await assert.rejects(()=>transaction(()=>removeNote(actor,current,note.id)),/Administrator/);
  await transaction(()=>removeNote(admin,current,note.id));
  assert.deepEqual((await customer(c.id)).notes,[]);
  const round=((await board()).rounds as Round[]).find(r=>r.id===id)!;
  assert.equal(round.revision,3);
  assert.deepEqual(round.stops[0].comments,[]);
  await assert.rejects(()=>changeRound(actor,id,{...post,revision:2,version:current.version+1}),/geändert/);
});
test('Keine Buchung nach Verlängerung und vollständiger Rollback bei fehlgeschlagenem Runden-Update',async()=>{
  await setup();
  const c=await account(12),d=await account(13);
  const {id}=await createRound(admin,{plan:{...plan,stops:[stopFor(c),stopFor(d)]},start:true});
  const pay={action:'visit',revision:1,result:'paid',id:c.id,version:c.version};
  await run("CREATE TRIGGER round_fail BEFORE UPDATE ON customer_rounds BEGIN SELECT RAISE(ABORT,'round error'); END");
  await assert.rejects(()=>changeRound(admin,id,{...pay,comment:'Nicht speichern'}),/round error/);
  await run('DROP TRIGGER round_fail');
  assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
  assert.equal((await customer(c.id)).comment,'');
  await assert.rejects(()=>changeRound(admin,id,{...pay,comment:'a'.repeat(10000)}),/10.000/);
  assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
  assert.equal((await customer(c.id)).version,c.version);
  await transaction(()=>renewCustomer(c.id,c.version,6,undefined,'unpaid','admin'));
  await assert.rejects(async()=>changeRound(admin,id,{...pay,version:(await customer(c.id)).version}),/geändert/);
  const r=await get<{revision:number}>('SELECT revision FROM customer_rounds WHERE id=?',id);
  assert.equal(r?.revision,1);
  await changeRound(admin,id,{...pay,result:'skipped'});
  await changeRound(admin,id,{action:'finish',revision:2});
  assert.equal((await customer(d.id)).payment_status,'Unbezahlt');
});

test('Lokale Planung berücksichtigt Einbahnen, Besuchsfenster, Fahrzeit und Rückweg',()=>{
  assert.equal(viennaInstant(plan.date,plan.time),'2026-07-14T14:00:00.000Z');
  assert.equal(viennaInstant('2026-12-01',plan.time),'2026-12-01T15:00:00.000Z');
  assert.throws(()=>viennaInstant('2026-03-29','02:30'),/Zeitumstellung/);
  const a={id:6,address:'A',period:10,from:'',until:''},b={...a,id:9};
  const draft={...plan,stops:[a,b]};
  const matrix=[[0,60,180],[240,0,600],[60,60,0]];
  const fast=optimizeOrder(draft,matrix);
  assert.deepEqual(fast.plan.ids,[9,6]);
  assert.equal(fast.plan.travel,4);
  assert.equal(fast.plan.duration,14);
  assert.equal(fast.plan.arrivals[1],'2026-07-14T14:09:00.000Z');
  assert.deepEqual(optimizeOrder({...draft,stops:[{...a,until:'16:04'},b]},matrix).plan.ids,[6,9]);
  const home=optimizeOrder({...draft,mode:'return'},[[0,60,180,0],[240,0,600,900],[60,60,0,60],[0,60,180,0]]);
  assert.deepEqual(home.order,[0,1,2,3]);assert.equal(home.plan.duration,22);
  const other=optimizeOrder({...draft,mode:'custom',end:'Eigenes Ziel'},[[0,60,180,0],[240,0,600,40],[60,60,0,600],[0,60,180,0]]);
  assert.deepEqual(other.order,[0,2,1,3]);assert.equal(other.plan.duration,15);
  assert.throws(()=>optimizeOrder({...draft,stops:[a,{...b,until:'16:02'}]},matrix),/vollständige Autoroute/);
  const many={...draft,stops:Array.from({length:40},(_,id)=>({...a,id}))};
  const result=optimizeOrder(many,Array.from({length:41},(_,i)=>Array.from({length:41},(_,j)=>Math.abs(i-j)*30)));
  assert.equal(new Set(result.plan.ids).size,40);
  assert.equal(result.plan.travel,20);
});

test('Regionale Adressen, österreichische Schreibweisen und Mehrdeutigkeit',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'karten-index-'));
  const samples=['Märzstraße\t12-14\t1150\tWien\twien\t\t48195000\t16320000',
    'Marktgasse\t1\t3100\tSt. Pölten\tniederosterreich\t\t48200000\t15620000',
    'Marktgasse\t1\t7000\tEisenstadt\tburgenland\t\t47845000\t16524000'];
  await writeFile(path.join(dir,'addresses.tsv'),samples.join('\n'));
  const counts=await buildAddressIndex(dir);assert.equal(counts.burgenland,1);
  const resolve=(address:string)=>resolveAddresses(dir,[{address,label:'Stopp 1'}])[0];
  assert.deepEqual(resolve('Märzstr. 12/1/5, 1150 Wien'),[48.195,16.32]);
  assert.deepEqual(resolve('1150 Wien, Märzstr.12'),[48.195,16.32]);
  assert.deepEqual(resolve('Marktgasse 1, 3100 Sankt Pölten'),[48.2,15.62]);
  assert.deepEqual(resolve('48.1000, 16.4000'),[48.1,16.4]);
  assert.throws(()=>resolve('Marktgasse 1'),/mehrdeutig/);
  assert.throws(()=>resolve('Marktgasse 1, 1140 Wien'),/nicht zu finden/);
});

test('Karten werden wöchentlich aktualisiert, fehlerhafte neue Daten ersetzen den Stand nie',async()=>{
  await setup();
  const call=(user:typeof admin|typeof actor,action='update')=>mapsSettings(new Request('https://example.invalid',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({action})}),user);
  await assert.rejects(()=>call(actor),/Administrator/);
  await assert.rejects(()=>call(admin,'save'));
  assert.equal((await call(admin)).status,202);
  await run('UPDATE round_maps SET request_id=? WHERE id=1',(Date.now()-3600000)+':old');
  const delayed=await (await mapsSettings(new Request('https://example.invalid'),admin)).json();
  assert.match(delayed.error,/überfällig/);
  assert.equal(delayed.step,'');
  let downloads=0,checks=0,renderChecks=0,version='1';
  const dependencies={
    metadata:async()=>{
      checks++;
      return Object.fromEntries(regions.map(key=>[key,{timestamp:Date.now(),checksum:version}])) as Sources;
    },
    checkRenderer:async()=>{renderChecks++;},
    build:async(dir:string)=>{
      downloads++;
      await mkdir(path.join(dir,'roads'));
      for(const file of ['addresses.sqlite','places.tsv','roads/properties','roads/edges','roads/shortcuts_car']){
        await writeFile(path.join(dir,file),'sample');
      }
      if(version==='2')throw Error('interrupted');
      return 1000000;
    },
  };
  await updateMaps('one',dependencies);
  const first=(await currentMap())!;
  assert.ok(first);assert.equal((await board()).optimizer,true);
  const progress=(await saved<Progress>('progress'))!;
  assert.ok(progress.next>=progress.checked+week);
  await updateMaps('one',dependencies);
  assert.equal(checks,1);
  await updateMaps('two',dependencies);
  assert.equal(downloads,1);
  assert.equal(renderChecks,1);
  version='2';
  await updateMaps('no-font',{...dependencies,checkRenderer:async()=>{throw Error('private font diagnostics')}});
  const failed=await saved<Progress>('progress');
  assert.match(failed!.error,/Kartendarstellung/);
  assert.doesNotMatch(failed!.error,/private font diagnostics/);
  assert.equal(downloads,1);
  assert.equal((await currentMap())?.folder,first.folder);
  assert.equal((await readdir(mapRoot())).filter(n=>n.startsWith('set-')).length,1);
  await updateMaps('three',dependencies);
  assert.equal(first.folder,(await currentMap())?.folder);
  assert.ok((await saved<Progress>('progress'))?.error);
  assert.equal((await readdir(mapRoot())).filter(n=>n.startsWith('set-')).length,1);
  version='3';
  await writeFile(path.join(mapRoot(),'progress.json'),JSON.stringify({...progress,request:'three',next:Date.now()-1}));
  await updateMaps('three',dependencies);
  assert.notEqual(first.folder,(await currentMap())?.folder);
  assert.equal((await saved<Progress>('progress'))?.error,'');

  const prior=(await currentMap())!;
  const interrupted={...progress,request:'stopped',step:'Verbinde die drei Regionen',next:0};
  await writeFile(path.join(mapRoot(),'progress.json'),JSON.stringify(interrupted));
  const attempts=checks;
  await updateMaps('stopped',dependencies);
  const retry=(await saved<Progress>('progress'))!;
  assert.match(retry.error,/unterbrochen.*Verbinde die drei Regionen/);
  assert.equal(retry.step,'');
  assert.ok(retry.next>=retry.checked+6*3600000);
  await updateMaps('stopped',dependencies);
  assert.equal(checks,attempts);
  assert.equal((await currentMap())?.folder,prior.folder);
});

test('Abgebrochene Kartendownloads behalten die letzte Version und werden später erneut versucht',async t=>{
  const before=await currentMap();
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original});
  let calls=0;
  globalThis.fetch=async input=>{
    calls++;
    const url=new URL(String(input));
    assert.equal(url.origin,'https://download.openstreetmap.fr');
    if(url.pathname.endsWith('.state.txt'))return new Response('timestamp='+new Date().toISOString());
    if(url.pathname.endsWith('.md5'))return new Response('f'.repeat(32)+'  example');
    return new Response('incomplete');
  };
  await updateMaps('broken',{checkRenderer:async()=>{}});
  const progress=(await saved<Progress>('progress'))!;
  assert.match(progress.error,/Prüfsumme/);
  assert.ok(progress.next-progress.checked>=6*3600000);
  assert.equal((await currentMap())?.folder,before?.folder);
  await updateMaps('broken',{checkRenderer:async()=>{}});
  assert.equal(calls,7);
});
