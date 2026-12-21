import {createHash} from 'node:crypto';
import {cookies} from 'next/headers';
import {CompactEncrypt,compactDecrypt} from 'jose';
import * as oidc from 'openid-client';
import {z} from 'zod';
import {appUrl, type Actor} from './auth';
import {audit,get,run} from './db';
import {fail} from './domain';
import type {ContactLink} from './google-people';

const credentials = z.object({
  client_id:z.string().trim().max(256).regex(/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/),
  client_secret:z.string().trim().min(12).max(512),
}).strict();
type Client = z.infer<typeof credentials>;
type Pending = {client:Client; state:string; verifier:string; nonce:string; csrf:string; expires:number};
export type GoogleAccount = {
  identity:string;
  connection?:Client & {email:string; refresh:string};
  links:ContactLink[];
  last?:{at:string; created:number; updated:number};
};
export type GoogleRow = {
  data:string; pending:string; preview_hash:string; preview_until:number; busy_until:number;
};
const scope='https://www.googleapis.com/auth/contacts';
const pendingCookie='kr_google_oauth';
async function storeAttempt(value:string) {
  (await cookies()).set(pendingCookie,value,{httpOnly:true,secure:new URL(appUrl()).protocol==='https:',
    sameSite:'strict',path:'/api/v1/google-contacts/finish',maxAge:value ? 600 : 0});
}
export const redirectUri=()=>new URL('/auth-google-kontakte',appUrl()).href;
export const digest=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
export const readRow=(subject:string)=>get<GoogleRow>('SELECT * FROM google_contacts WHERE subject=?',subject);

function key() {
  const value=process.env.SESSION_ENCRYPTION_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(value)) fail('Der Server ist für Google Kontakte noch nicht eingerichtet.',503);
  return Buffer.from(value,'hex');
}

async function seal(subject:string,kind:'pending'|'account',value:unknown) {
  const bytes=new TextEncoder().encode(JSON.stringify({subject,kind,value}));
  return new CompactEncrypt(bytes).setProtectedHeader({alg:'dir',enc:'A256GCM',typ:'kundenraum-google-v1'}).encrypt(key());
}
async function open<T>(subject:string,kind:'pending'|'account',ciphertext:string):Promise<T> {
  try {
    const {plaintext,protectedHeader}=await compactDecrypt(ciphertext,key(),{
      keyManagementAlgorithms:['dir'],contentEncryptionAlgorithms:['A256GCM'],
    });
    const data=JSON.parse(new TextDecoder().decode(plaintext));
    if (protectedHeader.typ!=='kundenraum-google-v1'||data.subject!==subject||data.kind!==kind) throw Error();
    return data.value;
  } catch {
    fail('Gespeicherte Google-Verbindung nicht lesbar. Bitte den Serverschlüssel prüfen.',503);
  }
}
export const saveAccount=(subject:string,value:GoogleAccount)=>seal(subject,'account',value);
export const readAccount=(subject:string,data:string)=>open<GoogleAccount>(subject,'account',data);

function provider(client:Client) {
  // Never use endpoints from an uploaded OAuth client file.
  const config=new oidc.Configuration({
    issuer:'https://accounts.google.com',
    authorization_endpoint:'https://accounts.google.com/o/oauth2/v2/auth',
    token_endpoint:'https://oauth2.googleapis.com/token',
  },client.client_id,client.client_secret);
  config.timeout=15;
  return config;
}

