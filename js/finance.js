// الحسابات الكبيرة: الربح الصافي، نصيب الشريكين، رصيد الصندوق
import { db, computeSale, computeExpense, isoDay, addMonths, addDays } from './db.js';
import { activeIn } from './views/payroll.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
export const SHARE = 0.5;   // 50% لكل شريك

// تكلفة الرواتب لكل شهر (صافي + أعباء)
export async function payrollByMonth(fromYm, toYm) {
  const thisMonth = isoDay().slice(0, 7);
  const [emps, rows] = await Promise.all([
    db.rows('employees'),
    db.rows('payroll_months', { gte: { month: fromYm }, lte: { month: toYm } }),
  ]);
  const out = {};
  for (let ym = fromYm; ym <= toYm; ym = addMonths(ym, 1)) {
    let net = 0, charges = 0;
    if (ym <= thisMonth) for (const e of emps) {
      const row = rows.find(r => String(r.employee_id) === String(e.id) && r.month === ym);
      if (row) { net += Number(row.net_due); charges += Number(row.charges); }
      else if (activeIn(e, ym)) { net += Number(e.monthly_net); charges += Number(e.monthly_charges); }
    }
    out[ym] = { net: r2(net), charges: r2(charges), total: r2(net + charges) };
  }
  return out;
}

export async function payrollCost(fromYm, toYm) {
  const by = await payrollByMonth(fromYm, toYm);
  const t = Object.values(by).reduce((a, v) => ({ net: a.net + v.net, charges: a.charges + v.charges }), { net: 0, charges: 0 });
  return { net: r2(t.net), charges: r2(t.charges), total: r2(t.net + t.charges) };
}

// سلسلة شهرية (للرسوم البيانية): المبيعات، المصاريف، الرواتب، العمولات، الربح
export async function monthlySeries(fromYm, toYm) {
  const from = fromYm + '-01', to = addDays(addMonths(toYm, 1) + '-01', -1);
  const [sales, expenses, payroll] = await Promise.all([
    db.listSales(from, to), db.listExpenses(from, to), payrollByMonth(fromYm, toYm),
  ]);
  const months = {};
  for (let ym = fromYm; ym <= toYm; ym = addMonths(ym, 1))
    months[ym] = { ym, salesTtc: 0, salesHt: 0, expHt: 0, comm: 0, payroll: payroll[ym].total, profit: 0, days: 0 };
  for (const x of sales) {
    if (x.closed) continue;
    const m = months[x.day.slice(0, 7)]; if (!m) continue;
    const c = computeSale(x);
    m.salesTtc += c.total; m.salesHt += c.ht; m.comm += c.commUberHt + c.commCb; m.days++;
  }
  for (const e of expenses) { const m = months[e.day.slice(0, 7)]; if (m) m.expHt += computeExpense(e).ht; }
  for (const m of Object.values(months)) {
    for (const k of ['salesTtc', 'salesHt', 'expHt', 'comm']) m[k] = r2(m[k]);
    m.profit = r2(m.salesHt - m.expHt - m.payroll - m.comm);
  }
  return { list: Object.values(months), sales };
}

// بداية الفترة: هذا الشهر، هذه السنة، أو منذ البداية
export async function periodRange(period) {
  const today = isoDay();
  if (period === 'month') return [today.slice(0, 7) + '-01', today];
  if (period === 'year') return [today.slice(0, 4) + '-01-01', today];
  const s = await db.getSettings();
  const first = s.start_date || (await db.firstSaleDay()) || today;
  return [first, today];
}

// الربح الصافي = المبيعات HT − المصاريف HT − الرواتب − العمولات (بدون TVA المسترجعة)
export async function computeProfit(from, to) {
  const [sales, expenses, withdrawals] = await Promise.all([
    db.listSales(from, to), db.listExpenses(from, to),
    db.rows('partner_withdrawals', { gte: { day: from }, lte: { day: to }, order: [['day', false], ['id', false]] }),
  ]);
  const payroll = await payrollCost(from.slice(0, 7), to.slice(0, 7));
  let salesTtc = 0, salesHt = 0, commUber = 0, commCb = 0;
  for (const s of sales) {
    if (s.closed) continue;
    const c = computeSale(s);
    salesTtc += c.total; salesHt += c.ht; commUber += c.commUberHt; commCb += c.commCb;
  }
  let expHt = 0;
  for (const e of expenses) expHt += computeExpense(e).ht;
  const commissions = r2(commUber + commCb);
  const profit = r2(salesHt - expHt - payroll.total - commissions);

  const partners = db.partners();
  const byPartner = partners.map(p => {
    const withdrawn = r2(withdrawals.filter(w => w.partner_id === p.id).reduce((a, w) => a + Number(w.amount), 0));
    const share = r2(profit * SHARE);
    return { ...p, share, withdrawn, remaining: r2(share - withdrawn) };
  });
  // التسوية: من سحب أكثر يعطي الآخر نصف الفرق
  let settle = null;
  if (byPartner.length === 2) {
    const [a, b] = byPartner;
    const diff = r2(a.withdrawn - b.withdrawn);
    if (Math.abs(diff) >= 0.01) {
      const [more, less] = diff > 0 ? [a, b] : [b, a];
      settle = { from: more, to: less, give: r2(Math.abs(diff) / 2), orTake: r2(Math.abs(diff)) };
    }
  }
  return {
    from, to, salesTtc: r2(salesTtc), salesHt: r2(salesHt), expHt: r2(expHt),
    payroll, commUber: r2(commUber), commCb: r2(commCb), commissions, profit,
    withdrawals, byPartner, settle, nSales: sales.length,
  };
}

