// Preloaded only by the integration test's isolated Next.js process.
import {appendFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {SignJWT,generateKeyPair} from 'jose';
import assert from 'node:assert/strict';

const log=process.env.GOOGLE_TEST_LOG;
if (!log || !process.env.APP_URL?.startsWith('http://127.0.0.1:')) throw Error('Fixture requires a local test instance.');
const original=globalThis.fetch;
const json=data=>Response.json(data,{headers:{'cache-control':'no-store'}});
const contacts=new Map();
function person(id,data) {
  const resourceName='people/c'+id;
  const entry={resourceName,metadata:{sources:[{type:'CONTACT',id,etag:'etag-'+id}]},
    names:data.names.map(n=>({...n,displayName:n.givenName})),phoneNumbers:data.phoneNumbers};
  contacts.set(resourceName,entry);
  return entry;
}
person('1',{names:[{givenName:'Privat'}],phoneNumbers:[{value:'+1 (202) 555-0111'}]});

globalThis.fetch=async (input,init)=>{
  const url=new URL(input instanceof Request ? input.url : input);
  if (!['accounts.google.com','oauth2.googleapis.com','people.googleapis.com'].includes(url.hostname)) return original(input,init);
  const request=new Request(input,init);
  appendFileSync(log,request.method+' '+url.pathname+'\n');
  if (url.hostname==='oauth2.googleapis.com') {
    assert.equal(url.pathname,'/token');
    const params=new URLSearchParams(await request.text());
    assert.equal(params.get('client_secret'),'test-client-secret');
    const token={access_token:'test-access',token_type:'Bearer',expires_in:3600};
    if (params.get('grant_type')==='refresh_token') {
      assert.equal(params.get('refresh_token'),'fixture-only-refresh-token');
      return json(token);
    }
    const {nonce,challenge}=JSON.parse(Buffer.from(params.get('code'),'base64url'));
    assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'),challenge);
    assert.equal(params.get('redirect_uri'),process.env.APP_URL+'/auth-google-kontakte');
    const {privateKey}=await generateKeyPair('RS256');
    const id_token=await new SignJWT({nonce,email:'galaxy@example.invalid',email_verified:true})
      .setProtectedHeader({alg:'RS256'}).setIssuer('https://accounts.google.com').setSubject('google-sample')
      .setAudience(params.get('client_id')).setIssuedAt().setExpirationTime('1h').sign(privateKey);
    return json({...token,refresh_token:'fixture-only-refresh-token',id_token,scope:'openid email https://www.googleapis.com/auth/contacts'});
  }
  assert.equal(url.hostname,'people.googleapis.com');
  assert.equal(request.headers.get('authorization'),'Bearer test-access');
  if (url.pathname==='/v1/people/me/connections') {
    assert.equal(request.method,'GET');
    assert.equal(url.searchParams.get('sources'),'READ_SOURCE_TYPE_CONTACT');
    return json({connections:[...contacts.values()],totalPeople:contacts.size});
  }
  assert.equal(request.method,'POST');
  const data=await request.json();
  assert.ok(!JSON.stringify(data).match(/Muster|Interner Vermerk|\+12025550111/));
  if (url.pathname==='/v1/people:batchCreateContacts') {
    assert.equal(data.contacts.length,16);
    return json({createdPeople:data.contacts.map(({contactPerson:p})=>{
      assert.deepEqual(Object.keys(p).sort(),['names','phoneNumbers']);
      assert.equal(p.phoneNumbers[0].type,'mobile');
      if(p.phoneNumbers[0].value==='+12025550126')
        assert.match(p.names[0].givenName,/^[A-Z0-9]{6} - privat@example\.invalid$/);
      else assert.match(p.names[0].givenName,/^[A-Z0-9 :/-]+$/);
      return {person:person(String(contacts.size+1),p)};
    }).reverse()});
  }
  assert.equal(url.pathname,'/v1/people:batchUpdateContacts');
  assert.equal(data.updateMask,'names,phoneNumbers');
  const result={};
  for (const [key,p] of Object.entries(data.contacts)) {
    assert.notEqual(key,'people/c1');
    assert.deepEqual(p.metadata,contacts.get(key).metadata);
    result[key]={person:person(p.metadata.sources[0].id,p)};
  }
  return json({updateResult:result});
};
