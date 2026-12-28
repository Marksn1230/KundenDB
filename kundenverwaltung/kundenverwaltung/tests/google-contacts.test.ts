import assert from 'node:assert/strict';
import {test} from 'node:test';
import {customerContacts} from '../lib/contact-export';
import {applyContacts,listGoogleContacts,planContacts,type ContactLink} from '../lib/google-people';

const row={customer_number:'K100',mac_address:'02:10:20:30:40:50',mac_mode:'mac' as const,phone:'+12025550110'};
const local=customerContacts([row],'AT');
const link={...local.contacts[0],resourceName:'people/c100'};
const source={type:'CONTACT',id:'100',etag:'first'};
const remote={resourceName:link.resourceName,metadata:{sources:[source]},names:[{displayName:link.name}],phoneNumbers:[{value:row.phone}]};

test('Die manuelle Vorschau ergänzt bisher ausgelassene Benutzernamen ohne Duplikat',()=>{
  const desired=customerContacts([{...row,mac_mode:'identifier',mac_address:'Wien.Aa12'}],'AT');
  const previous={...link,name:row.customer_number};
  const plan=planContacts(desired,[{...remote,names:[{displayName:previous.name}]}],[previous],'AT');
  assert.deepEqual(plan.create,[]);
  assert.deepEqual(plan.update,[{...link,name:'K100 - Wien.Aa12',source}]);
});

test('Eine neue Nummer ersetzt die alte nur beim eigenen unveränderten Google-Kontakt',()=>{
  const desired=customerContacts([{...row,phone:'+12025550111'}],'AT');
  const plan=planContacts(desired,[remote],[link],'AT');
  assert.equal(plan.create.length,0);
  assert.deepEqual(plan.update,[{...link,phone:'+12025550111',source}]);
  const privateContact={resourceName:'people/private',phoneNumbers:[{value:'+1 (202) 555-0111'}]};
  const conflict=planContacts(desired,[remote,privateContact],[link],'AT');
  assert.equal(conflict.counts.protected,1);
  assert.deepEqual(conflict.update,[]);
  assert.equal(planContacts(desired,[privateContact],[],'AT').counts.protected,1);
  assert.equal(planContacts(customerContacts([],'AT'),[remote],[link],'AT').counts.retained,1);
});

test('Privat bearbeitet, gelöscht, zusammengeführt, fremd oder neu vergeben bleibt geschützt',()=>{
  const changed=customerContacts([{...row,mac_address:'02:10:20:30:40:51'}],'AT');
  for(const people of [
    [], [{...remote,names:[{displayName:'Telefonbuch privat'}]}],
    [{...remote,phoneNumbers:[{value:'+12025550111'}]}],
    [{...remote,phoneNumbers:[...remote.phoneNumbers,{value:'+12025550111'}]}],
    [{...remote,metadata:{sources:[{type:'CONTACT',id:'100'}]}}],
    [{...remote,metadata:{sources:[source,{type:'CONTACT',id:'101'}]}}],
    [remote,{...remote,resourceName:'people/c101'}],
  ]) {
    const plan=planContacts(changed,people,[link],'AT');
    assert.equal(plan.counts.protected,1);
    assert.deepEqual(plan.update,[]);
    assert.deepEqual(plan.create,[]);
  }
  const reassigned=customerContacts([{...row,customer_number:'K200'}],'AT');
  assert.equal(planContacts(reassigned,[remote],[link],'AT').counts.protected,1);
  assert.equal(planContacts(local,[remote],[],'AT').counts.protected,1);
});

test('Geteilte Nummern ergeben nur einen Kontakt und trennen sich bei Rufnummernwechsel',()=>{
  const other={...row,customer_number:'K200'};
  const shared=customerContacts([row,other],'AT');
  const single=planContacts(shared,[],[],'AT');
  assert.deepEqual(single.create[0].numbers,['K100','K200']);
  assert.equal(single.counts.create,1);
  const own={...link,...single.create[0]};
  const split=customerContacts([row,{...other,phone:'+12025550111'}],'AT');
  const plan=planContacts(split,[{...remote,names:[{displayName:own.name}]}],[own],'AT');
  assert.deepEqual(plan.update,[{...link,source}]);
  assert.deepEqual(plan.create,[split.contacts[1]]);
});

test('Google-Kontakte werden vollständig geladen, unvollständige oder zyklische Listen abgewiesen',async t=>{
  let call=0;
  t.mock.method(globalThis,'fetch',async(input:string)=>{
    const query=new URL(input).searchParams;
    assert.equal(query.get('pageSize'),'1000');
    call++;
    if(call===1) return Response.json({connections:[remote],totalPeople:2,nextPageToken:'next+page'});
    if(call===2) {
      assert.equal(query.get('pageToken'),'next+page');
      return Response.json({connections:[{resourceName:'people/c102'}]});
    }
    if(call===3) return Response.json({totalPeople:1});
    return Response.json({nextPageToken:'loop'});
  });
  assert.equal((await listGoogleContacts('fake')).length,2);
  await assert.rejects(listGoogleContacts('fake'),/unvollständig/);
  await assert.rejects(listGoogleContacts('fake'),/nicht vollständig/);
  assert.equal(call,5);
});

test('Über 200 Kontakte werden nacheinander übertragen und Zuordnungen je Antwort gesichert',async t=>{
  const plan=planContacts(local,[],[],'AT');
  plan.create=Array.from({length:401},(_,i)=>({name:'K'+i,phone:'+1202555'+String(i).padStart(4,'0'),numbers:['K'+i]}));
  const trace:string[]=[];
  t.mock.method(globalThis,'fetch',async(_url:string,options:RequestInit)=>{
    const {contacts}=JSON.parse(String(options.body)) as {contacts:{contactPerson:{phoneNumbers:{value:string}[]}}[]};
    trace.push('send '+contacts.length);
    return Response.json({createdPeople:contacts.toReversed().map(({contactPerson:p})=>({
      person:{...p,resourceName:'people/c'+p.phoneNumbers[0].value.slice(1)},
    }))});
  });
  const saved:ContactLink[]=[];
  await applyContacts('fake',plan,async batch=>{saved.push(...batch);trace.push('saved '+batch.length);});
  assert.deepEqual(trace,['send 200','saved 200','send 200','saved 200','send 1','saved 1']);
  assert.equal(new Set(saved.map(c=>c.resourceName)).size,401);
  assert.equal(saved[0].name,'K199');
  for(const entry of saved)assert.equal(entry.resourceName,'people/c'+entry.phone.slice(1));
});

test('Teilweise Bestätigung speichert nur erfolgreiche Zuordnungen ohne automatische Wiederholung',async t=>{
  const plan=planContacts(customerContacts([row,{...row,customer_number:'K2',phone:'+12025550111'}],'AT'),[],[],'AT');
  const send=t.mock.method(globalThis,'fetch',async()=>Response.json({
    createdPeople:[{status:{code:8}},{person:remote}],
  }));
  const saved:ContactLink[]=[];
  await assert.rejects(applyContacts('fake',plan,async batch=>{saved.push(...batch);}),/Teil/);
  assert.deepEqual(saved,[link]);
  assert.equal(send.mock.callCount(),1);
});
