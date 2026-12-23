import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {db, migrate, run, transaction} from '../lib/db';
import {createCustomer, renewCustomer, reports, setPayment, updateCustomer} from '../lib/customers';
import {cashierPayment} from '../lib/cashiers';
import {today} from '../lib/domain';
import {monthlyTotals} from '../lib/report';
import {paymentDates} from '../lib/payment-history';

delete process.env.DATABASE_URL;
process.env.DATABASE_PATH = path.join(mkdtempSync(path.join(tmpdir(), 'kundenraum-report-')), 'test.sqlite');

test('Zahlungseingang, Fälligkeit, unbekannter Status und Ablauf folgen getrennten Kalenderdaten', () => {
  const base = {id: 1, customer_id: 1, service_start: null, due_date: '2025-12-30', service_end: '2026-03-01'};
  const totals = monthlyTotals([
    {...base, payment_status: 'Bezahlt', paid_on: '2026-01-03'},
    {...base, id: 2, payment_status: 'Unbezahlt', paid_on: null},
    {...base, id: 3, payment_status: 'Unbekannt', paid_on: null},
    {...base, id: 4, payment_status: 'Bezahlt', paid_on: null},
    {...base, id: 5, payment_status: 'Bezahlt', due_date: null, paid_on: '2026-01-03'},
  ]);
  assert.deepEqual(totals.map(m => [m.month,m.paid,m.unpaid,m.unknown,m.collected,m.expiries]), [
    ['2025-12',2,1,1,0,0], ['2026-01',0,0,0,2,0], ['2026-03',0,0,0,0,5],
  ]);
});

test('Nur echte Buchungen zählen, auch bei Wiederholung, Korrektur, Import und Verlängerung', async () => {
  const cashier = {subject:'reports-cashier', username:'kasse', name:'Kasse', role:'cashier' as const};
  await run("INSERT INTO principals(subject,username,name,role) VALUES('reports-cashier','kasse','Kasse','cashier')");
  const data = {name:'Beispiel', mac_mode:'identifier', mac_address:'Test.A', provider:'Art', assignee:'Marko',
    service_start:'2024-06-08', package_months:12, payment_status:'Bezahlt'};
  const created = await createCustomer(data, 'admin');
  const imported = await createCustomer({...data, mac_address:'Test.B'}, 'admin', true);
  const c = await createCustomer({...data, mac_address:'Test.C', payment_status:'Unbezahlt', cashier_subject:cashier.subject}, 'admin');
  const report = () => reports(new URLSearchParams('provider=Art'));
  const paidOn = async (id:number) => (await report()).periods.find(p=>p.id === id)?.paid_on;
  assert.equal(await paidOn(created.period_id), today());
  assert.equal(await paidOn(imported.period_id), null);
  const paid = await cashierPayment(cashier, c.id, c.period_id, c.version);
  await cashierPayment(cashier, c.id, c.period_id, c.version);
  assert.equal((await report()).months.find(m=>m.month === today().slice(0,7))?.collected, 2);
  assert.equal((await reports(new URLSearchParams('provider=2GO'))).months.length, 0);
  await run("UPDATE periods SET paid_on='2024-08-03' WHERE id=?", c.period_id);
  const edited = await updateCustomer(c.id, {comment:'Korrigiert'}, paid.version, 'admin');
  await setPayment(c.id, c.period_id, 'Bezahlt', edited.version, 'admin');
  assert.equal(await paidOn(c.period_id), '2024-08-03');
  const next = await transaction(() => renewCustomer(c.id, edited.version, 12, '2025-06-08', 'keep', 'admin'));
  assert.equal(next.payment_status, 'Bezahlt');
  assert.equal(await paidOn(next.period_id), null);
  const reversed = await transaction(() => setPayment(c.id, c.period_id, 'Unbekannt', next.version, 'admin'));
  assert.equal(await paidOn(c.period_id), null);
  const corrected = await updateCustomer(c.id, {payment_status:'Unbezahlt'}, reversed.version, 'admin');
  const marked = await updateCustomer(c.id, {payment_status:'Bezahlt'}, corrected.version, 'admin');
  assert.equal(await paidOn(next.period_id), today());
  await updateCustomer(c.id, {payment_status:'Unbezahlt'}, marked.version, 'admin');
  assert.equal(await paidOn(next.period_id), null);
});

test('Ältere Buchungsdaten kommen nur aus nachgewiesenen Statuswechseln im selben Zeitraum', () => {
  const entry = {action:'payment.update', entity:'7', at:'2025-12-31T23:15:00Z'};
  const paid = (period_id:number) => ({...entry, changes:JSON.stringify({period_id, before:'Unbekannt', after:'Bezahlt'})});
  const update = (period_id:number, previous:number, status:string) => ({
    ...entry, action:'customer.update', changes:JSON.stringify({
      before:{period_id:previous, payment_status:status}, after:{period_id, payment_status:'Bezahlt'},
    }),
  });
  const result = paymentDates([
    paid(1), {...entry,changes:'invalid'}, {...paid(2),at:'---'}, paid(3),
    {...entry,changes:JSON.stringify({period_id:3,before:'Bezahlt',after:'Unbezahlt'})},
    update(4,4,'Unbezahlt'), update(5,4,'Unbezahlt'), update(6,6,'Bezahlt'),
  ]);
  assert.deepEqual([...result.entries()], [
    [1, {customer:7,date:'2026-01-01'}], [4, {customer:7,date:'2026-01-01'}],
  ]);
});

test('SQLite v8 ergänzt belegbare Zahlungstage einmalig und belässt unklare Altdaten ohne Datum', async () => {
  const connection = db();
  const data = {name:'Altdaten', mac_mode:'identifier', mac_address:'Alt.1', payment_status:'Bezahlt'};
  const c = await createCustomer(data, 'admin', true);
  const noHistory = await createCustomer({...data, mac_address:'Alt.2'}, 'admin', true);
  await run("INSERT INTO audit_log(actor,action,entity,changes,at) VALUES('admin','payment.update',?,?,'2026-05-31T22:30:00Z')",
    String(c.id), JSON.stringify({period_id:c.period_id,before:'Unbezahlt',after:'Bezahlt'}));
  connection.exec('ALTER TABLE periods DROP COLUMN paid_on; ALTER TABLE integration_settings DROP COLUMN telegram_monthly_day; PRAGMA user_version=8;');
  connection.close();
  delete (globalThis as {kundenDb?:unknown}).kundenDb;
  assert.equal((await migrate()).version,12);
  const r = await reports(new URLSearchParams());
  assert.equal(r.periods.find(p=>p.id===c.period_id)?.paid_on,'2026-06-01');
  assert.equal(r.periods.find(p=>p.id===noHistory.period_id)?.paid_on,null);
});
