import {AppError, normalizeMac, type Customer} from './domain';
import {validatedPhone} from './phone';

export type ContactRow = Pick<Customer, 'customer_number' | 'mac_address' | 'mac_mode' | 'phone'>;

function contactIdentifier(row: ContactRow) {
  // Keep the original spelling, even if a username looks like a MAC.
  if (row.mac_mode === 'identifier') return row.mac_address.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  try {
    return normalizeMac(row.mac_address);
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

function mobileNumber(raw: string, country: string) {
  if (!raw.trim()) return null;
  try {
    const phone = validatedPhone(raw, country);
    const type = phone.getType();
    // In some countries, the number alone cannot distinguish mobile from landline.
    return type === 'MOBILE' || type === 'FIXED_LINE_OR_MOBILE' ? phone.number : null;
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

// Fold at 75 UTF-8 bytes, counting the leading space on continuation lines.
function fold(line: string) {
  let result = '', bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

export function customerContacts(rows: ContactRow[], country: string) {
  const groups = new Map<string, {number:string; label:string}[]>();
  let skipped = 0, withoutMac = 0;
  for (const row of rows) {
    const phone = mobileNumber(row.phone, country);
    const number = row.customer_number.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    if (!phone || !number) {
      skipped++;
      continue;
    }
    const identifier = contactIdentifier(row);
    if (!identifier) withoutMac++;
    const label = identifier ? number + ' - ' + identifier : number;
    const names = groups.get(phone);
    if (names) names.push({number,label});
    else groups.set(phone, [{number,label}]);
  }

  let shared = 0;
  const contacts = Array.from(groups, ([phone, names]) => {
    if (names.length > 1) shared++;
    return {phone, name:names.map(n=>n.label).join(' / '), numbers:names.map(n=>n.number)};
  });
  return {contacts, counts:{contacts:groups.size, skipped, withoutMac, shared}};
}

export function exportContacts(rows: ContactRow[], country: string) {
  const {contacts,counts} = customerContacts(rows,country);
  const cards: string[] = [];
  for (const contact of contacts) {
    const phone = contact.phone;
    const name = contact.name.replace(/[\\,;]/g, '\\$&');
    // Keep the full label in one name field, regardless of Android's display order.
    cards.push('BEGIN:VCARD', 'VERSION:3.0', fold(`N:;${name};;;`), fold(`FN:${name}`),
      `TEL;TYPE=CELL:${phone}`, 'END:VCARD');
  }
  return {
    vcf: cards.length ? cards.join('\r\n') + '\r\n' : '',
    counts,
  };
}