// المصروف التراكمي (خانة شهرية لمورد) يحمل في ملاحظته سطوراً مثل "07/12: 83 €".
// نفصله إلى دفعاته حسب تاريخ كل دفعة، حتى لا تُحسب على البنك أو الصندوق دفعة قديمة (قبل رصيد البداية) من جديد.
export function expensePieces(x, from, to) {
  const ttc = computeExpense(x).ttc;
  const yr = x.day.slice(0, 4);
  const pieces = [];
  for (const m of String(x.note || '').matchAll(/^(\d\d)\/(\d\d): ([\d.,]+) €\s*$/gm)) {
    pieces.push({ day: `${yr}-${m[2]}-${m[1]}`, amount: Number(m[3].replace(',', '.')) });
  }
  const total = pieces.reduce((a, p) => a + p.amount, 0);
  // إن كان مجموع السطور أقل من مبلغ المصروف (فرق صغير أو سطر ناقص) فالفرق يُنسب لآخر دفعة
  if (pieces.length >= 2 && total <= ttc + 0.05 && ttc - total <= 5) {
    pieces[pieces.length - 1].amount = Math.round((pieces[pieces.length - 1].amount + (ttc - total)) * 100) / 100;
  }
  const ok = pieces.length >= 2 && Math.abs(pieces.reduce((a, p) => a + p.amount, 0) - ttc) < 0.05;
  const list = ok ? pieces : [{ day: x.day, amount: ttc }];
  return list.filter(p => p.day >= from && p.day <= to);
}

// رصيد الصندوق منذ رصيد البداية
export async function computeCash() {
  const s = await db.getSettings();
  const opening = s.cash_opening;
  if (!opening || !opening.day) return null;
  const from = opening.day, to = isoDay();
  const [sales, expenses, pays, withdrawals, moves] = await Promise.all([
    db.listSales(from, to), db.listExpenses(from, to),
    db.rows('payroll_payments', { gte: { day: from }, lte: { day: to } }),
    db.rows('partner_withdrawals', { gte: { day: from }, lte: { day: to } }),
    db.rows('cash_movements', { gte: { day: from }, lte: { day: to } }),
  ]);
  const ev = [];   // كل حركة نقدية: { day, kind, label, amount(+/-), ref }
  for (const x of sales) if (!x.closed && Number(x.esp)) ev.push({ day: x.day, kind: 'sales', amount: Number(x.esp), ref: `#/sales/${x.day}` });
  for (const x of expenses) if (x.payment === 'cash') for (const p of expensePieces(x, from, to)) ev.push({ day: p.day, kind: 'expense', label: x.supplier, amount: -p.amount, ref: `#/expense/${x.id}` });
  for (const x of pays) if (x.payment === 'cash') ev.push({ day: x.day, kind: 'salary', employee_id: x.employee_id, month: x.month, amount: -Number(x.amount), ref: `#/employee/${x.employee_id}/${x.month}` });
  for (const x of withdrawals) if (x.payment === 'cash') ev.push({ day: x.day, kind: 'withdrawal', partner_id: x.partner_id, amount: -Number(x.amount), ref: '#/partners' });
  for (const x of moves) ev.push({ day: x.day, kind: x.kind, label: x.note, amount: x.kind === 'deposit' || x.kind === 'out' ? -Number(x.amount) : Number(x.amount), id: x.id, created_by: x.created_by });
  ev.sort((a, b) => b.day.localeCompare(a.day));
  const sum = k => r2(ev.filter(e => e.kind === k).reduce((a, e) => a + e.amount, 0));
  const balance = r2(Number(opening.amount) + ev.reduce((a, e) => a + e.amount, 0));
  return {
    opening, balance, events: ev,
    parts: {
      sales: sum('sales'), in: sum('in'), expense: sum('expense'), salary: sum('salary'),
      withdrawal: sum('withdrawal'), deposit: sum('deposit'), out: sum('out'), adjust: sum('adjust'),
    },
  };
}

