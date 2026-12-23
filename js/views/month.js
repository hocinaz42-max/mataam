import { t, fmtMoney, fmtPct, fmtMonth, fmtDayShort, catName } from '../i18n.js';
import { db, METHODS, computeSale, computeExpense, isoDay, addMonths, monthRange, addDays } from '../db.js';
import { $, esc, go, live } from '../ui.js';
import { payrollByMonth } from '../finance.js';
import { freqRow } from './expenses.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

// حساب الشهر بالتفصيل: المبيعات، العمولات، المصاريف حسب الصنف، الرواتب، الربح، والتوقع لآخر الشهر
async function monthBreakdown(ym, from, to, sales, settings) {
  const [expenses, cats, pay] = await Promise.all([db.listExpenses(from, to), db.listCategories(), payrollByMonth(ym, ym)]);
  const catBy = Object.fromEntries(cats.map(c => [c.key, c]));
  let salesHt = 0, comm = 0, openDays = 0, closedDays = 0;
  for (const r of sales) {
    if (r.closed) { closedDays++; continue; }
    const c = computeSale(r);
    salesHt += c.ht; comm += c.commUberHt + c.commCb; openDays++;
  }
  const perCat = {};
  let expHt = 0, expWeekly = 0;
  for (const e of expenses) {
    const ht = computeExpense(e).ht;
    expHt += ht; perCat[e.category] = (perCat[e.category] || 0) + ht;
    if (freqRow(settings, e) === 'w') expWeekly += ht;
  }
  const payroll = pay[ym] || { net: 0, charges: 0, total: 0 };
  const profit = r2(salesHt - comm - expHt - payroll.total);

  // التوقع: المطعم يعمل كل يوم، فنكمل الأيام الناقصة بمعدل الأيام المسجّلة
  // الأيام تُعدّ من تاريخ بداية استعمال التطبيق إن كان داخل هذا الشهر
  const today = isoDay();
  const first = settings.start_date && settings.start_date > from ? settings.start_date : from;
  const span = (a, z) => { let n = 0; for (let d = a; d <= z; d = addDays(d, 1)) n++; return n; };
  const daysInMonth = first > to ? 0 : span(first, to);
  const elapsed = first > to ? 0 : span(first, today < to ? today : to);
  const workDays = daysInMonth - closedDays;
  let fc = null;
  if (openDays && openDays < workDays) {
    const k = workDays / openDays;
    const fSales = salesHt * k, fComm = comm * k;
    // المشتريات الأسبوعية تستمر حتى آخر الشهر، والشهرية (كراء...) تبقى كما هي
    const fExp = expHt + (elapsed && elapsed < daysInMonth ? expWeekly * (daysInMonth / elapsed - 1) : 0);
    fc = { sales: r2(fSales), comm: r2(fComm), exp: r2(fExp), payroll: payroll.total, profit: r2(fSales - fComm - fExp - payroll.total) };
  }
  const missing = Math.max(0, elapsed - sales.filter(r => r.day >= first && r.day <= today).length);
  const catRows = Object.entries(perCat).sort((a, b) => b[1] - a[1]);
  const line = (label, v, cls = '') => `<div class="line ${cls}"><span>${label}</span><b>${fmtMoney(v)}</b></div>`;
  return `<section class="card mb">
    <h3>📊 ${t('mbTitle')}</h3>
    ${line('➕ ' + t('mbSales'), salesHt)}
    ${line('➖ ' + t('mbComm'), comm)}
    ${line('➖ ' + t('mbExp'), expHt)}
    ${catRows.map(([k, v]) => `<div class="line sub"><span>${catBy[k]?.icon || '📌'} ${esc(catName(catBy[k]))}</span><span>${fmtMoney(v)}</span></div>`).join('')}
    ${line('➖ ' + t('mbPayroll'), payroll.total)}
    <div class="line sub"><span>${t('mbNet')}</span><span>${fmtMoney(payroll.net)}</span></div>
    <div class="line sub"><span>${t('mbCharges')}</span><span>${fmtMoney(payroll.charges)}</span></div>
    <div class="line big ${profit >= 0 ? 'pos' : 'neg'}"><span>${t(profit >= 0 ? 'mbProfitNow' : 'mbLossNow')}</span><b>${fmtMoney(Math.abs(profit))}</b></div>
    ${missing ? `<div class="status todo"><small>⚠️ ${esc(t('mbMissing', { n: missing }))}</small></div>` : ''}
    ${fc ? `<div class="mb-fc">
      <h3>🔮 ${t('mbForecast')}</h3>
      ${line('➕ ' + t('mbSales'), fc.sales)}
      ${line('➖ ' + t('mbComm'), fc.comm)}
      ${line('➖ ' + t('mbExp'), fc.exp)}
      ${line('➖ ' + t('mbPayroll'), fc.payroll)}
      <div class="line big ${fc.profit >= 0 ? 'pos' : 'neg'}"><span>${t(fc.profit >= 0 ? 'mbProfitFc' : 'mbLossFc')}</span><b>${fmtMoney(Math.abs(fc.profit))}</b></div>
      <p class="muted small">${esc(t('mbForecastHint', { n: openDays, d: workDays }))}</p>
    </div>` : ''}
    <p class="muted small">${t('mbHint')}</p>
  </section>`;
}

