import { t, fmtMoney, fmtPct, fmtMonth, fmtDayShort } from '../i18n.js';
import { db, METHODS, computeSale, isoDay, addMonths, monthRange, addDays } from '../db.js';
import { $, esc, go, live } from '../ui.js';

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

  $('#prev').onclick = () => go(`#/month/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/month/${addMonths(ym, 1)}`);

  live(table => { if (table === 'daily_sales' && view.isConnected) renderMonth(view, ym); });
}
