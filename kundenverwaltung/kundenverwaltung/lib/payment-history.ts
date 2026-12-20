import {today} from './domain';

// Old creations can also be imports. Only a logged status change for the same
// period proves when a payment was recorded.
export const paymentHistoryQuery = `SELECT action, entity, changes, at FROM audit_log
  WHERE action IN ('payment.update', 'customer.update') ORDER BY id`;
export const applyPaymentDate = `UPDATE periods SET paid_on=?
  WHERE id=? AND customer_id=? AND payment_status='Bezahlt' AND paid_on IS NULL`;

export function paymentDates(history: Iterable<Record<string, unknown>>) {
  const payments = new Map<number, {customer: number; date: string}>();
  for (const entry of history) {
    let changes;
    try { changes = JSON.parse(String(entry.changes)); }
    catch { continue; }
    const edit = entry.action === 'customer.update';
    const period = edit ? changes?.after?.period_id : changes?.period_id;
    const before = edit ? changes?.before?.payment_status : changes?.before;
    const after = edit ? changes?.after?.payment_status : changes?.after;
    const customer = Number(entry.entity);
    if (!Number.isSafeInteger(period) || !Number.isSafeInteger(customer)) continue;
    if (edit && changes?.before?.period_id !== period) continue;
    if (before === after) continue;
    const instant = new Date(String(entry.at));
    if (after === 'Bezahlt' && (before === 'Unbezahlt' || before === 'Unbekannt') && Number.isFinite(instant.getTime())) {
      payments.set(period, {customer, date: today(instant)});
    } else {
      payments.delete(period);
    }
  }
  return payments;
}
