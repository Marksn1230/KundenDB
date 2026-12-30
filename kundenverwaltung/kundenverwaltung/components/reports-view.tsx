'use client';

import {useEffect, useMemo, useState} from 'react';
import {
  ArrowUpRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleCheck,
  CircleHelp, Clock3, Layers, ListFilter, Search, Wallet, X,
} from 'lucide-react';
import type {reports} from '@/lib/customers';
import {monthlyTotals} from '@/lib/report';
import {fmt, Modal} from './ui';
import {DesktopTable} from './desktop-table';
import {CopyNumber} from './copy-value';
import {useCompact} from './pwa';
import styles from './reports-view.module.css';

type Report = Awaited<ReturnType<typeof reports>>;
type Period = Report['periods'][number];
type Totals = Report['months'][number];
type Props = {
  api: (path: string, method: string, body: unknown) => Promise<unknown>;
  data: Report | null;
  onOpen: (id: number) => void;
  onChanged: () => void;
  flash: (message: string, error?: boolean) => void;
};

const lists = {
  open: 'Offen', collected: 'Kassiert', due: 'Fälligkeiten', expiry: 'Serviceende', 'all-open': 'Alle offenen Posten'
};
type List = keyof typeof lists;
type Filter = 'all' | 'overdue' | 'upcoming' | 'undated' | 'same' | 'previous' | 'later' | 'Bezahlt' | 'Unbezahlt' | 'Unbekannt';
const months = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const monthName = (key: string) => months[Number(key.slice(5)) - 1];
const monthTitle = (key: string) => monthName(key) + ' ' + key.slice(0, 4);
function shiftMonth(key: string, count: number) {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + count)).toISOString().slice(0, 7);
}

function YearOverview({month, totals, choose}: {
  month: string; totals: Map<string, Totals>; choose: (key: string, list: List) => void;
}) {
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const records = months.map((label, index) => {
    const key = year + '-' + String(index + 1).padStart(2, '0');
    const t = totals.get(key);
    const values = {collected: t?.collected || 0, due: t?.customer_ids.length || 0, open: t?.unpaid || 0, expiry: t?.expiries || 0};
    return {key, label, values, paid: t?.paid || 0, unknown: t?.unknown || 0};
  });
  const columns = ['collected','due','open','expiry'] as const;
  return <div className={styles.year}>
    <div className={styles.yearHeading}>
      <button aria-label="Vorheriges Jahr" disabled={year <= 1900} onClick={() => setYear(year - 1)}><ChevronLeft size={18}/></button>
      <strong>{year}</strong>
      <button aria-label="Nächstes Jahr" disabled={year >= 2200} onClick={() => setYear(year + 1)}><ChevronRight size={18}/></button>
    </div>
    <div className={styles.yearLabels}><span>Monat</span><span>Kassiert</span><span>Fällig</span><span>Offen</span><span>Abläufe</span></div>
    {records.map(({key, label, values, paid, unknown}) =>
      <div className={styles.yearRow} key={key} data-active={key === month}>
        <button onClick={() => choose(key, 'open')}>{label}</button>
        {columns.map(list =>
          <button key={list} onClick={() => choose(key, list)} aria-label={label + ' · ' + lists[list] + ' ' + values[list]}
            title={list === 'due' ? paid + ' bezahlt, ' + values.open + ' offen, ' + unknown + ' unbekannt' : undefined}>
            {values[list] || '–'}
            {list === 'due' && values.due > 0 && <span className={styles.yearBar} aria-hidden="true">
              <i style={{flex: paid}}/><i style={{flex: values.open}}/><i style={{flex: unknown}}/>
            </span>}
          </button>)}
      </div>)}
    <div className={styles.yearTotal}>
      <b>Gesamt</b>{columns.map(list => <b key={list}>{records.reduce((sum, r) => sum + r.values[list], 0)}</b>)}
    </div>
  </div>;
}

