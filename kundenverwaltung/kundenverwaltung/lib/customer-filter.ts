import type {Customer} from './domain';

// The desktop already has the current accounts in the report. Use the same
// search and service filters as the paginated customer endpoint.
export function customerFilter(params:URLSearchParams, now:string) {
  const query = (params.get('q') || '').trim().toLocaleLowerCase('de-DE');
  return (c:Customer) => {
    if (query && ![c.customer_number,c.name,c.phone,c.mac_address,c.mac_mode==='mac'?c.mac_address.replace(/:/g,''):'']
      .some(v => v.toLocaleLowerCase('de-DE').includes(query))) return false;
    for (const key of ['provider','assignee','payment_status','package_months'] as const) {
      if (params.get(key) && String(c[key]) !== params.get(key)) return false;
    }
    if (params.get('year') && c.service_end?.slice(0,4)!==params.get('year')) return false;
    if (params.get('month') && Number(c.service_end?.slice(5,7))!==Number(params.get('month'))) return false;
    if (params.get('service_status')==='expired' && (!c.service_end || c.service_end>=now)) return false;
    if (params.get('service_status')==='active' && (!c.service_end || c.service_end<now)) return false;
    return true;
  };
}