const COLORS = { cb: 'm-cb', esp: 'm-esp', uber_eats: 'm-uber', livraison: 'm-liv', ticket_restaurant: 'm-tr' };

export async function renderMonth(view, ymArg) {
  const thisMonth = isoDay().slice(0, 7);
  const ym = /^\d{4}-\d{2}$/.test(ymArg || '') ? ymArg : thisMonth;
  const [from, to] = monthRange(ym);
  const [rows, settings] = await Promise.all([db.listSales(from, to), db.getSettings()]);
  const byDay = Object.fromEntries(rows.map(r => [r.day, r]));

  const sum = { total: 0, ht: 0, tva: 0, commUber: 0, commCb: 0, net: 0 };
  const perMethod = Object.fromEntries(METHODS.map(k => [k, 0]));
  let openDays = 0;
  for (const r of rows) {
    const c = computeSale(r);
    for (const k in sum) sum[k] += c[k];
    for (const k of METHODS) perMethod[k] += Number(r[k]) || 0;
    if (!r.closed) openDays++;
  }

  const today = isoDay();
  const start = settings.start_date || (rows[0] && rows[0].day) || today;
  const days = [];
  for (let d = to; d >= from; d = addDays(d, -1)) if (d <= today) days.push(d);

  view.innerHTML = `
    <header class="day-nav">
      <button class="round" id="prev">${document.dir === 'rtl' ? '→' : '←'}</button>
      <div class="day-title"><span>${esc(fmtMonth(ym))}</span></div>
      <button class="round" id="next" ${ym >= thisMonth ? 'disabled' : ''}>${document.dir === 'rtl' ? '←' : '→'}</button>
    </header>

    <section class="card totals">
      <div class="big-total"><span>${t('monthTotal')}</span><b>${fmtMoney(sum.total)}</b></div>
      <div class="line"><span>${t('ht')}</span><span>${fmtMoney(sum.ht)}</span></div>
      <div class="line"><span>${t('tva', { rate: fmtPct(settings.tva_rate) })}</span><span>${fmtMoney(sum.tva)}</span></div>
      ${sum.commUber ? `<div class="line neg"><span>${t('commUberM')}</span><span>${fmtMoney(-sum.commUber)}</span></div>` : ''}
      ${sum.commCb ? `<div class="line neg"><span>${t('commCbM')}</span><span>${fmtMoney(-sum.commCb)}</span></div>` : ''}
      <div class="line net"><span>${t('net')}</span><b>${fmtMoney(sum.net)}</b></div>
      <div class="stats">
        <div><small>${t('daysRecorded')}</small><b>${rows.length}</b></div>
        <div><small>${t('avgDay')}</small><b>${fmtMoney(openDays ? sum.total / openDays : 0)}</b></div>
      </div>
    </section>

    <div id="mbBox"></div>

    <section class="card">
      ${METHODS.map(k => {
        const pct = sum.total ? Math.round(perMethod[k] / sum.total * 100) : 0;
        return `<div class="bar-row">
          <span class="bl">${t(k)}</span>
          <span class="bar"><i class="${COLORS[k]}" style="width:${pct}%"></i></span>
          <span class="bv">${fmtMoney(perMethod[k])} <small>${pct}%</small></span>
        </div>`;
      }).join('')}
    </section>

    <section class="day-list">
      ${days.map(d => {
        const r = byDay[d];
        const isMissing = !r && d < today && d >= start;
        const cls = r ? (r.closed ? 'closed' : 'ok') : (isMissing ? 'missing' : 'empty');
        const val = r ? (r.closed ? `🔒 ${t('closedLabel')}` : fmtMoney(computeSale(r).total)) : (isMissing ? `⚠️ ${t('missing')}` : '—');
        const who = r ? `<small>${esc(db.nameOf(r.updated_by || r.created_by))}${r.photo_path ? ' · 📷' : ''}</small>` : '';
        return `<a class="day-row ${cls}" href="#/sales/${d}">
          <span>${esc(fmtDayShort(d))}${who}</span><b>${val}</b>
        </a>`;
      }).join('')}
    </section>
  `;

  monthBreakdown(ym, from, to, rows, settings)
    .then(html => { const b = $('#mbBox'); if (b) b.innerHTML = html; })
    .catch(e => console.error('breakdown', e));
  $('#prev').onclick = () => go(`#/month/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/month/${addMonths(ym, 1)}`);

  live(table => { if (['daily_sales', 'expenses', 'payroll_months', 'employees'].includes(table) && view.isConnected) renderMonth(view, ym); });
}