function Collections({month, totals, rows, choose}: {
  month: string; totals: Map<string, Totals>; rows: Period[]; choose: (month: string) => void;
}) {
  const trend = Array.from({length: 6}, (_, i) => {
    const key = shiftMonth(month, i - 5);
    return {key, value: totals.get(key)?.collected || 0};
  });
  const max = Math.max(1, ...trend.map(d => d.value));
  const customers = new Set(rows.map(p => p.customer_id)).size;
  return <section className={styles.collections}>
    <h2><button onClick={() => choose(month)}><span className={styles.symbol}><Wallet size={19}/></span>
      Im {monthName(month)} kassiert <ArrowUpRight size={18}/></button></h2>
    <div className={styles.collectionBody}>
      <button className={styles.amount} onClick={() => choose(month)}>
        <strong>{rows.length}</strong><b>{rows.length === 1 ? 'Zahlung' : 'Zahlungen'}</b>
        <span>von {customers === 1 ? 'einem Kunden' : customers + ' Kunden'}</span>
      </button>
      <div className={styles.bars} role="group" aria-label="Kassiert in sechs Monaten">
        {trend.map(({key, value}) => <button key={key} aria-pressed={key === month} onClick={() => choose(key)}
          aria-label={monthTitle(key) + ' · ' + value + ' kassiert'} title={monthTitle(key) + ' · ' + value + ' kassiert'}>
          <span><b>{value}</b><i style={{height: value ? (value / max * 76) + '%' : '2px'}}/></span>
          <small>{monthName(key).slice(0, 3)}</small>
        </button>)}
      </div>
    </div>
  </section>;
}

function DueBreakdown({month, totals, show}: {
  month: string; totals?: Totals; show: (list: List, filter?: Filter) => void;
}) {
  const total = totals?.customer_ids.length || 0;
  const paid = totals?.paid || 0;
  const sections = [
    {label:'Bezahlt', count:paid, color:'#5b905e', action:() => show('due','Bezahlt')},
    {label:'Offen', count:totals?.unpaid || 0, color:'#f19c64', action:() => show('open')},
    {label:'Unbekannt', count:totals?.unknown || 0, color:'#b6c0cd', action:() => show('due','Unbekannt')},
  ];
  const segments = sections.filter(s => s.count);
  return <section className={styles.breakdown}>
    <h2><button onClick={() => show('due')}><span className={styles.symbol}><CalendarDays size={19}/></span>
      Fällig im {monthName(month)} <small>{total} insgesamt <ChevronRight size={15}/></small></button></h2>
    <div className={styles.breakdownBody}>
      <button className={styles.donut} onClick={() => show('due')} aria-label={paid + ' von ' + total + ' Fälligkeiten bezahlt'}>
        <svg viewBox="0 0 120 120" aria-hidden="true">
          {!total && <circle cx="60" cy="60" r="52" stroke="#edf0eb"/>}
          {segments.map((s, i) => {
            const size = s.count / total * 100;
            const gap = segments.length > 1 ? Math.min(size / 3, 0.85) : 0;
            const start = segments.slice(0, i).reduce((sum, item) => sum + item.count, 0) / total * 100;
            return <circle key={s.label} cx="60" cy="60" r="52" pathLength="100" stroke={s.color}
              strokeDasharray={size - gap + ' 100'} strokeDashoffset={-start - gap / 2}/>;
          })}
        </svg>
        <strong>{!total ? '–' : paid < total && paid / total >= 0.995 ? '>99 %' : Math.round(paid / total * 100) + ' %'}</strong><span>bezahlt</span>
      </button>
      <div className={styles.legend}>
        {sections.map(s => <button key={s.label} onClick={s.action}>
          <i style={{background:s.color}}/>{s.label}<b>{s.count}</b><ChevronRight size={15}/>
        </button>)}
      </div>
    </div>
  </section>;
}

function DesktopBreakdown({month, totals, show}: {
  month:string; totals?:Totals; show:(list:List, filter?:Filter)=>void;
}) {
  const count=totals?.customer_ids.length||0;
  const paid=totals?.paid||0;
  const rate=count?100*paid/count:0;
  return <section className={styles.dueCard}>
    <h2><button onClick={()=>show('due')}>Im {monthName(month)} fällig
      <small>{!count?'Keine Fälligkeiten':(paid<count&&rate>=99.5?'>99':Math.round(rate))+' % bezahlt'}</small>
    </button></h2>
    <button className={styles.ratio} onClick={()=>show('due')} aria-label={paid+' von '+count+' Fälligkeiten bezahlt'}>
      <strong>{paid}</strong> von {count} bezahlt
      <span><i style={{width:rate+'%'}}/></span>
    </button>
    <div>
      <button onClick={()=>show('open')}>Offen <b>{totals?.unpaid||0}</b></button>
      <button onClick={()=>show('due','Unbekannt')}>Unbekannt <b>{totals?.unknown||0}</b></button>
      <button onClick={()=>show('due','Bezahlt')}>Bezahlt <b>{paid}</b></button>
    </div>
  </section>;
}

