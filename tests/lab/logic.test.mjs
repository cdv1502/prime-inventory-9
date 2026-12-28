import { totalFor, zohoAdjustmentRows, zohoAdjustmentCsv, category } from '../../logic.js';
const E = [{ id: 'a', ref: 'X', op: 'count', qty: 3, at: '1', state: 'ok' }, { id: 'b', ref: 'X', op: 'count', qty: 2, at: '2', state: 'ok' },
  { id: 'v', ref: 'X', op: 'void', target: 'a', at: '3', state: 'rejected' }];
console.log('rejected void ignored:', totalFor(E, 'X') === 5);
const rep = { campaign: { name: 'C', mode: 'official' }, rows: [
  { zoho_id: '1', kind: 'eligible', name: 'A', counted: 10, zoho: 12, mov_ajuste: -2, zunit: 'CASE' },
  { zoho_id: '2', kind: 'eligible', name: 'B, "x"', counted: 4, zoho: 4, mov_ajuste: 3, zunit: 'CASE' },
  { zoho_id: '3', kind: 'eligible', name: '=CMD', counted: 1, zoho: 0 },
  { zoho_id: null, zstatus: 'new_in_count', kind: 'eligible', name: 'N', counted: 4 }]};
const rows = zohoAdjustmentRows(rep, { date: 'D', reference: 'R' });
console.log(rows.map(r => r[7] + ':' + r[5]).join(' '), '| expect B:-3 =CMD:1 (A matches after move)');
console.log(zohoAdjustmentCsv(rows));
const csv = zohoAdjustmentCsv(rows).split('\r\n')[0].split(',');
console.log('formato que Zoho aceptó:', csv.length === 14 && !csv.includes('New Quantity on Hand') && rows.every(r => r.length === 14 && r[1] === 'Draft' && r[11] === 'Cost of Goods Sold' && r[4] === rows[0][4]));
