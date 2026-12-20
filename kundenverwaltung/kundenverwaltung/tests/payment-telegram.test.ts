import {before, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {all,get,run,transaction} from '../lib/db';
import {cashierPayment} from '../lib/cashiers';
import {createCustomer,customer,setPayment,updateCustomer} from '../lib/customers';
import {saveCashierTelegramSettings} from '../lib/cashier-telegram';
import {deliveryLog,dispatchCashierPayments,paymentMessage,saveSettings,schedulerTick,settings} from '../lib/messages';
import {prepareRestoredDelivery} from '../lib/restored-delivery';

const cashier = {subject:'k1',role:'cashier' as const,name:'Anna',username:'anna'};
const adminToken = '111111:admin_bot_fixture_only';
const create = (name:string) => createCustomer({
    name, mac_address:'02:10:20:30:40:50', cashier_subject:cashier.subject, payment_status:'Unbezahlt'
},'admin',true);
const pay = (c:Awaited<ReturnType<typeof create>>) => cashierPayment(cashier,c.id,c.period_id,c.version);
const jobs = () => all("SELECT * FROM deliveries WHERE notification_kind='cashier_payment' ORDER BY id");
async function enable(enabled:boolean) {
    const {last_telegram_date,...s} = await settings();
    void last_telegram_date;
    await saveSettings({...s,telegram_enabled:enabled},'admin');
}
before(async () => {
    delete process.env.DATABASE_URL;
    process.env.DATABASE_PATH = path.join(mkdtempSync(path.join(tmpdir(),'kundenraum-payment-')),'db.sqlite');
    process.env.SESSION_ENCRYPTION_KEY = 'ab'.repeat(32);
    process.env.TELEGRAM_BOT_TOKEN = adminToken;
    process.env.TELEGRAM_CHAT_ID = '12345';
    await run("INSERT INTO principals(subject,username,name,role) VALUES('k1','anna','Anna','cashier')");
});

test('Zahlungszeit in Wien, Kennung und sicher formatierter Name', () => {
    const text = paymentMessage({name:'Anna & <B>\nBeispiel',mac_mode:'identifier',mac_address:'Konto.1'},new Date('2026-07-14T22:09:00Z'));
    assert.equal(text,'✅ <b>Zahlung bestätigt</b>\n\nKunde: <b>Anna &amp; &lt;B&gt; Beispiel</b>\nKennung: <code>Konto.1</code>\nBezahlt am 15.07.2026 um 00:09 Uhr');
});

test('Kein Versand bei deaktiviertem Telegram, administrativer Zahlung, Fehler oder Rollback', async () => {
    await pay(await create('Ausgeschaltet'));
    await enable(true);
    const c = await create('Storno');
    await assert.rejects(() => cashierPayment({...cashier,subject:'fremd'},c.id,c.period_id,c.version),/nicht zugewiesen/);
    await assert.rejects(() => pay({...c,version:c.version+1}),/inzwischen/);
    await assert.rejects(() => transaction(async () => { await pay(c); throw Error('Rollback'); }),/Rollback/);
    assert.equal((await customer(c.id)).payment_status,'Unbezahlt');
    await transaction(() => setPayment(c.id,c.period_id,'Bezahlt',c.version,'admin'));
    assert.equal((await jobs()).length,0);
});

test('Parallele Klicks und Worker senden einmal über den normalen Bot mit Stammdaten zum Zahlungszeitpunkt', async () => {
    const c = await create('Max & Eva');
    const [paid] = await Promise.all([pay(c),pay(c)]);
    await updateCustomer(c.id,{name:'Später',mac_address:'02:10:20:30:40:51'},paid.version,'admin');
    const queued = await jobs();
    assert.equal(queued.length,1);
    assert.equal(queued[0].status,'pending');
    assert.equal(queued[0].channel,'telegram');
    assert.ok(!JSON.stringify(await deliveryLog()).includes('Max'));
    const sent:{url:string;chat_id:string;text:string;parse_mode:string}[] = [];
    const send = async (url:string,init:RequestInit) => {
        sent.push({url,...JSON.parse(String(init.body))});
        return Response.json({ok:true});
    };
    await Promise.all([dispatchCashierPayments(send),dispatchCashierPayments(send)]);
    assert.equal(sent.length,1);
    assert.equal(sent[0].url,'https://api.telegram.org/bot'+adminToken+'/sendMessage');
    assert.equal(sent[0].chat_id,'12345');
    assert.equal(sent[0].parse_mode,'HTML');
    assert.equal(sent[0].text,paymentMessage(c,new Date(String(queued[0].at))));
    assert.match(sent[0].text,/MAC-Adresse: <code>02:10:20:30:40:50/);
    assert.equal((await jobs())[0].payment_message,null);
    assert.equal((await jobs())[0].status,'accepted');
    assert.equal((await settings()).last_telegram_date,null);
});

test('Kein Nachversand nach Abschaltung, ungültigem Chat, unklarer Zustellung oder Restore',async () => {
    await pay(await create('Abgeschaltet'));
    const restored = (await jobs()).at(-1)!;
    prepareRestoredDelivery(restored);
    assert.equal(restored.status,'cancelled');
    assert.equal(restored.payment_message,null);
    await enable(false);
    await enable(true);
    process.env.TELEGRAM_CHAT_ID = '-123';
    await pay(await create('Keine Gruppe'));
    process.env.TELEGRAM_CHAT_ID = '12345';
    const paid = await pay(await create('Netzausfall'));
    let attempts = 0;
    const transport = async () => { attempts++;throw Error('timeout '+adminToken); };
    await dispatchCashierPayments(transport);
    await dispatchCashierPayments(transport);
    assert.equal(attempts,1);
    assert.equal((await customer(paid.id)).payment_status,'Bezahlt');
    assert.deepEqual((await jobs()).slice(-3).map(j=>j.status),['cancelled','failed','unknown']);
    assert.ok(!JSON.stringify(await all('SELECT * FROM audit_log')).includes(adminToken));
});

test('Worker holt offene Zahlung mit dem Admin-Bot nach, auch bei aktivem Kassierer-Bot', async t => {
    const c = await create('Worker Beispiel');
    await saveCashierTelegramSettings({version:1,enabled:true,daily_time:'23:59',
        bot_token:'654321:cashier_fixture_only_123456',recipients:[{subject:'k1',chat_id:'67890'}]},'admin');
    const paid = await pay(c);
    const sent:{url:string;chat_id:string;text:string}[] = [];
    t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit) => {
        sent.push({url,...JSON.parse(String(init.body))});
        return Response.json({ok:true});
    });
    await schedulerTick();
    await schedulerTick();
    const messages = sent.filter(m=>m.text.includes('Worker Beispiel'));
    assert.equal(messages.length,1);
    assert.ok(messages[0].url.includes(adminToken));
    assert.equal(messages[0].chat_id,'12345');
    assert.equal((await get("SELECT status FROM deliveries WHERE customer_id=? AND notification_kind='cashier_payment'",paid.id))!.status,'accepted');
});