function PaymentState({row, today}: {row: Period; today: string}) {
  if (row.payment_status === 'Bezahlt') return <span className={styles.settled}><CircleCheck size={14}/> {row.paid_on ? fmt(row.paid_on) : 'Bezahlt · Datum fehlt'}</span>;
  if (row.payment_status === 'Unbekannt') return <span className={styles.neutral}>Unbekannt</span>;
  if (!row.due_date) return <span className={styles.neutral}>Ohne Fälligkeit</span>;
  const days = Math.round((Date.parse(row.due_date) - Date.parse(today)) / 86400000);
  const label = days < 0 ? -days + (days === -1 ? ' Tag' : ' Tage') + ' überfällig'
    : days === 0 ? 'Heute fällig' : days === 1 ? 'Morgen fällig' : 'In ' + days + ' Tagen';
  return <span className={days < 0 ? styles.late : styles.pending}><Clock3 size={13}/>{label}</span>;
}

function Entries({rows, today, onOpen, onChanged, api, flash, list}: Omit<Props,'data'> & {
  rows: Period[]; today: string; list: List;
}) {
  const compact = useCompact();
  const [paying, setPaying] = useState<number | null>(null);
  const [limit, setLimit] = useState(25);
  async function pay(row: Period) {
    setPaying(row.id);
    try {
      await api('customers/' + row.customer_id + '/payment', 'PATCH', {
        version: row.customer.version, period_id: row.id, payment_status: 'Bezahlt',
      });
      flash('Servicezeitraum von ' + row.customer.name + ' als bezahlt markiert.');
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      onChanged();
      setPaying(null);
    }
  }
  return <>
    {!compact?<DesktopTable now={today} onOpen={c=>onOpen(c.id)}
      entries={rows.slice(0,limit).map(period=>({period,customer:period.customer}))}
      action={({period,customer})=>period&&period.payment_status!=='Bezahlt'?
        <button className={styles.periodAction} title="Als bezahlt markieren" aria-label="Als bezahlt markieren"
          disabled={paying!==null} onClick={()=>void pay(period)}><Check size={17}/></button>:
        <button className={styles.periodAction} aria-label={customer.name+' öffnen'} onClick={()=>onOpen(customer.id)}><ArrowUpRight size={16}/></button>}/>:
    <table className={styles.table}>
      <thead><tr><th>Kunde</th><th>Servicezeitraum</th><th>Fällig am</th>
        <th>{list === 'collected' ? 'Kassiert am' : 'Zahlungsstatus'}</th><th>Aktion</th>
      </tr></thead>
      <tbody>{rows.slice(0, limit).map(row => {
        const c = row.customer;
        const initials = c.name.trim().split(/[.\s_-]+/).slice(0, 2).map(s => s.charAt(0)).join('').toUpperCase();
        return <tr key={row.id} data-period-id={row.id}>
          <td><div className={styles.customer}>
            <span aria-hidden="true" data-tint={c.id % 5}>{initials}</span>
            <div><button type="button" onClick={()=>onOpen(c.id)}><strong>{c.name}</strong></button>
              <small><CopyNumber number={c.customer_number}/>{c.provider&&' · '+c.provider}{c.assignee&&' · '+c.assignee}</small>
            </div>
          </div></td>
          <td><span className={styles.mobileLabel}>Service</span>{fmt(row.service_start)} – {fmt(row.service_end)}</td>
          <td><span className={styles.mobileLabel}>Fällig</span>{fmt(row.due_date)}</td>
          <td><PaymentState row={row} today={today}/></td>
          <td><div className={styles.actions}>
            {row.payment_status !== 'Bezahlt' && <button className={styles.payButton} disabled={paying !== null}
              onClick={() => void pay(row)}><Check size={15}/>{paying === row.id ? 'Wird gebucht …' : 'Als bezahlt markieren'}</button>}
            <button aria-label={c.name + ' öffnen'} onClick={() => onOpen(c.id)}><ArrowUpRight size={17}/></button>
          </div></td>
        </tr>;
      })}</tbody>
    </table>}
    {rows.length > limit && <button className={styles.more} onClick={() => setLimit(limit + 25)}>
      Mehr anzeigen · {limit} von {rows.length}<ChevronDown size={16}/>
    </button>}
  </>;
}

