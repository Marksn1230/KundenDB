import {AppError, normalizeMac, type Customer} from './domain';
import {validatedPhone} from './phone';

export type ContactRow = Pick<Customer, 'customer_number' | 'mac_address' | 'mac_mode' | 'phone'>;

function contactMac(row: ContactRow) {
  // A login identifier can also look like twelve hexadecimal digits.
  if (row.mac_mode !== 'mac') return null;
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

export function exportContacts(rows: ContactRow[], country: string) {
  const groups = new Map<string, string[]>();
  let skipped = 0, withoutMac = 0;
  for (const row of rows) {
    const phone = mobileNumber(row.phone, country);
    const number = row.customer_number.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    if (!phone || !number) {
      skipped++;
      continue;
    }
    const mac = contactMac(row);
    if (!mac) withoutMac++;
    const label = mac ? number + ' - ' + mac : number;
    const names = groups.get(phone);
    if (names) names.push(label);
    else groups.set(phone, [label]);
  }

  const cards: string[] = [];
  let shared = 0;
  for (const [phone, names] of groups) {
    if (names.length > 1) shared++;
    const name = names.join(' / ').replace(/[\\,;]/g, '\\$&');
    // Keep the full label in one name field, regardless of Android's display order.
    cards.push('BEGIN:VCARD', 'VERSION:3.0', fold(`N:;${name};;;`), fold(`FN:${name}`),
      `TEL;TYPE=CELL:${phone}`, 'END:VCARD');
  }
  return {
    vcf: cards.length ? cards.join('\r\n') + '\r\n' : '',
    counts: {contacts: groups.size, skipped, withoutMac, shared},
  };
}
