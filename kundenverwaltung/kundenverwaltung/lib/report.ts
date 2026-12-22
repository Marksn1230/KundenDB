import type {Payment} from './domain';

export type ReportPeriod = {
  id: number;
  customer_id: number;
  service_start: string | null;
  package_months?: number | null;
  service_end: string | null;
  due_date: string | null;
  payment_status: Payment;
  paid_on: string | null;
};

export function monthlyTotals(periods: ReportPeriod[]) {
  const months = new Map<string, {
    month: string; paid: number; unpaid: number; unknown: number;
    collected: number; expiries: number; customer_ids: number[];
  }>();
  function bucket(date: string) {
    const month = date.slice(0, 7);
    if (!months.has(month)) {
      months.set(month, {month, paid: 0, unpaid: 0, unknown: 0, collected: 0, expiries: 0, customer_ids: []});
    }
    return months.get(month)!;
  }
  for (const p of periods) {
    if (p.due_date) {
      const due = bucket(p.due_date);
      due[p.payment_status === 'Bezahlt' ? 'paid' : p.payment_status === 'Unbezahlt' ? 'unpaid' : 'unknown']++;
      due.customer_ids.push(p.customer_id);
    }
    if (p.payment_status === 'Bezahlt' && p.paid_on) bucket(p.paid_on).collected++;
    if (p.service_end) bucket(p.service_end).expiries++;
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}
