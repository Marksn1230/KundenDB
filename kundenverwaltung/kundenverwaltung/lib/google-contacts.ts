import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {type Actor,rateLimit} from './auth';
import {all,audit,get,run,withBusinessLease} from './db';
import {AppError,fail} from './domain';
import {input,json} from './http';
import {customerContacts,type ContactRow} from './contact-export';
import {applyContacts,listGoogleContacts,planContacts} from './google-people';
import {connectGoogle,digest,finishGoogle,googleAccess,readAccount,readRow,redirectUri,saveAccount} from './google-contact-auth';

const stale='Die Vorschau ist nicht mehr aktuell. Bitte die Kontakte erneut prüfen.';
const busy='Ein Abgleich läuft bereits. Bitte später erneut prüfen.';
const confirm=z.object({confirm:z.literal(true)}).strict();
const lease=120000;

export async function googleContacts(request:Request,path:string[],actor:Actor) {
  if (actor.role!=='admin'||!actor.csrf||request.headers.has('authorization')) {
    fail('Google Kontakte ist nur in deiner Administratorsitzung verfügbar.',403);
  }
  const owner=actor.subject;
  const row=await readRow(owner);
  const account=row?.data ? await readAccount(owner,row.data) : undefined;
  const connection=account?.connection;
  if (path.length===1 && request.method==='GET') {
    // No outgoing request when opening the UI, logging in or checking local status.
    return json({email:connection?.email||null,redirectUri:redirectUri(),last:connection && account?.last || null});
  }
  if (path.length!==2 || request.method!=='POST') fail('Unbekannte Aktion.',404);
  const action=z.enum(['connect','finish','disconnect','preview','sync']).parse(path[1]);
  await rateLimit('google-contacts:'+owner+':'+action,20);
  if (row && row.busy_until>Date.now()) fail(busy,409);
  const body=await input(request);
  if (action==='connect') return json(await connectGoogle(actor,body,account));
  if (action==='finish') return json(await finishGoogle(actor,body,row,account));
  if (!row || !account || !connection) fail('Bitte zuerst dein Google-Konto verbinden.',409);
  if (action==='disconnect') {
    confirm.parse(body);
    // Retain only the encrypted mapping, so reconnecting the same account does not make duplicates.
    delete account.connection;
    const update=await run(`UPDATE google_contacts SET data=?,pending='',preview_hash='',preview_until=0
      WHERE subject=? AND data=? AND busy_until<=?`,await saveAccount(owner,account),owner,row.data,Date.now());
    if (!update.changes) fail(busy,409);
    await audit(owner,'google_contacts.disconnected','google',{});
    return json({ok:true});
  }
  const preview=action==='preview';
  const id=preview ? randomUUID() : confirm.extend({id:z.string().uuid()}).parse(body).id;
  if (preview) z.object({}).strict().parse(body);
  else if (!row.preview_hash || row.preview_until<Date.now()) fail(stale,409);
  const token=await googleAccess(connection);
  const people=await listGoogleContacts(token);
  // Re-read local data after acquiring the business lease for a write. No
  // customer edit or restore can overtake the final check on PostgreSQL.
  const snapshot=async()=>{
    const config=await get<{default_country:string}>('SELECT default_country FROM integration_settings WHERE id=1');
    const country=config?.default_country||'AT';
    const rows=await all<ContactRow>('SELECT customer_number, mac_address, mac_mode, phone FROM customers ORDER BY customer_number');
    const plan=planContacts(customerContacts(rows,country),people,account.links,country);
    return {plan,fingerprint:digest([actor.csrf,id,account.identity,plan])};
  };
  if (preview) {
    const {plan,fingerprint}=await snapshot();
    const updated=await run('UPDATE google_contacts SET preview_hash=?,preview_until=? WHERE subject=? AND data=? AND busy_until<=?',
      fingerprint,Date.now()+300000,owner,row.data,Date.now());
    if (!updated.changes) fail(stale,409);
    const changes=[
      ...plan.create.map(({name,phone})=>({action:'create',name,phone})),
      ...plan.update.map(({name,phone})=>({action:'update',name,phone})),
    ];
    return json({id,counts:plan.counts,changes});
  }
  return withBusinessLease(async()=>{
    const {plan,fingerprint}=await snapshot();
    if (fingerprint!==row.preview_hash || (!plan.create.length && !plan.update.length)) fail(stale,409);

    // A single, session-bound confirmation can only claim the matching preview once.
    const claim=await run(`UPDATE google_contacts SET busy_until=?,preview_hash='',preview_until=0
      WHERE subject=? AND data=? AND preview_hash=? AND preview_until>=? AND busy_until<=?`,
      Date.now()+lease,owner,row.data,fingerprint,Date.now(),Date.now());
    if (!claim.changes) fail(stale,409);
    const links=new Map(account.links.map(link=>[link.resourceName,link]));
    let current=row.data, created=0, updated=0;
    const persist=async()=>{
      const next=await saveAccount(owner,account);
      const result=await run('UPDATE google_contacts SET data=?,busy_until=? WHERE subject=? AND data=?',
        next,Date.now()+lease,owner,current);
      if (!result.changes) fail(stale,409);
      current=next;
    };
    try {
      await applyContacts(token,plan,async batch=>{
        for (const contact of batch) {
          if (links.has(contact.resourceName)) updated++;
          else created++;
          links.set(contact.resourceName,contact);
        }
        account.links=[...links.values()];
        await persist();
      });
      account.last={at:new Date().toISOString(),created,updated};
      await persist();
      await audit(owner,'google_contacts.sync','google',{created,updated});
      return json(account.last);
    } catch (error) {
      await audit(owner,'google_contacts.incomplete','google',{created,updated});
      const message=error instanceof AppError ? error.message : 'Google hat das Ergebnis nicht vollständig bestätigt.';
      fail(message+' Bitte vor einem neuen Abgleich die Google-Kontakte prüfen.',502);
    } finally {
      await run('UPDATE google_contacts SET busy_until=0 WHERE subject=? AND data=?',owner,current);
    }
  });
}