// رصيد الحساب البنكي منذ رصيد البداية
export async function computeBank() {
  const s = await db.getSettings();
  const opening = s.bank_opening;
  if (!opening || !opening.day) return null;
  const from = opening.day, to = isoDay();
  const [sales, expenses, pays, withdrawals, cashMoves, moves] = await Promise.all([
    db.listSales(from, to), db.listExpenses(from, to),
    db.rows('payroll_payments', { gte: { day: from }, lte: { day: to } }),
    db.rows('partner_withdrawals', { gte: { day: from }, lte: { day: to } }),
    db.rows('cash_movements', { gte: { day: from }, lte: { day: to } }),
    db.rows('bank_movements', { gte: { day: from }, lte: { day: to } }),
  ]);
  const cbRate = Number(s.cb_rate ?? 0.5) / 100, uberRate = Number(s.uber_rate ?? 30) / 100;
  const ev = [];
  for (const x of sales) {
    if (x.closed) continue;
    if (Number(x.cb)) ev.push({ day: x.day, kind: 'sales_cb', amount: r2(Number(x.cb) * (1 - cbRate)), ref: `#/sales/${x.day}` });
    if (Number(x.uber_eats)) ev.push({ day: x.day, kind: 'sales_uber', amount: r2(Number(x.uber_eats) * (1 - uberRate)), ref: `#/sales/${x.day}` });
  }
  for (const x of expenses) if (x.payment !== 'cash') for (const p of expensePieces(x, from, to)) ev.push({ day: p.day, kind: 'expense', label: x.supplier, amount: -p.amount, ref: `#/expense/${x.id}` });
  for (const x of pays) if (x.payment === 'bank') ev.push({ day: x.day, kind: 'salary', amount: -Number(x.amount), ref: `#/employee/${x.employee_id}/${x.month}` });
  for (const x of withdrawals) if (x.payment !== 'cash') ev.push({ day: x.day, kind: 'withdrawal', amount: -Number(x.amount), ref: '#/partners' });
  for (const x of cashMoves) if (x.kind === 'deposit') ev.push({ day: x.day, kind: 'deposit', label: x.note, amount: Number(x.amount), ref: '#/cash' });
  for (const x of moves) ev.push({ day: x.day, kind: x.kind, label: x.note, amount: x.kind === 'out' ? -Number(x.amount) : Number(x.amount), id: x.id, created_by: x.created_by });
  ev.sort((a, b) => b.day.localeCompare(a.day));
  const sum = k => r2(ev.filter(e => e.kind === k).reduce((a, e) => a + e.amount, 0));
  const balance = r2(Number(opening.amount) + ev.reduce((a, e) => a + e.amount, 0));
  return { opening, balance, events: ev, parts: Object.fromEntries(['sales_cb', 'sales_uber', 'deposit', 'in', 'expense', 'salary', 'withdrawal', 'out', 'adjust'].map(k => [k, sum(k)])) };
}


// ما تملكه الشراكة فعلاً الآن: الصندوق والبنك منفصلين، ونصيب كل شريك من كل منهما
// (السحوبات بعد تاريخ البداية تُضاف ثم تُخصم من صاحبها حتى لا يُظلَم أحد)
export async function computeHoldings() {
  const [cash, bank, wd] = await Promise.all([computeCash(), computeBank(), db.rows('partner_withdrawals', {})]);
  const partners = db.partners();
  const chan = (res, key) => {
    if (!res) return null;
    const od = res.opening?.day || '0000-00-00';
    const list = wd.filter(w => (w.payment === 'cash' ? 'cash' : 'bank') === key && w.day >= od);
    const totalW = list.reduce((a, w) => a + Number(w.amount), 0);
    return { balance: res.balance, shares: Object.fromEntries(partners.map(p => {
      const mine = list.filter(w => w.partner_id === p.id).reduce((a, w) => a + Number(w.amount), 0);
      return [p.id, r2((res.balance + totalW) * SHARE - mine)];
    })) };
  };
  const c = chan(cash, 'cash'), b = chan(bank, 'bank');
  if (!c && !b) return null;
  return {
    cash: c, bank: b,
    total: r2((c?.balance || 0) + (b?.balance || 0)),
    byPartner: partners.map(p => ({ ...p, cash: c?.shares[p.id] ?? null, bank: b?.shares[p.id] ?? null,
      total: r2((c?.shares[p.id] || 0) + (b?.shares[p.id] || 0)) })),
  };
}