export async function connectGoogle(actor:Actor, raw:unknown, account?:GoogleAccount) {
  const body=z.object({client:credentials.optional()}).strict().parse(raw);
  const known=account?.connection;
  const client=body.client || (known && {client_id:known.client_id,client_secret:known.client_secret});
  if (!client) fail('Bitte die OAuth-Zugangsdaten einer Google-Webanwendung auswählen.');
  const url = new URL(redirectUri());
  if (url.protocol!=='https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
    fail('Für Google Kontakte braucht deine Kundenraum-Domain HTTPS.');
  }
  const state=oidc.randomState(), verifier=oidc.randomPKCECodeVerifier(), nonce=oidc.randomNonce();
  const pending:Pending={client,state,nonce,verifier,csrf:actor.csrf!,expires:Date.now()+600000};
  // A cancelled or abandoned login leaves no client credentials in the database.
  // Keep the sealed attempt in a short-lived HttpOnly cookie and claim its digest once.
  const sealed=await seal(actor.subject,'pending',pending);
  const result=await run(`INSERT INTO google_contacts(subject,pending) VALUES(?,?)
    ON CONFLICT(subject) DO UPDATE SET pending=excluded.pending,preview_hash='',preview_until=0
    WHERE google_contacts.busy_until<=?`,actor.subject,digest(sealed),Date.now());
  if (!result.changes) fail('Ein Abgleich läuft bereits.',409);
  const authorization=oidc.buildAuthorizationUrl(provider(client),{
    redirect_uri:url.href, scope:'openid email '+scope, access_type:'offline', prompt:'select_account consent',
    state, nonce, code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:'S256',
  });
  await storeAttempt(sealed);
  return {url:authorization.href};
}

export async function finishGoogle(actor:Actor,raw:unknown,row?:GoogleRow,previous?:GoogleAccount) {
  const {code,state}=z.object({code:z.string().min(1).max(4096),state:z.string().min(1).max(256)}).strict().parse(raw);
  const sealed=(await cookies()).get(pendingCookie)?.value;
  if (!sealed || !row?.pending || row.pending!==digest(sealed)) fail('Bitte die Verbindung erneut starten.',409);
  const pending=await open<Pending>(actor.subject,'pending',sealed);
  if (pending.state!==state || pending.csrf!==actor.csrf || pending.expires<Date.now()) {
    fail('Die Google-Anmeldung ist abgelaufen oder gehört zu einer anderen Sitzung.',403);
  }
  // Consume the attempt once before exchanging the authorization code.
  const taken=await run("UPDATE google_contacts SET pending='' WHERE subject=? AND pending=? AND busy_until<=?",
    actor.subject,row.pending,Date.now());
  if (!taken.changes) fail('Diese Anmeldung ist nicht mehr aktuell.',409);
  await storeAttempt('');
  const callback=new URL(redirectUri());
  callback.searchParams.set('code',code);
  callback.searchParams.set('state',state);
  const tokens=await oidc.authorizationCodeGrant(provider(pending.client),callback,{
    expectedState:state,expectedNonce:pending.nonce,pkceCodeVerifier:pending.verifier,
  }).catch(()=>fail('Google konnte die Anmeldung nicht bestätigen. Bitte Client-ID, Secret und Weiterleitungs-URI prüfen.',400));
  const claims=tokens.claims();
  if (!claims?.sub || typeof claims.email!=='string' || claims.email_verified!==true || !tokens.refresh_token ||
      (tokens.scope && !tokens.scope.split(' ').includes(scope))) {
    fail('Bitte die E-Mail-Adresse bestätigen und den Zugriff auf Google Kontakte erlauben.',403);
  }
  const identity=digest(claims.sub);
  const account:GoogleAccount=previous?.identity===identity ? previous : {identity,links:[]};
  account.connection={...pending.client,email:claims.email,refresh:tokens.refresh_token};
  const updated=await run(`UPDATE google_contacts SET data=?,preview_hash='',preview_until=0
    WHERE subject=? AND data=? AND pending='' AND busy_until<=?`,
    await saveAccount(actor.subject,account),actor.subject,row.data,Date.now());
  if (!updated.changes) fail('Die Verbindung wurde inzwischen geändert. Bitte erneut prüfen.',409);
  await audit(actor.subject,'google_contacts.connected','google',{});
  return {ok:true};
}

export async function googleAccess(connection:NonNullable<GoogleAccount['connection']>) {
  const result=await oidc.refreshTokenGrant(provider(connection),connection.refresh)
    .catch(()=>fail('Bitte dein Google-Konto erneut verbinden. Die Freigabe ist abgelaufen oder Google ist nicht erreichbar.',409));
  return result.access_token;
}
