// عمليات البنك المقروءة من صور Qonto: التصنيف ومنع التكرار
export const BANK_KINDS = ['cb_in', 'uber_in', 'other_in', 'card', 'debit', 'fee'];
export const BANK_IN = ['cb_in', 'uber_in', 'other_in'];

const amt = v => {
  const s = String(v ?? '').replace(/[^\d.,+\-−–]/g, '').replace(/[−–]/g, '-').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
export function kindOf(name, type, amount) {
  if (amount > 0) return /rapyd|sumup|zettle|worldline|stripe|adyen|\bCB\b|\bTPE\b/i.test(name) ? 'cb_in' : /uber/i.test(name) ? 'uber_in' : 'other_in';
  return /frais/i.test(type) || /additionnel/i.test(name) ? 'fee' : /carte/i.test(type) ? 'card' : 'debit';
}
// نفس العملية في صورتين مختلفتين تأخذ نفس الرقم؛ وعمليتان متطابقتان في صورة واحدة تبقيان اثنتين (#2)
export const bankOpId = (o, n) => `${o.day}-${o.time.replace(':', '')}-${o.amount < 0 ? 'o' : 'i'}${Math.round(Math.abs(o.amount) * 100)}${n ? '#' + n : ''}`;
export function uniqueOps(list) {
  const m = new Map();
  for (const o of list) if (!m.has(o.id)) m.set(o.id, o);
  return [...m.values()];
}
export function parseBank(r, shotDay) {
  const seen = {}, out = [];
  for (const x of Array.isArray(r.rows) ? r.rows : []) {
    const amount = amt(x.amount);
    const day = String(x.date ?? ''), tm = String(x.time ?? '').match(/^(\d{1,2})[:h](\d{2})$/);
    if (!amount) continue;
    const okDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && day <= shotDay;
    const name = String(x.name ?? '').trim().slice(0, 60) || '—';
    const o = { day: okDay ? day : shotDay, time: tm ? tm[1].padStart(2, '0') + ':' + tm[2] : '00:00', name, amount, kind: kindOf(name, String(x.type ?? ''), amount) };
    const id = bankOpId(o), n = seen[id] = (seen[id] || 0) + 1;
    out.push({ id: bankOpId(o, n > 1 ? n : ''), ...o });
  }
  return out;
}
