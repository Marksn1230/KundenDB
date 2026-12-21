import {z} from 'zod';
import {type Actor,appUrl,rateLimit,requireFreshAdmin} from './auth';
import {audit,businessTransaction as transaction,run} from './db';
import {fail} from './domain';
import {json,input} from './http';
import {adminTelegramTarget,button,defaults,disconnect,fingerprint,lifetime,loadLink,
  permissions,render,rights,sendScreen,usable,type Transport} from './telegram-control';

const command=z.object({
  action:z.enum(['pair','disconnect','save','grant','lock','test']),
  version:z.number().int().nonnegative(),
  permissions:permissions.optional(),
}).strict();

async function status(actor:Actor) {
  const link=await loadLink(),target=adminTelegramTarget();
  const valid=link&&target&&usable(link,target);
  return json({
    configured:!!target,chat:target?'••••'+target.chat.slice(-4):null,
    state:link?(valid?link.state:'invalid'):'off',version:link?.version||0,
    own:link?.owner===actor.subject,owner:link?.name||null,
    permissions:link?rights(link):defaults,
    expires:link?.state==='pending'?link.started+lifetime:null,
    writeUntil:link?.write_until||0,problem:link?.problem||null,lastPoll:link?.last_poll||0,
    fresh:!!actor.authenticated_at&&Date.now()-actor.authenticated_at<=300000,
  });
}
export async function telegramSettings(request:Request,actor:Actor,transport:Transport=fetch) {
  if (actor.role!=='admin'||!actor.csrf||request.headers.has('authorization')) fail('Persönliche Administratorsitzung erforderlich.',403);
  if (request.method==='GET') return status(actor);
  if (request.method!=='POST') fail('Unbekannte Aktion.',404);
  const {action,version,permissions:options}=command.parse(await input(request));
  await rateLimit('telegram-control:'+actor.subject+':'+action,action==='pair'||action==='test'?5:20);
  if (action==='pair'||action==='grant'||action==='save') requireFreshAdmin(actor,'die Telegram-Freigabe');
  const target=adminTelegramTarget();
  const outbound=await transaction(async()=>{
    const link=await loadLink();
    if ((link?.version||0)!==version) fail('Die Einstellungen wurden geändert. Bitte neu laden.',409);
    if (action==='disconnect') {
      if (link) await disconnect(actor.subject);
      return;
    }
    if (!target) fail('Bitte den Hauptbot und eine private Chat-ID einrichten.',409);
    if (action==='pair') {
      if (link&&usable(link,target)) fail('Bitte zuerst die bestehende Verbindung trennen.',409);
      if (link) await disconnect(actor.subject);
      const started=Date.now();
      await run(`INSERT INTO telegram_control(id,version,owner,binding,origin,state,permissions,started)
        VALUES(1,?,?,?,?,?,?,?)`,started,actor.subject,fingerprint(target),new URL(appUrl()).origin,
        'pending',JSON.stringify(defaults),started);
      const pending=(await loadLink())!;
      await audit(actor.subject,'telegram.control.pair_request','telegram',{});
      return render(pending,{text:`🔐 Kundenraum · Verknüpfung\n\n${actor.name} möchte diesen privaten Chat für die Kundenverwaltung verwenden. Bestätige nur, wenn du selbst die Anfrage gestartet hast. Gültig für 5 Minuten.`,
        rows:[[button('Verknüpfung bestätigen',{kind:'pair'})],[button('Ablehnen',{kind:'stop'})]]});
    }
    if (!link||link.state!=='active'||link.owner!==actor.subject||!usable(link,target)) fail('Bitte zuerst den eigenen Telegram-Chat verknüpfen.',403);
    if (action==='test') {
      await audit(actor.subject,'telegram.control.test','telegram',{});
      return render(link,{text:'✅ Kundenraum · Die Verbindung zum Hauptbot funktioniert.',rows:[[button('Menü öffnen',{kind:'menu'})]]});
    }
    if (action==='save') {
      const flags=permissions.parse(options);
      if (!flags.search&&(flags.renew||flags.payment)) fail('Für Verlängerungen und Zahlungen bitte auch die Suche erlauben.');
      await run('DELETE FROM telegram_actions');
      await run('UPDATE telegram_control SET permissions=?,write_until=0,version=version+1,origin=? WHERE id=1',
        JSON.stringify(flags),new URL(appUrl()).origin);
    } else {
      if (action==='grant'&&!rights(link).timed) fail('Die zeitliche Begrenzung ist ausgeschaltet.',409);
      await run('UPDATE telegram_control SET write_until=?,version=version+1 WHERE id=1',action==='grant'?Date.now()+900000:0);
      if (action==='lock') await run('DELETE FROM telegram_actions');
    }
    await audit(actor.subject,'telegram.control.'+action,'telegram',action==='save'?options:{});
  });
  if (outbound&&target) {
    try {await sendScreen(target,outbound,transport);}
    catch {
      if (action==='pair') await transaction(async()=>{
        const current=await loadLink();
        if (current?.state==='pending'&&current.owner===actor.subject) await disconnect(actor.subject);
      });
      fail('Telegram war nicht erreichbar. Bitte Hauptbot, privaten Chat und /start prüfen.',502);
    }
  }
  return status(actor);
}