function matches(row: Period, filter: Filter, today: string) {
  switch (filter) {
    case 'all': return true;
    case 'overdue': return !!row.due_date && row.due_date < today;
    case 'upcoming': return !!row.due_date && row.due_date >= today;
    case 'undated': return !row.due_date;
    case 'same': return !!row.due_date && row.due_date.slice(0,7) === row.paid_on?.slice(0,7);
    case 'previous': return !!row.due_date && !!row.paid_on && row.due_date.slice(0,7) < row.paid_on.slice(0,7);
    case 'later': return !!row.due_date && !!row.paid_on && row.due_date.slice(0,7) > row.paid_on.slice(0,7);
    default: return row.payment_status === filter;
  }
}

function Details({data, groups, month, list, filter, show, ...actions}: Props & {
  data: Report; month: string; groups: Record<List, Period[]>; list: List; filter: Filter;
  show: (list: List, filter?: Filter) => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase('de');
  const source = groups[list];
  const rows = source.filter(p => matches(p, filter, data.as_of) && (!term ||
    [p.customer.name, p.customer.customer_number, p.customer.phone||"", p.customer.mac_address, p.customer.mac_address.replaceAll(':', '')]
      .some(v => v.toLocaleLowerCase('de').includes(term))));
  const chips: [Filter, string][] = [['all', 'Alle']];
  if (list === 'open' || list === 'all-open') {
    chips.push(['overdue','Überfällig'], ['upcoming','Ab heute']);
    if (list === 'all-open') chips.push(['undated','Ohne Datum']);
  } else if (list === 'collected') {
    chips.push(['same','Im ' + monthName(month) + ' fällig'], ['previous','Nachgeholt'], ['later','Vorab'], ['undated','Ohne Fälligkeit']);
  } else {
    chips.push(['Bezahlt','Bezahlt'], ['Unbezahlt','Offen'], ['Unbekannt','Unbekannt']);
  }
  const options = Object.keys(lists) as List[];
  return <section className={styles.details} aria-label="Servicezeiträume">
    <div className={styles.tabs}>
      {options.map(id => <button key={id} aria-pressed={list === id}
        onClick={() => {setQuery(''); show(id);}}>
        {id === 'all-open' && <Layers size={15}/>}{lists[id]}<span>{groups[id].length}</span>
      </button>)}
    </div>
    <div className={styles.tools}>
      <label className={styles.mobileLists}>
        <select aria-label="Posten auswählen" value={list} onChange={e => show(e.target.value as List)}>
          {options.map(id => <option key={id} value={id}>{id === 'all-open' ? 'Alle offenen' : lists[id]} · {groups[id].length}</option>)}
        </select>
        <ChevronDown size={15}/>
      </label>
      <div className={styles.chips}>{chips.map(([key, label]) => {
        const count = source.filter(p => matches(p, key, data.as_of)).length;
        if (!count && key !== filter && key !== 'all') return null;
        return <button key={key} aria-pressed={filter === key}
          onClick={() => show(list, key)}>{label} <span>{count}</span></button>;
      })}</div>
      <label className={styles.search}><Search size={16}/>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label="Liste durchsuchen" placeholder="Kunde suchen"/>
      </label>
    </div>
    <div className="sr-only" role="status">{lists[list]} {list === 'all-open' ? 'aller Monate' : monthTitle(month)} · {rows.length} Einträge</div>
    {rows.length > 0 ? <Entries key={list + filter + month + term} {...actions} today={data.as_of} rows={rows} list={list}/> :
      <div className={styles.empty}>
        {term ? <Search size={25}/> : list === 'open' && groups.due.length ? <CircleCheck size={26}/> : <CalendarDays size={26}/>}
        <h3>{term ? 'Keine Treffer' : filter !== 'all' ? 'Keine Posten in dieser Auswahl'
          : list === 'open' ? 'Keine offenen Zahlungen im ' + monthName(month) : list === 'all-open' ? 'Keine offenen Zahlungen'
          : list === 'collected' ? 'Keine Buchungen im ' + monthName(month) : list === 'expiry' ? 'Keine Serviceabläufe' : 'Keine Fälligkeiten'}</h3>
        {term ? <button onClick={() => setQuery('')}>Suche löschen</button>
          : filter !== 'all' ? <button onClick={() => show(list)}>Alle anzeigen</button>
          : list === 'open' && groups.due.some(p => p.payment_status === 'Unbekannt') ?
            <button onClick={() => show('due','Unbekannt')}>Unbekannte Zahlungsstatus prüfen</button>
          : list === 'open' && groups['all-open'].length > 0 ?
            <button onClick={() => show('all-open')}>Offene Posten aller Monate anzeigen</button> : null}
      </div>}
  </section>;
}

function MonthlyReport({data, ...actions}: Props & {data: Report}) {
  const compact = useCompact();
  const current = data.as_of.slice(0, 7);
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const [month, setMonth] = useState(() => {
    const value = params.get('period') || '';
    return /^(19\d{2}|20\d{2}|21\d{2}|2200)-(0[1-9]|1[0-2])$/.test(value) ? value : current;
  });
  const [list, setList] = useState<List>(() => {
    const value = params.get('list') || '';
    return Object.hasOwn(lists, value) ? value as List : 'open';
  });
  const [filter, setFilter] = useState<Filter>('all');
  const [provider, setProvider] = useState(params.get('provider') || '');
  const [assignee, setAssignee] = useState(params.get('assignee') || '');
  const [cashier, setCashier] = useState('');
  const nFilters = [provider, assignee, cashier].filter(Boolean).length;
  const [filtersOpen, setFiltersOpen] = useState(nFilters > 0);
  const [dialog, setDialog] = useState<'year' | 'info' | null>(null);
  useEffect(() => {
    const search = new URLSearchParams();
    if (month !== current) search.set('period', month);
    if (list !== 'open') search.set('list', list);
    if (provider) search.set('provider', provider);
    if (assignee) search.set('assignee', assignee);
    window.history.replaceState(window.history.state, '', window.location.pathname + (search.size ? '?' + search : ''));
  }, [current, month, list, provider, assignee]);

  const cashiers = useMemo(() => {
    const names = new Map<string,string>();
    for (const {customer} of data.periods) {
      if (customer.cashier_subject && customer.cashier_name) names.set(customer.cashier_subject, customer.cashier_name);
    }
    return [...names].sort((a,b) => a[1].localeCompare(b[1], 'de'));
  }, [data]);
  const {periods, totals} = useMemo(() => {
    const filtered = provider || assignee || cashier;
    const periods = filtered ? data.periods.filter(({customer: c}) =>
      (!provider || provider === c.provider) && (!assignee || assignee === c.assignee) &&
      (!cashier || cashier === c.cashier_subject)) : data.periods;
    const months = filtered ? monthlyTotals(periods) : data.months;
    return {periods, totals: new Map(months.map(m => [m.month, m]))};
  }, [data, provider, assignee, cashier]);

  const groups = useMemo(() => {
    const byDue = (a:Period, b:Period) => (a.due_date || '9999').localeCompare(b.due_date || '9999');
    const due = periods.filter(p => p.due_date?.startsWith(month)).sort(byDue);
    return {
      open: due.filter(p => p.payment_status === 'Unbezahlt'),
      collected: periods.filter(p => p.payment_status === 'Bezahlt' && p.paid_on?.startsWith(month))
        .sort((a,b) => b.paid_on!.localeCompare(a.paid_on!)),
      due,
      expiry: periods.filter(p => p.service_end?.startsWith(month)).sort((a,b) => a.service_end!.localeCompare(b.service_end!)),
      'all-open': periods.filter(p => p.payment_status === 'Unbezahlt').sort(byDue),
    };
  }, [periods, month]);
  function show(next: List, nextFilter: Filter = 'all') {
    setList(next);
    setFilter(nextFilter);
  }
  function choose(key: string, next: List = list === 'all-open' ? 'open' : list) {
    setMonth(key);
    show(next);
    setDialog(null);
  }
  const missingDates = periods.filter(p => p.payment_status === 'Bezahlt' && !p.paid_on).length;
  return <div className={styles.report} data-desktop={!compact}>
    <div className={styles.heading}>
      <div className={styles.title}>
        <h1>Monatsreport</h1>
        <button aria-label="Wie wird gezählt?" title="Wie wird gezählt?" onClick={() => setDialog('info')}><CircleHelp size={18}/></button>
      </div>
      <div className={styles.controls}>
        {current !== month && <button className={styles.reset} onClick={() => choose(current)}>Heute</button>}
        <div className={styles.picker}>
          <button aria-label="Vormonat" onClick={() => choose(shiftMonth(month, -1))} disabled={month <= '1900-01'}><ChevronLeft size={17}/></button>
          <button onClick={() => setDialog('year')} title="Jahresübersicht" aria-haspopup="dialog">
            <CalendarDays size={16}/>{monthTitle(month)}<ChevronDown size={14}/>
          </button>
          <button aria-label="Folgemonat" onClick={() => choose(shiftMonth(month, 1))} disabled={month >= '2200-12'}><ChevronRight size={17}/></button>
        </div>
        <button className={styles.filterToggle} aria-label="Report filtern" aria-expanded={filtersOpen}
          data-active={!!nFilters} onClick={() => setFiltersOpen(!filtersOpen)}>
          <ListFilter size={17}/><span>Filter</span>{nFilters || null}
        </button>
      </div>
    </div>
    {filtersOpen && <div className={styles.filters}>
      <select aria-label="Anbieter" value={provider} onChange={e => setProvider(e.target.value)}>
        <option value="">Alle Anbieter</option><option>Art</option><option>2GO</option>
      </select>
      <select aria-label="Benutzerzuordnung" value={assignee} onChange={e => setAssignee(e.target.value)}>
        <option value="">Alle Zuordnungen</option><option>Marko</option><option>Mirko</option><option>Satem</option>
      </select>
      {cashiers.length > 0 && <select aria-label="Zugewiesener Kassierer" value={cashier} onChange={e => setCashier(e.target.value)}>
        <option value="">Alle Kassierer</option>
        {cashiers.map(([id, name]) => <option key={id} value={id}>Zugewiesen an {name}</option>)}
      </select>}
      {nFilters > 0 && <button onClick={() => {setProvider(''); setAssignee(''); setCashier('');}}><X size={15}/>Zurücksetzen</button>}
    </div>}
    <div className={styles.summary}>
      <Collections month={month} totals={totals} rows={groups.collected} choose={key => choose(key, 'collected')}/>
      {compact?<DueBreakdown month={month} totals={totals.get(month)} show={show}/>:
        <DesktopBreakdown month={month} totals={totals.get(month)} show={show}/>}
    </div>
    {missingDates > 0 && <button className={styles.note} onClick={() => setDialog('info')}>
      <CircleHelp size={15}/>{missingDates === 1 ? '1 bezahlter Zeitraum' : missingDates + ' bezahlte Zeiträume'} ohne Buchungsdatum · keinem Buchungsmonat zugeordnet
    </button>}
    <Details key={month + list} data={data} groups={groups} month={month} list={list} filter={filter} show={show} {...actions}/>
    {dialog === 'year' && <Modal title="Jahresübersicht" subtitle="Wähle eine Zahl, um die zugehörigen Posten zu sehen." onClose={() => setDialog(null)}>
      <YearOverview month={month} totals={totals} choose={choose}/>
    </Modal>}
    {dialog === 'info' && <Modal title="Wie wird gezählt?" onClose={() => setDialog(null)}>
      <div className={styles.explanation}>
        <p><b>Kassiert</b> zählt jede Buchung auf „Bezahlt“ im gewählten Monat, auch für frühere oder spätere Fälligkeiten. Zurückgenommene Zahlungen entfallen.</p>
        <p><b>Fällig</b> zeigt den heutigen Zahlungsstatus aller Servicezeiträume mit Fälligkeit im gewählten Monat. Ein Kunde kann mehrere Zeiträume haben. Die Quote ist der bezahlte Anteil aller Fälligkeiten.</p>
        <p><b>Offen</b> zählt unbezahlte Zeiträume. Unbekannte Zahlungsstatus siehst du separat. „Alle offenen Posten“ umfasst alle Monate und Zeiträume ohne Fälligkeit.</p>
        <p><b>Ohne Buchungsdatum</b> bleiben übernommene Zahlungsstatus und frühere Zahlungen ohne protokollierte Buchung. Sie zählen bei den Fälligkeiten als bezahlt und sind keinem Buchungsmonat zugeordnet.</p>
        <p>Die Filter gelten für die aktuelle Zuordnung des Kunden. Stand {fmt(data.as_of)}.</p>
      </div>
    </Modal>}
  </div>;
}

export default function ReportsView({data, ...props}: Props) {
  return data ? <MonthlyReport data={data} {...props}/> : <p role="status">Monatsreport wird geladen …</p>;
}
