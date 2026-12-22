// توقّع نهاية الشهر ونقطة التعادل: قراءة فقط، لا يكتب شيئاً في قاعدة البيانات
import { db, computeSale, computeExpense, isoDay, addDays, addMonths, monthRange } from './db.js';
import { expensePieces, SHARE } from './finance.js';
import { freqRow } from './views/expenses.js';
import { activeIn, rateFor } from './views/payroll.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
export const VARIABLE = ['food', 'drinks', 'packaging'];   // مشتريات تزيد كلما زادت المبيعات
export const MIN_DAYS = 7;
const dow = d => new Date(d + 'T12:00:00').getDay();
const count = (a, b) => { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) n++; return n; };
const max = (a, b) => (a > b ? a : b);

export async function computeInsights(today = isoDay()) {
  const ym = today.slice(0, 7);
  const [first, last] = monthRange(ym);
  const prevYm = addMonths(ym, -1), [prevFirst, prevLast] = monthRange(prevYm);
  const hist = addDays(today, -90);
  const [settings, sales, expenses, firstSale, emps, payRows, work] = await Promise.all([
    db.getSettings(), db.listSales(hist < first ? hist : first, today), db.listExpenses(prevFirst, last), db.firstSaleDay(),
    db.rows('employees'), db.rows('payroll_months', { eq: { month: ym } }),
    db.rows('work_days', { gte: { day: first }, lte: { day: today } }),
  ]);
  const byDay = Object.fromEntries(sales.map(s => [s.day, s]));
  // اليوم لا يُحسب إلا بعد تسجيله
  const end = byDay[today] ? today : addDays(today, -1);
  const start = max(first, firstSale || first);
  const rec = sales.filter(s => s.day >= start && s.day <= end);
  const goal = Number(settings.profit_goal) || 0;
  const base = { ym, start, end, last, goal, nRec: rec.length, prevYm };
  if (rec.length < MIN_DAYS || end < start) return { ...base, ready: false };

  // المعدّل المتوقع لكل يوم من أيام الأسبوع (آخر 90 يوماً، اليوم المغلق = 0)
  const wd = Array.from({ length: 7 }, () => ({ sum: 0, n: 0, open: 0 }));
  for (const s of sales) {
    const w = wd[dow(s.day)]; w.n++;
    if (!s.closed) { w.open++; w.sum += computeSale(s).total; }
  }
  const all = wd.reduce((a, w) => ({ sum: a.sum + w.sum, n: a.n + w.n, open: a.open + w.open }), { sum: 0, n: 0, open: 0 });
  const expect = d => { const w = wd[dow(d)].n ? wd[dow(d)] : all; return { ttc: w.sum / w.n, open: w.open / w.n }; };

  // المبيعات: المسجّلة، ثم تقدير الأيام الناقصة والقادمة
  let recTtc = 0, recHt = 0, comm = 0, openRec = 0, missing = 0, doneTtc = 0, projTtc = 0, openDays = 0;
  for (const s of rec) {
    if (s.closed) continue;
    const c = computeSale(s);
    recTtc += c.total; recHt += c.ht; comm += c.commUberHt + c.commCb; openRec++;
  }
  if (!recHt) return { ...base, ready: false };
  for (let d = start; d <= last; d = addDays(d, 1)) {
    const s = byDay[d];
    let v, o;
    if (s && d <= end) { v = s.closed ? 0 : computeSale(s).total; o = s.closed ? 0 : 1; }
    else { const e = expect(d); v = e.ttc; o = e.open; if (d <= end) missing++; }
    projTtc += v; openDays += o; if (d <= end) doneTtc += v;
  }
  const k = recTtc / recHt;                       // TTC ÷ HT
  const projHt = projTtc / k, doneHt = doneTtc / k;

  const elapsed = count(start, end), span = count(start, last);
  const share = span / count(first, last);        // إذا بدأ التسجيل وسط الشهر: جزء فقط من مصاريف الشهر

  // المصاريف: مشتريات (متغيّرة) / شهرية ثابتة / أسبوعية ثابتة
  let supplies = 0, monthly = 0, weekly = 0;
  for (const e of expenses) {
    if (e.day < first) continue;
    const c = computeExpense(e), ratio = c.ttc ? c.ht / c.ttc : 1;
    const variable = VARIABLE.includes(e.category);
    if (!variable && freqRow(settings, e) === 'm') { monthly += c.ht; continue; }
    const ht = expensePieces(e, start, end).reduce((a, p) => a + p.amount, 0) * ratio;
    if (variable) supplies += ht; else weekly += ht;
  }
  const other = monthly * share + weekly / elapsed * span;

  // الرواتب المتوقعة لكامل الفترة
  let payroll = 0;
  for (const e of emps) {
    const row = payRows.find(r => String(r.employee_id) === String(e.id));
    if (!row && !activeIn(e, ym)) continue;
    const gone = e.end_date && e.end_date <= end;
    const mine = work.filter(w => String(w.employee_id) === String(e.id) && w.day >= start && w.day <= end);
    const done = mine.reduce((a, w) => a + Number(w.amount), 0);
    if (e.pay_type === 'day') {
      const free = Number(e.bank_days) || 0;
      let left = 0;
      if (!gone) for (let d = addDays(end, 1); d <= last; d = addDays(d, 1)) if (Number(d.slice(8)) > free) left++;
      const avgRate = mine.length ? mine.reduce((a, w) => a + rateFor(e, w.day), 0) / mine.length : 0;
      payroll += (Number(e.bank_amount) || 0) * share + done + left * (mine.length / elapsed) * avgRate;
    } else if (e.pay_type === 'week') {
      let left = 0;
      if (!gone && mine.length) for (let d = addDays(end, 1); d <= last; d = addDays(d, 1)) if (dow(d) === 1) left++;
      payroll += (Number(e.bank_amount) || 0) * share + done + left * rateFor(e, end);
    } else {
      payroll += (row ? Number(row.net_due) + Number(row.charges) : Number(e.monthly_net) + Number(e.monthly_charges)) * share;
    }
  }

  const suppliesRate = supplies / doneHt, commRate = comm / recHt;
  const parts = { supplies: suppliesRate * projHt, payroll, other, commissions: commRate * projHt };
  const profit = projHt - parts.supplies - parts.payroll - parts.other - parts.commissions;
  const margin = 1 - suppliesRate - commRate;      // ما يبقى من كل يورو مبيعات بعد المشتريات والعمولات
  // المبيعات اليومية (TTC) اللازمة ليأخذ كل شريك "each" في الشهر
  const needPerDay = each => (margin > 0.05 && openDays ? r2((payroll + other + each / SHARE * share) / margin * k / openDays) : null);

  // مقارنة كل صنف بنفس الأيام من الشهر الماضي (فقط إذا كان الشهر الماضي مسجّلاً من بدايته)
  let changes = null;
  if (firstSale && firstSale <= prevFirst && start === first) {
    const day = Math.min(Number(end.slice(8)), Number(prevLast.slice(8)));
    const pEnd = `${prevYm}-${String(day).padStart(2, '0')}`;
    const cat = {};
    for (const e of expenses) {
      const now = e.day >= first;
      const v = expensePieces(e, now ? first : prevFirst, now ? end : pEnd).reduce((a, p) => a + p.amount, 0);
      if (!v) continue;
      cat[e.category] ||= { now: 0, before: 0 };
      cat[e.category][now ? 'now' : 'before'] += v;
    }
    changes = Object.entries(cat).map(([key, v]) => ({ key, now: r2(v.now), before: r2(v.before), diff: r2(v.now - v.before) }))
      .filter(c => c.before > 0 && Math.abs(c.diff) >= 30 && Math.abs(c.diff) / c.before >= 0.15)
      .sort((a, b) => b.diff - a.diff);
  }

  return {
    ...base, ready: true, missing, partial: start !== first, noRent: !monthly,
    recTtc: r2(recTtc), projTtc: r2(projTtc), projHt: r2(projHt), avgDay: r2(recTtc / openRec),
    parts: Object.fromEntries(Object.entries(parts).map(([a, b]) => [a, r2(b)])),
    profit: r2(profit), each: r2(profit * SHARE), needPerDay, breakEven: needPerDay(0), changes,
  };
}
