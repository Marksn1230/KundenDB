import {addMonths, type Payment} from '../../lib/domain';
import {monthlyTotals, type ReportPeriod} from '../../lib/report';

// Fixed, fictional records for the browser checks and the interactive preview.
export function reportFixture() {
  const given = ['Mia', 'David', 'Sofia', 'Elias', 'Emma', 'Jonas', 'Noah', 'Lara', 'Leo', 'Elena', 'Mara', 'Ben', 'Tom', 'Paula'];
  const family = ['Berger', 'Klein', 'Weber', 'Hartmann', 'Winter', 'Kramer', 'Lorenz', 'Vogt', 'Hahn', 'Jung', 'Sommer', 'Moser', 'Fischer', 'Leitner', 'Bauer'];
  type Row = ReportPeriod & {customer: {
    id: number; name: string; customer_number: string; mac_address: string; provider: string;
    assignee: string; cashier_name: string; cashier_subject: string; version: number;
  }};
  const periods: Row[] = [];
  function add(due: string | null, status: Payment, paid: string | null = null, duration = 12) {
    const n = periods.length;
    const start = due && addMonths(due, -1);
    periods.push({
      id: n + 1, customer_id: n + 1, service_start: start, service_end: start && addMonths(start, duration),
      due_date: due, paid_on: paid, payment_status: status,
      customer: {
        id: n + 1, version: 1, name: given[n % given.length] + ' ' + family[n % family.length],
        customer_number: 'K' + (14215 + n * 17), provider: n % 2 ? '2GO' : 'Art',
        assignee: ['Marko', 'Mirko', 'Satem'][n % 3], cashier_name: n % 3 ? 'Alex' : 'Kim',
        cashier_subject: n % 3 ? 'a' : 'b', mac_address: '02:00:00:00:00:' + n.toString(16).padStart(2, '0'),
      },
    });
  }
  const dec = (day: number) => '2026-12-' + String(day).padStart(2, '0');
  for (const day of [5, 10, 13, 17, 19, 23, 28]) add(dec(day), 'Unbezahlt');
  for (const day of [8, 24]) add(dec(day), 'Unbekannt');
  for (let i = 0; i < 26; i++) add(dec(i + 1), 'Bezahlt', dec(1 + i % 19));
  add(dec(27), 'Bezahlt', '2026-11-30');
  for (let i = 0; i < 6; i++) add('2026-11-2' + i, 'Bezahlt', dec(14 + i));
  for (const day of [12, 14, 17, 20]) add('2026-11-' + day, 'Unbezahlt');
  add(null, 'Unbezahlt');
  [14, 20, 17, 26, 22].forEach((count, i) => {
    for (let day = 1; day <= count; day++) {
      const date = addMonths(dec(day), i - 5);
      add(date, 'Bezahlt', date, i === 0 && day <= 5 ? 6 : 12);
    }
  });
  const unpaid = periods.filter(p => p.payment_status === 'Unbezahlt');
  return {periods, customers: periods.length, unpaid, as_of:'2026-12-19', months:monthlyTotals(periods)};
}
