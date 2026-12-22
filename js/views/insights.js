import { t, fmtMoney, fmtMonth, fmtDays, fmtDayShort, catName } from '../i18n.js';
import { db, parseAmount } from '../db.js';
import { computeInsights, MIN_DAYS } from '../insights.js';
import { $, esc, toast, live } from '../ui.js';

const eur0 = n => fmtMoney(Math.round(n)).replace(/,00/, '');
const PARTS = [['supplies', '#f47230'], ['payroll', '#9333ea'], ['other', '#64748b'], ['commissions', '#f2a600'], ['profit', '#16a34a']];

export async function renderInsights(view) {
  const [d, cats] = await Promise.all([computeInsights(), db.listCategories()]);
  const head = `<h2 class="page-title">🔮 ${t('insTitle')}</h2>`;
  if (!d.ready) {
    view.innerHTML = `${head}<section class="card center"><p><b>${esc(t('insNeedDays', { n: fmtDays(MIN_DAYS) }))}</b></p>
      <p class="muted">${esc(t('insHave', { n: d.nRec }))}</p><a class="btn big primary ins-btn" href="#/sales">🧾 ${t('recordToday')}</a></section>`;
    live(tb => { if (tb === 'daily_sales' && view.isConnected) renderInsights(view); });
    return;
  }
  const loss = d.profit < 0;
  const ok = d.breakEven != null && d.avgDay >= d.breakEven;
  const top = Math.max(d.avgDay, d.breakEven || 0) || 1;
  const all = { ...d.parts, profit: d.profit };
  const catOf = k => cats.find(c => c.key === k);

  view.innerHTML = `${head}
    <section class="card ins-hero ${loss ? 'loss' : ''}">
      <span>${t(loss ? 'insLoss' : 'insProfit')} · ${esc(fmtMonth(d.ym))}</span>
      <b>${eur0(Math.abs(d.profit))}</b>
      <span>${t('insEach')}: <strong>${eur0(d.each)}</strong></span>
      <small>${t('insSales')}: ${eur0(d.projTtc)} TTC · ${t('insSoFar')}: ${eur0(d.recTtc)}</small>
    </section>

    <section class="card">
      <h3>⚖️ ${t('insBreak')}</h3>
      ${d.breakEven == null ? `<p>${t('insNoBreak')}</p>` : `
      <div class="ins-cmp"><span>${t('insNeedDay')}</span><b>${eur0(d.breakEven)}</b><i style="width:${d.breakEven / top * 100}%;background:#64748b"></i></div>
      <div class="ins-cmp"><span>${t('insAvgDay')}</span><b>${eur0(d.avgDay)}</b><i style="width:${d.avgDay / top * 100}%;background:${ok ? '#16a34a' : '#dc2626'}"></i></div>
      <p class="status ${ok ? 'done' : 'todo'}">${esc(t(ok ? 'insAbove' : 'insBelow', { n: eur0(Math.abs(d.avgDay - d.breakEven)) }))}</p>`}
    </section>

    ${d.breakEven == null ? '' : `<section class="card">
      <h3>🎯 ${t('insGoal')}</h3>
      <label class="ins-goal"><span>${t('insGoalLbl')}</span>
        <input id="goal" inputmode="numeric" dir="ltr" placeholder="1500" value="${d.goal || ''}"></label>
      <p id="goalOut" class="ins-out" role="status"></p>
    </section>`}

    <section class="card">
      <h3>💶 ${t('ins100')}</h3>
      <p class="muted small">${t('ins100Hint')}</p>
      ${PARTS.map(([k, c]) => {
        const v = all[k] / d.projHt * 100;
        const neg = k === 'profit' && loss;
        return `<div class="bar-row"><span class="bl">${t(neg ? 'netLoss' : 'ins_' + k)}</span>
          <span class="bar"><i style="width:${Math.min(100, Math.abs(v))}%;background:${neg ? '#dc2626' : c}"></i></span>
          <span class="bv">${eur0(Math.abs(v))}</span></div>`;
      }).join('')}
    </section>

    <section class="card">
      <h3>🔎 ${t('insChanges')}</h3>
      ${d.changes == null ? `<p class="muted small">${esc(t('insNoPrev', { m: fmtMonth(d.prevYm) }))}</p>`
        : !d.changes.length ? `<p>✅ ${t('insStable')}</p>`
        : d.changes.map(c => `<div class="line ins-ch"><span>${esc(catOf(c.key)?.icon || '📌')} ${esc(catName(catOf(c.key)))}<small>${eur0(c.before)} ← ${eur0(c.now)}</small></span>
            <b class="${c.diff > 0 ? 'neg-txt' : 'pos-txt'}">${c.diff > 0 ? '▲ +' : '▼ −'}${eur0(Math.abs(c.diff))}</b></div>`).join('')}
    </section>

    <section class="card ins-notes">
      <h3>ℹ️ ${t('insHow')}</h3>
      <ul>
        <li>${t('insHow1')}</li>
        ${d.partial ? `<li>${esc(t('insPartial', { a: fmtDayShort(d.start), b: fmtDayShort(d.last) }))}</li>` : ''}
        ${d.missing ? `<li><b>${esc(t('insMissing', { n: fmtDays(d.missing) }))}</b></li>` : ''}
        ${d.noRent ? `<li><b>⚠️ ${t('insNoRent')}</b></li>` : ''}
        <li>${t('insHow2')}</li>
      </ul>
    </section>`;

  const inp = $('#goal');
  if (inp) {
    const draw = () => {
      const g = parseAmount(inp.value), n = g ? d.needPerDay(g) : null;
      const gap = n == null ? 0 : n - d.avgDay;
      $('#goalOut').innerHTML = n == null ? '' : `${t('insMustSell')} <b>${eur0(n)}</b> ${t('insPerDay')}<br><small>${esc(gap > 0 ? t('insGapMore', { n: eur0(gap) }) : t('insGapOk'))}</small>`;
    };
    inp.oninput = () => { inp.value = inp.value.replace(/[^\d.,]/g, ''); draw(); };
    inp.onchange = async () => {
      try { await db.saveSettings({ profit_goal: parseAmount(inp.value) }); toast(t('saved')); }
      catch (e) { console.error(e); toast(t('saveError'), 'err'); }
    };
    draw();
  }
  live(tb => {
    if (view.isConnected && document.activeElement !== $('#goal') && ['daily_sales', 'expenses', 'payroll_months', 'employees', 'work_days'].includes(tb)) renderInsights(view);
  });
}
