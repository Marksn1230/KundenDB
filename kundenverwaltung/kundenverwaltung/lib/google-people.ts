import {z} from 'zod';
import {AppError, fail} from './domain';
import {storedPhone} from './phone';
import type {customerContacts} from './contact-export';

type LocalContacts = ReturnType<typeof customerContacts>;
type Contact = LocalContacts['contacts'][number];
export type ContactLink = Contact & {resourceName:string};
type Change = ContactLink & {source:{type:string; id:string; etag:string}};

const source = z.object({type:z.string(),id:z.string().optional(),etag:z.string().optional()});
const person = z.object({
  resourceName:z.string().regex(/^people\/[a-zA-Z0-9._-]+$/),
  metadata:z.object({sources:z.array(source).optional()}).optional(),
  names:z.array(z.object({givenName:z.string().optional(), displayName:z.string().optional()})).optional(),
  phoneNumbers:z.array(z.object({value:z.string(),canonicalForm:z.string().optional()})).optional(),
});
type Person = z.infer<typeof person>;
const page = z.object({connections:z.array(person).optional(),nextPageToken:z.string().optional(),totalPeople:z.number().optional()});
const response = z.object({person:person.optional(),status:z.object({code:z.number().optional()}).optional(),httpStatusCode:z.number().optional()});
const fields = 'metadata,names,phoneNumbers';
const sources = ['READ_SOURCE_TYPE_CONTACT'];

export async function listGoogleContacts(token:string) {
  const people:Person[] = [];
  const query = new URLSearchParams({personFields:fields,sources:sources[0],pageSize:'1000'});
  const seen = new Set<string>();
  let total:number|undefined;
  do {
    const result = page.safeParse(await request(token,'people/me/connections?'+query));
    if (!result.success) fail('Google hat ein ungültiges Kontaktverzeichnis geliefert.',502);
    const {connections,nextPageToken,totalPeople} = result.data;
    total ??= totalPeople;
    people.push(...(connections || []));
    if (!nextPageToken) break;
    if (seen.has(nextPageToken)) fail('Google hat die Kontaktliste nicht vollständig geliefert.',502);
    seen.add(nextPageToken);
    query.set('pageToken',nextPageToken);
  } while (true);
  if (total !== undefined && people.length < total) fail('Die Liste von Google ist unvollständig. Bitte erneut prüfen.',502);
  return people;
}

function numbers(person:Person,country:string) {
  return (person.phoneNumbers || []).map(p=>storedPhone(p.canonicalForm || p.value,country));
}

// The local links contain only contacts created by this administrator for this Google account.
// Matching an arbitrary contact by phone number never grants permission to edit it.
export function planContacts(local:LocalContacts, people:Person[], links:ContactLink[], country:string) {
  const byResource = new Map(people.map(person=>[person.resourceName,person]));
  const collisions = new Map<string,Set<string>>();
  for (const p of people) for (const phone of numbers(p,country)) {
    const ids = collisions.get(phone) || new Set<string>();
    ids.add(p.resourceName);
    collisions.set(phone,ids);
  }
  const byPhone = new Map(links.map(link=>[link.phone,link]));
  const byNumber = new Map(links.flatMap(link=>link.numbers.map(number=>[number,link] as const)));
  const desired = new Set(local.contacts.map(c=>c.phone));
  const used = new Set<string>();
  const create:Contact[] = [], update:Change[] = [];
  let unchanged = 0, protectedCount = 0;
  for (const contact of local.contacts) {
    const matches = collisions.get(contact.phone);
    // A changed phone can inherit the old entry only if no other account still needs that phone.
    const previous = new Set(contact.numbers.map(n=>byNumber.get(n)).filter(link=>link && !desired.has(link.phone)));
    const link = byPhone.get(contact.phone) || (previous.size === 1 ? [...previous][0] : undefined);
    if (!link) {
      if (matches?.size || previous.size) protectedCount++;
      else create.push(contact);
      continue;
    }
    const p = byResource.get(link.resourceName);
    const source = p?.metadata?.sources?.[0];
    const phones = p && numbers(p,country);
    const name = p?.names?.[0];
    const alreadyUsed = used.has(link.resourceName);
    used.add(link.resourceName);
    if (!p || alreadyUsed || !contact.numbers.some(n=>link.numbers.includes(n)) ||
        (matches && (matches.size!==1 || !matches.has(link.resourceName))) ||
        p.metadata?.sources?.length!==1 || source?.type!=='CONTACT' || !source.id || !source.etag ||
        phones?.length!==1 || phones[0]!==link.phone || p.names?.length!==1 ||
        (name?.displayName || name?.givenName)!==link.name) {
      protectedCount++;
      continue;
    }
    if (contact.name===link.name && contact.phone===link.phone) unchanged++;
    else update.push({...contact,resourceName:link.resourceName,source:{type:'CONTACT',id:source.id,etag:source.etag}});
  }
  return {create,update,counts:{...local.counts,create:create.length,update:update.length,unchanged,
    protected:protectedCount,retained:links.filter(link=>!used.has(link.resourceName)).length}};
}

