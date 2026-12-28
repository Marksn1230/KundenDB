import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exportContacts} from '../lib/contact-export';

const row = {customer_number:'K14215', mac_address:'02-1a-22-33-4b-55', mac_mode:'mac' as const, phone:'01512 3456789'};

test('Samsung-Export enthält nur die Kontaktbezeichnung und die internationale Handynummer', () => {
  const full = {...row, name:'Privater Name', address:'Privater Weg', comment:'Vertraulich'};
  const result = exportContacts([full], 'DE');
  assert.deepEqual(result.counts, {contacts:1, skipped:0, withoutMac:0, shared:0});
  assert.equal(result.vcf, [
    'BEGIN:VCARD', 'VERSION:3.0', 'N:;K14215 - 02:1A:22:33:4B:55;;;',
    'FN:K14215 - 02:1A:22:33:4B:55', 'TEL;TYPE=CELL:+4915123456789', 'END:VCARD', '',
  ].join('\r\n'));
});

test('Verschiedene Schreibweisen derselben Nummer ergeben einen Kontakt mit allen Konten', () => {
  const peers = ['0676 1234567', '+43 676 1234567', '0043 676 1234567'].map((phone, i) => ({
    ...row, phone, customer_number:'K-00000' + i, mac_address:'02:10:20:30:40:5' + i,
  }));
  const result = exportContacts([...peers, {...row, phone:'+12025550123'}], 'AT');
  assert.deepEqual(result.counts, {contacts:2, skipped:0, withoutMac:0, shared:1});
  assert.equal(result.vcf.match(/BEGIN:VCARD/g)?.length, 2);
  assert.equal(result.vcf.match(/TEL;TYPE=CELL:\+436761234567/g)?.length, 1);
  assert.ok(result.vcf.includes('END:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\n'));
  const unfolded = result.vcf.replaceAll('\r\n ', '');
  const name = peers.map(c => c.customer_number + ' - ' + c.mac_address).join(' / ');
  assert.ok(unfolded.includes('N:;' + name + ';;;\r\nFN:' + name + '\r\n'));
});

test('Freie Kennungen behalten ihre Schreibweise und können keine vCard-Felder einschleusen', () => {
  for (const value of ['Name@example.invalid','abcdef012345','aa:BB:cc:11:22:ff']) {
    const result = exportContacts([{...row,mac_mode:'identifier',mac_address:value}], 'DE');
    assert.equal(result.counts.withoutMac, 0);
    assert.ok(result.vcf.includes('N:;K14215 - '+value+';;;\r\nFN:K14215 - '+value+'\r\n'));
  }
  const escaped=exportContacts([{...row,mac_mode:'identifier',mac_address:'A,B;C\\D\r\nTEL:1234'}],'DE');
  assert.ok(escaped.vcf.includes('FN:K14215 - A\\,B\\;C\\\\D TEL:1234\r\n'));
  const missing=exportContacts([{...row,mac_address:''}],'DE');
  assert.equal(missing.counts.withoutMac,1);
  assert.ok(missing.vcf.includes('FN:K14215\r\n'));
});

test('Leere, nicht eindeutige oder ungültige Telefonnummern und Festnetz ergeben keine leeren Karten', () => {
  const rows = ['', '123', '6761234567', 'unbekannt', '+4312345678', '+436761234567 ext. 1'].map(phone => ({...row, phone}));
  assert.deepEqual(exportContacts(rows, 'AT'), {
    vcf:'', counts:{contacts:0, skipped:rows.length, withoutMac:0, shared:0},
  });
});

test('Auch alte Kundennummern können keine vCard-Felder einschleusen und bleiben UTF-8-sicher gefaltet', () => {
  const customer_number = 'Ü'.repeat(44) + ',;\\\r\nTEL:+1234';
  const {vcf} = exportContacts([{...row, customer_number}], 'DE');
  assert.ok(vcf.includes('\r\n '));
  assert.ok(vcf.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.doesNotMatch(vcf, /\r\nTEL:|\uFFFD/);
  const unfolded = vcf.replaceAll('\r\n ', '');
  assert.equal(unfolded.split('\r\n').length, 7);
  assert.ok(unfolded.includes('FN:' + 'Ü'.repeat(44) + '\\,\\;\\\\ TEL:+1234 - 02:1A:22:33:4B:55'));
});
