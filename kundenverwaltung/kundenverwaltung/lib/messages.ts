import {dueTelegramSlots,localClock,nextTelegramRun} from './telegram-schedule';
import {cashierTelegramTick} from './cashier-telegram';
import {adminTelegramTarget,button,loadLink,ref,render,rights,usable,type Button} from './telegram-control';
export {adminTelegramTarget} from './telegram-control';
import {phoneForWhatsApp,countries} from './phone';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { all, audit, get, run,withBusinessLease, businessTransaction as transaction } from './db';
import { customer, everyCustomer } from './customers';
import { addDays, Customer, fail, today } from './domain';
export const settingsSchema = z.object({ version: z.number().int().positive(), default_country: z.string().refine(c=>countries.some(x=>x===c),'Ungültiges Standardland.').default('AT'), whatsapp_enabled: z.boolean(), telegram_enabled: z.boolean(),
    offsets: z.array(z.number().int().min(-365).max(365)).min(1).max(12).refine(v => new Set(v).size === v.length), upcoming_days: z.number().int().min(1).max(90), telegram_hour: z.number().int().min(0).max(23), telegram_minute:z.number().int().min(0).max(59).default(0),telegram_second_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null) }).strict();
export type Settings = z.infer<typeof settingsSchema> & {
    last_telegram_date: string | null;
};
export async function settings(): Promise<Settings> {
    const s = (await get<Record<string, unknown>>('SELECT * FROM integration_settings WHERE id=1'))!;
    return { version: Number(s.version), default_country: String(s.default_country), whatsapp_enabled: Boolean(s.whatsapp_enabled), telegram_enabled: Boolean(s.telegram_enabled), offsets: JSON.parse(String(s.offsets)), upcoming_days: Number(s.upcoming_days), telegram_hour: Number(s.telegram_hour),telegram_minute:Number(s.telegram_minute),telegram_second_time:s.telegram_second_time as string|null, last_telegram_date: s.last_telegram_date as string | null };
}
export async function saveSettings(input: unknown, actor: string) {
    const data = settingsSchema.parse(input);
    if(data.telegram_second_time===String(data.telegram_hour).padStart(2,'0')+':'+String(data.telegram_minute).padStart(2,'0'))fail('Die beiden Versandzeiten müssen verschieden sein.');
    return await transaction(async () => {
        if ((await settings()).version !== data.version)
            fail('Einstellungen wurden inzwischen geändert.', 409);
        await run('UPDATE integration_settings SET whatsapp_enabled=?,telegram_enabled=?,offsets=?,upcoming_days=?,telegram_hour=?,telegram_minute=?,telegram_second_time=?,default_country=?,version=version+1 WHERE id=1', data.whatsapp_enabled ? 1 : 0, data.telegram_enabled ? 1 : 0, JSON.stringify(data.offsets), data.upcoming_days, data.telegram_hour,data.telegram_minute,data.telegram_second_time, data.default_country);
        if (!data.telegram_enabled)
            await run("UPDATE deliveries SET status='cancelled',payment_message=NULL WHERE channel='telegram' AND notification_kind='cashier_payment' AND status='pending'");
        await audit(actor, 'integrations.update', '1', data);
        return await settings();
    });
}
export function whatsappConfigured(){return Boolean(process.env.WHATSAPP_TOKEN&&process.env.WHATSAPP_PHONE_ID&&process.env.WHATSAPP_TEMPLATE&&process.env.WHATSAPP_API_VERSION);}
export async function whatsappEligibility(c:Customer){
 const config=await settings();
 if(!config.whatsapp_enabled)return{eligible:false,reason:'Produktivversand ist ausgeschaltet.'};
 if(!whatsappConfigured())return{eligible:false,reason:'WhatsApp-Versandkonfiguration fehlt.'};
 if(!c.service_end)return{eligible:false,reason:'Serviceende fehlt.'};
 if(!c.consent||!c.consent_at||!c.consent_note)return{eligible:false,reason:'Dokumentierte Einwilligung fehlt.'};
 try{return{eligible:true,target:phoneForWhatsApp(c.phone,config.default_country)};}
 catch(e){return{eligible:false,reason:e instanceof Error?e.message:'Telefonnummer ist nicht eindeutig verarbeitbar.'};}
}
export async function notificationTarget(c:Customer,mode:'test'|'production',testNumber=process.env.WHATSAPP_TEST_NUMBER){
 const config=await settings();
 if(mode==='test'){if(!testNumber)fail('Feste Testnummer ist nicht konfiguriert.',503);return phoneForWhatsApp(testNumber,config.default_country);}
 if(!config.whatsapp_enabled||!c.consent||!c.consent_at||!c.consent_note)fail('Produktivversand oder Einwilligung fehlt.',409);
 return phoneForWhatsApp(c.phone,config.default_country);
}
export function messagePreview(c?: Customer) {
    const name = c?.name || 'Testkonto', end = c?.service_end || addDays(today(), 7), number = c?.customer_number || 'TEST01';
    return { name, service_end: end, customer_number: number, text: `Hallo ${name}, dein Servicekonto ${number} läuft am ${end.split('-').reverse().join('.')} ab. Bitte melde dich für eine Verlängerung.` };
}
type Transport = (url: string, init: RequestInit) => Promise<Response>;
export async function sendWhatsApp(id: number | null, mode: 'test' | 'production', offset = 0, actor = 'scheduler', transport: Transport = fetch, manual?: {batch_id:string;version:number;service_end:string}) {
    const initial = id === null ? undefined : await customer(id);
    if (mode === 'production' && !initial?.service_end)
        fail('Serviceende fehlt.');
    const preview = messagePreview(mode === 'test' ? undefined : initial);
    const target = await notificationTarget(initial || {} as Customer, mode);
    const token = process.env.WHATSAPP_TOKEN, sender = process.env.WHATSAPP_PHONE_ID, template = process.env.WHATSAPP_TEMPLATE;
    if (!token || !sender || !template || !process.env.WHATSAPP_API_VERSION)
        fail('WhatsApp-Zugangsdaten und freigegebene Vorlage fehlen.', 503);
    if(manual && (initial?.version!==manual.version||initial?.service_end!==manual.service_end))fail('Datensatz wurde seit der Vorschau geändert.',409);
    const key = mode === 'test' ? 'wa:test:' + randomUUID() : manual ? `wa:manual:${manual.batch_id}:${id}:${initial!.service_end}` : `wa:${id}:${initial!.service_end}:${offset}`;
    const claimed = await transaction(async () => {
        if (await get('SELECT id FROM deliveries WHERE dedupe_key=?', key))
            return false;
        await run('INSERT INTO deliveries(channel,dedupe_key,customer_id,service_end,offset_days,mode,status) VALUES(?,?,?,?,?,?,?)', 'whatsapp', key, id, preview.service_end, offset, mode, 'processing');
        await audit(actor, 'whatsapp.claim', key, { mode, customer_id: id });
        return true;
    });
    if (!claimed)
        return { status: 'skipped' };
    try {
        // Final gate directly before the outbound request, using current persisted data.
        if (mode === 'production') {
            const current = await customer(id!);
            if (await notificationTarget(current, mode) !== target || current.service_end !== initial!.service_end || current.version !== initial!.version || (!manual && addDays(current.service_end!, offset) !== today())) {
                await run("UPDATE deliveries SET status='cancelled' WHERE dedupe_key=?", key);
                return { status: 'cancelled' };
            }
        }
        const response = await transport(`https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION}/${encodeURIComponent(sender)}/messages`, {
            method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
            body: JSON.stringify({ messaging_product: 'whatsapp', to: target.replace('+', ''), type: 'template', template: { name: template, language: { code: process.env.WHATSAPP_LANGUAGE || 'de' }, components: [{ type: 'body', parameters: [preview.name, preview.customer_number, preview.service_end.split('-').reverse().join('.')].map(text => ({ type: 'text', text })) }] } }),
        });
        if (!response.ok) {
            await run("UPDATE deliveries SET status='failed' WHERE dedupe_key=?", key);
            await audit(actor, 'whatsapp.failed', key, { http_status: response.status });
            return { status: 'failed' };
        }
        const data = await response.json();
        const providerId = data.messages?.[0]?.id;
        await run('UPDATE deliveries SET status=?,provider_id=? WHERE dedupe_key=?', providerId ? 'accepted' : 'unknown', providerId || null, key);
        await audit(actor, 'whatsapp.result', key, { status: providerId ? 'accepted' : 'unknown' });
        return { status: providerId ? 'accepted' : 'unknown' };
    }
    catch {
        await run("UPDATE deliveries SET status='unknown' WHERE dedupe_key=?", key);
        await audit(actor, 'whatsapp.unknown', key, {});
        return { status: 'unknown' };
    }
}
async function telegramContent(now:string) {
    const s = await settings(), customers = await everyCustomer();
    const groups = [
        ['📅 Läuft demnächst ab', customers.filter(c => c.service_end && c.service_end > now && c.service_end <= addDays(now, s.upcoming_days))],
        ['⏰ Läuft heute ab', customers.filter(c => c.service_end === now)],
        ['🔴 Abgelaufen', customers.filter(c => c.service_end && c.service_end < now)],
    ] as [
        string,
        Customer[]
    ][];
    const text=`Kundenraum · ${now.split('-').reverse().join('.')}\n\n` + groups.filter(([,rows])=>rows.length).map(([label, rows]) => label + ` (${rows.length})\n` + (rows.map(c => `${c.customer_number} · ${c.name} · ${c.provider || 'zu ergänzen'} · ${c.service_end!.split('-').reverse().join('.')}`).join('\n') || 'Keine Konten')).join('\n\n');
    return {text,quick:[...groups[1][1],...groups[0][1],...groups[2][1]].slice(0,3)};
}
export async function telegramPreview(now = today()) {
    return (await telegramContent(now)).text;
}
function chunks(text: string, length = 3500) {
    const lines = text.split('\n'), result: string[] = [];
    let current = '';
    for (const line of lines) {
        if (current.length + line.length + 1 > length) {
            result.push(current);
            current = '';
        }
        current += line + '\n';
    }
    if (current)
        result.push(current);
    return result;
}
async function dailyButtons(target:TelegramTarget,quick:Customer[]){
    const link=await loadLink();
    if(!link||link.state!=='active'||!usable(link,target))return;
    const flags=rights(link);
    const rows:Button[][]=[];
    if(flags.search) {
        for(const c of quick){
            const key=ref(c);
            const row=[button('👤 '+c.customer_number,{kind:'view',ref:key})];
            if(flags.renew)for(const months of [6,12])row.push(button('+'+months+' M',{kind:'renew',ref:key,months}));
            rows.push(row);
        }
        rows.push([button('Heute',{kind:'list',list:'today'}),button('Demnächst',{kind:'list',list:'upcoming'}),button('Abgelaufen',{kind:'list',list:'expired'})]);
    }
    rows.push([button('Menü',{kind:'menu'})]);
    return (await render(link,{text:'',daily:true,rows})).reply_markup;
}
type TelegramTarget = NonNullable<ReturnType<typeof adminTelegramTarget>>;
async function postTelegram(target: TelegramTarget, text: string, transport: Transport, html = false, reply_markup?:unknown) {
    const response = await transport(`https://api.telegram.org/bot${target.token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ chat_id: target.chat, text, reply_markup, disable_web_page_preview: true, ...(html ? {parse_mode: 'HTML'} : {}) })
    });
    const body = await response.json();
    return response.ok && body.ok === true;
}
export async function sendTelegram(test = false, actor = 'scheduler', transport: Transport = fetch, slot='1', reference=new Date()) {
    const target = adminTelegramTarget();
    if (!target)
        fail('Telegram benötigt Bot-Token und private positive Chat-ID.', 503);
    const key = test ? 'tg:test:' + randomUUID() : 'tg:' + today(reference)+':'+slot;
    const {text,quick} = test ? {text:'Kundenraum · Testnachricht\nDie interne Benachrichtigung ist eingerichtet.',quick:[]} : await telegramContent(today(reference));
    const claimed = await transaction(async () => {
        if (!test && !(await settings()).telegram_enabled)
            return false;
        if (await get('SELECT id FROM deliveries WHERE dedupe_key=?', key))
            return false;
        await run('INSERT INTO deliveries(channel,dedupe_key,mode,status) VALUES(?,?,?,?)', 'telegram', key, test ? 'test' : 'production', 'processing');
        return true;
    });
    if (!claimed)
        return { status: 'skipped' };
    try {
        // A missing control configuration must not interrupt existing daily deliveries.
        const markup=test?undefined:await transaction(()=>dailyButtons(target,quick)).catch(()=>undefined);
        const parts=chunks(text);
        for (const [index,chunk] of parts.entries()) {
            if (!test && !(await settings()).telegram_enabled) {
                await run("UPDATE deliveries SET status='cancelled' WHERE dedupe_key=?", key);
                return { status: 'cancelled' };
            }
            if (!await postTelegram(target, chunk, transport,false,index===parts.length-1?markup:undefined))
                throw new Error('telegram');
        }
        await run("UPDATE deliveries SET status='accepted' WHERE dedupe_key=?", key);
        if (!test)
            await run('UPDATE integration_settings SET last_telegram_date=? WHERE id=1', today());
        await audit(actor, 'telegram.sent', key, { test });
        return { status: 'accepted' };
    }
    catch {
        await run("UPDATE deliveries SET status='unknown' WHERE dedupe_key=?", key);
        await audit(actor, 'telegram.unknown', key, {});
        return { status: 'unknown' };
    }
}
export function paymentMessage(c: Pick<Customer,'name'|'mac_address'|'mac_mode'>, paidAt: Date) {
    const {date,time} = localClock(paidAt);
    const escape = (s: string) => s.replace(/\s+/g,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    return [
        '✅ <b>Zahlung bestätigt</b>', '',
        `Kunde: <b>${escape(c.name)}</b>`,
        `${c.mac_mode === 'identifier' ? 'Kennung' : 'MAC-Adresse'}: <code>${escape(c.mac_address || 'Nicht hinterlegt')}</code>`,
        `Bezahlt am ${date.split('-').reverse().join('.')} um ${time} Uhr`
    ].join('\n');
}

// Persist the snapshot in the same transaction as the cashier's status change.
export async function queueCashierPayment(c: Customer) {
    if (!(await settings()).telegram_enabled) return;
    const key = `tg:cashier_payment:${c.id}:${c.period_id}:${c.version}`;
    const paidAt = new Date();
    const message = adminTelegramTarget() ? paymentMessage(c, paidAt) : null;
    await run(`INSERT INTO deliveries(channel,notification_kind,dedupe_key,customer_id,mode,at,status,payment_message)
        VALUES('telegram','cashier_payment',?,?,'production',?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`,
        key, c.id, paidAt.toISOString(), message ? 'pending' : 'failed', message);
}

export async function dispatchCashierPayments(transport: Transport = fetch) {
    return withBusinessLease(async () => {
        const jobs = await all<{dedupe_key:string;payment_message:string|null}>(`
            SELECT dedupe_key,payment_message FROM deliveries
            WHERE channel='telegram' AND notification_kind='cashier_payment' AND status='pending'
            ORDER BY id LIMIT 100`);
        for (const {dedupe_key:key, payment_message:message} of jobs) {
            // Only the winner of the claim sends. A crash after this point has an unknown outcome.
            const claim = await run("UPDATE deliveries SET status='processing',payment_message=NULL WHERE dedupe_key=? AND status='pending'", key);
            if (!claim.changes) continue;
            const target = adminTelegramTarget();
            let status = 'failed';
            if (!(await settings()).telegram_enabled) status = 'cancelled';
            else if (target && message) {
                try { status = await postTelegram(target, message, transport, true) ? 'accepted' : 'failed'; }
                catch { status = 'unknown'; }
            }
            await run('UPDATE deliveries SET status=? WHERE dedupe_key=?', status, key);
            await audit('telegram','telegram.cashier_payment',key,{status});
        }
    });
}

async function schedulerTickUnlocked() {
    // A crashed request is never automatically retried: the provider may already have accepted it.
    await run("UPDATE deliveries SET status='unknown' WHERE status='processing' AND at < ?",new Date(Date.now()-300000).toISOString());
    try { await dispatchCashierPayments(); } catch { await audit('scheduler','telegram.payment_dispatch_error','worker',{}); }
    try{await cashierTelegramTick();}catch{await audit('scheduler','cashier_telegram.configuration','worker',{status:'not_sent'});}
    const s = await settings();
    if (s.whatsapp_enabled)
        for (const c of await everyCustomer()) {
            if (!c.service_end || !c.consent || !c.consent_at || !c.phone)
                continue;
            for (const offset of s.offsets)
                if (addDays(c.service_end, offset) === today()) {
                    try {
                        await sendWhatsApp(c.id, 'production', offset);
                    }
                    catch {
                        await audit('scheduler', 'whatsapp.configuration', String(c.id), { status: 'not_sent' });
                    }
                }
        }
    if(s.telegram_enabled)for(const slot of dueTelegramSlots(s))await sendTelegram(false,'scheduler',fetch,slot.id);
}
export const deliveryLog = async () => await all('SELECT id,channel,dedupe_key,customer_id,service_end,offset_days,mode,status,provider_id,at,recipient_subject,notification_kind FROM deliveries ORDER BY id DESC LIMIT 200');

export async function nextTelegramExecution(){const s=await settings();if(!s.telegram_enabled)return null;const claims=await all<{dedupe_key:string}>("SELECT dedupe_key FROM deliveries WHERE channel='telegram' AND mode='production' AND notification_kind IS NULL");return nextTelegramRun(s,new Set(claims.map(c=>c.dedupe_key)));}

export async function schedulerTick(){return withBusinessLease(()=>schedulerTickUnlocked());}