async function request(token:string, path:string, data?:unknown):Promise<unknown> {
  try {
    const result = await fetch('https://people.googleapis.com/v1/'+path,{
      method:data ? 'POST' : 'GET', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+token,...(data ? {'Content-Type':'application/json'} : {})},
      body:data ? JSON.stringify(data) : undefined,
    });
    if (result.status===403) fail('Bitte die People API aktivieren und Google den Zugriff auf Kontakte erlauben.',403);
    if (result.status===401) fail('Bitte das Google-Konto erneut verbinden.',409);
    if (result.status===429) fail('Google hat das Anfragelimit erreicht. Bitte später erneut prüfen.',429);
    if (!result.ok) fail('Google hat die Anfrage abgelehnt. Bitte die Kontakte erneut prüfen.',502);
    return await result.json();
  } catch (e) {
    if (e instanceof AppError) throw e;
    fail('Google Kontakte ist nicht erreichbar. Bitte später erneut prüfen.',502);
  }
}

function details(contact:Contact) {
  return {names:[{givenName:contact.name}], phoneNumbers:[{type:'mobile',value:contact.phone}]};
}

// Send mutations in order. Never retry a create automatically after an unclear network result.
export async function applyContacts(token:string, plan:ReturnType<typeof planContacts>, save:(links:ContactLink[])=>Promise<void>) {
  for (const action of ['update','create'] as const) {
    for (let i=0; i<plan[action].length; i+=200) {
      const batch = plan[action].slice(i,i+200);
      const common = {readMask:fields,sources};
      let results:z.infer<typeof response>[];
      if (action==='create') {
        const data = await request(token,'people:batchCreateContacts',{
          ...common, contacts:batch.map(c=>({contactPerson:details(c)})),
        });
        results=z.object({createdPeople:z.array(response)}).parse(data).createdPeople;
      } else {
        const contacts = Object.fromEntries(plan.update.slice(i,i+200).map(c=>[
          c.resourceName,{resourceName:c.resourceName,metadata:{sources:[c.source]},...details(c)},
        ]));
        const data = await request(token,'people:batchUpdateContacts',{...common,updateMask:'names,phoneNumbers',contacts});
        results=Object.values(z.object({updateResult:z.record(z.string(),response)}).parse(data).updateResult);
      }

      // Google may return a different order or only a subset. Never guess which contact was created.
      const expected = new Map(batch.map(c=>[c.phone,c]));
      const confirmed:ContactLink[] = [];
      for (const result of results) {
        const p = result.person;
        if (!p || result.status?.code || (result.httpStatusCode && result.httpStatusCode >= 400)) continue;
        const phone=p.phoneNumbers?.[0]?.canonicalForm || p.phoneNumbers?.[0]?.value;
        const item=phone && expected.get(phone);
        if (!item || ('resourceName' in item && item.resourceName !== p.resourceName)) continue;
        confirmed.push({resourceName:p.resourceName,phone:item.phone,name:item.name,numbers:item.numbers});
        expected.delete(item.phone);
      }
      if (confirmed.length) await save(confirmed);
      if (expected.size) fail('Google hat nur einen Teil des Abgleichs bestätigt. Bitte später erneut prüfen.',502);
    }
  }
}
