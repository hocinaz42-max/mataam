import { t, fmtMoney, fmtMonth, fmtDays, getLang } from '../i18n.js';
import { db, METHODS, computeSale, isoDay, addDays, addMonths } from '../db.js';
import { monthlySeries, computeCash } from '../finance.js';
import { computeMonthTva } from './tva.js';
import { computeInsights } from '../insights.js';
import { loadScript } from '../lazy.js';
import { $, esc, live } from '../ui.js';

// ألوان طرق الدفع (مُختبرة لعمى الألوان، بنفس الترتيب في كل التطبيق)
export const METHOD_COLORS = { cb: '#257de0', esp: '#f47230', uber_eats: '#00b894', livraison: '#f2a600', ticket_restaurant: '#ee7fac' };
const BLUE = '#257de0', ORANGE = '#f47230';
const r2 = n => Math.round(n * 100) / 100;

function delta(now, before) {
  if (!before) return '';
  const p = Math.round((now - before) / before * 100);
  const cls = p >= 0 ? 'up' : 'down';
  return `<span class="delta ${cls}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</span>`;
}

export async function renderHome(view) {
  const today = isoDay();
  const thisMonth = today.slice(0, 7);
  const { list: allMonths, sales } = await monthlySeries(addMonths(thisMonth, -11), thisMonth);
  // نبدأ الرسوم من أول شهر فيه مبيعات (بدون أشهر فارغة قبل بداية استعمال التطبيق)
  const firstIdx = allMonths.findIndex(m => m.days > 0);
  const months = firstIdx > 0 ? allMonths.slice(firstIdx) : allMonths;
  const byDay = Object.fromEntries(sales.map(s => [s.day, s]));
  const tot = d => { const s = byDay[d]; return s && !s.closed ? computeSale(s).total : 0; };
  const sumRange = (a, b) => { let x = 0; for (let d = a; d <= b; d = addDays(d, 1)) x += tot(d); return r2(x); };

  // اليوم / الأسبوع / الشهر مع المقارنة بنفس الفترة السابقة
  const dow = (new Date(today + 'T12:00:00').getDay() + 6) % 7;          // 0 = الاثنين
  const weekStart = addDays(today, -dow);
  const prevMonth = addMonths(thisMonth, -1);
  const prevMonthDays = new Date(Number(prevMonth.slice(0, 4)), Number(prevMonth.slice(5)), 0).getDate();
  // إذا لم يُسجَّل اليوم بعد: نقارن حتى البارحة فقط (حتى لا يظهر هبوط وهمي)
  const recorded = !!byDay[today];
  const end = recorded ? today : addDays(today, -1);
  const endDom = Number(end.slice(8));
  const k = {
    today: tot(today), todayPrev: tot(addDays(today, -7)), recorded,
    week: end >= weekStart ? sumRange(weekStart, end) : 0,
    weekPrev: end >= weekStart ? sumRange(addDays(weekStart, -7), addDays(end, -7)) : 0,
    month: end.startsWith(thisMonth) ? sumRange(thisMonth + '-01', end) : 0,
    monthPrev: end.startsWith(thisMonth) ? sumRange(prevMonth + '-01', `${prevMonth}-${String(Math.min(endDom, prevMonthDays)).padStart(2, '0')}`) : 0,
  };

  // أيام ناقصة (آخر 90 يوماً)
  const settings = await db.getSettings();
  const yesterday = addDays(today, -1);
  let start = settings.start_date || (sales[0] && sales[0].day);
  let missing = 0;
  if (start) {
    if (start < addDays(today, -90)) start = addDays(today, -90);
    for (let d = start; d <= yesterday; d = addDays(d, 1)) if (!byDay[d]) missing++;
  }

  // أفضل أيام الأسبوع (آخر 90 يوماً، معدّل الأيام المفتوحة)
  const wd = Array.from({ length: 7 }, () => ({ sum: 0, n: 0 }));
  for (const s of sales) {
    if (s.closed || s.day < addDays(today, -90)) continue;
    const i = (new Date(s.day + 'T12:00:00').getDay() + 6) % 7;
    wd[i].sum += computeSale(s).total; wd[i].n++;
  }
  const wdAvg = wd.map(w => (w.n ? r2(w.sum / w.n) : 0));
  const wdMax = Math.max(...wdAvg);
  const loc = getLang() === 'ar' ? 'ar-u-nu-latn' : 'fr-FR';
  const wdName = i => new Date(2024, 0, 1 + i).toLocaleDateString(loc, { weekday: 'long' });   // 1/1/2024 = اثنين

  // نسبة كل طريقة دفع هذا الشهر
  const perMethod = Object.fromEntries(METHODS.map(m => [m, 0]));
  for (const s of sales) if (s.day.startsWith(thisMonth) && !s.closed) for (const m of METHODS) perMethod[m] += Number(s[m]) || 0;
  const pmTotal = Object.values(perMethod).reduce((a, b) => a + b, 0);

  const cur = months[months.length - 1];
  const [cash, tva, ins] = await Promise.all([computeCash(), computeMonthTva(thisMonth),
    computeInsights().catch(e => { console.error('insights', e); return null; })]);

  view.innerHTML = `
    <h2 class="page-title">🏠 ${t('homeTitle')}</h2>

    ${!k.recorded ? `<a class="card cta" href="#/sales">🧾 ${t('recordToday')}<small>${t('notRecorded')}</small></a>` : ''}
    ${missing ? `<a class="card alert" href="#/sales"><b>⚠️ ${esc(t('missingTitle', { n: fmtDays(missing) }))}</b><small>${t('missingHint')}</small></a>` : ''}

    <section class="kpis">
      <div class="kpi"><small>${t('today')}</small>${k.recorded
        ? `<b>${fmtMoney(k.today)}</b>${delta(k.today, k.todayPrev)}<em>${t('vsLastWeekDay')}</em>`
        : `<b class="muted">—</b><em>${t('notRecorded')}</em>`}</div>
      <div class="kpi"><small>${t('thisWeek')}</small><b>${fmtMoney(k.week)}</b>${delta(k.week, k.weekPrev)}<em>${t('vsLastWeek')}</em></div>
      <div class="kpi wide"><small>${t('thisMonth')}</small><b>${fmtMoney(k.month)}</b>${delta(k.month, k.monthPrev)}<em>${t('vsLastMonth')}</em></div>
    </section>

    <section class="kpis three">
      <a class="kpi" href="#/cash"><small>💶 ${t('cashTile')}</small><b>${cash ? fmtMoney(cash.balance) : '—'}</b></a>
      <a class="kpi" href="#/tva"><small>🏛️ ${t('tvaShort')}</small><b>${fmtMoney(tva.toPay)}</b></a>
      <a class="kpi" href="#/partners/month"><small>📈 ${t('profitMonth')}</small><b class="${cur.profit < 0 ? 'neg-txt' : ''}">${fmtMoney(cur.profit)}</b></a>
    </section>

    ${ins?.ready ? `<a class="card ins-home" href="#/insights"><span>🔮 ${t(ins.profit < 0 ? 'insLoss' : 'insProfit')}<small>${t('insOpen')}</small></span><b class="${ins.profit < 0 ? 'neg-txt' : 'pos-txt'}">${fmtMoney(ins.profit)}</b></a>` : ''}

    <section class="card">
      <h3>📅 ${t('dailyThisMonth')}</h3>
      <div class="chart-box" dir="ltr"><canvas id="chDaily" role="img" aria-label="${t('dailyThisMonth')}"></canvas></div>
    </section>

    <section class="card">
      <h3>📊 ${t('monthsCompare')}</h3>
      <div class="chart-box" dir="ltr"><canvas id="chMonths" role="img" aria-label="${t('monthsCompare')}"></canvas></div>
    </section>

    <section class="card">
      <h3>📈 ${t('profitByMonth')}</h3>
      <p class="muted small"><span class="key" style="background:${BLUE}"></span> ${t('netProfit')} &nbsp; <span class="key" style="background:${ORANGE}"></span> ${t('netLoss')}</p>
      <div class="chart-box" dir="ltr"><canvas id="chProfit" role="img" aria-label="${t('profitByMonth')}"></canvas></div>
    </section>

    <section class="card">
      <h3>⭐ ${t('bestDays')}</h3>
      <p class="muted small">${t('bestDaysHint')}</p>
      ${wdAvg.map((v, i) => `
        <div class="bar-row">
          <span class="bl">${esc(wdName(i))}${v && v === wdMax ? ' ⭐' : ''}</span>
          <span class="bar"><i style="width:${wdMax ? Math.round(v / wdMax * 100) : 0}%;background:${v === wdMax ? BLUE : '#9ec5f0'}"></i></span>
          <span class="bv">${wd[i].n ? fmtMoney(v) : `<small class="muted">${t('closedLabel')}</small>`}</span>
        </div>`).join('')}
    </section>

    <section class="card">
      <h3>💳 ${t('methodsShare')}</h3>
      ${METHODS.map(m => {
        const pct = pmTotal ? Math.round(perMethod[m] / pmTotal * 100) : 0;
        return `<div class="bar-row">
          <span class="bl"><span class="key" style="background:${METHOD_COLORS[m]}"></span> ${t(m)}</span>
          <span class="bar"><i style="width:${pct}%;background:${METHOD_COLORS[m]}"></i></span>
          <span class="bv">${pct}% <small>${fmtMoney(perMethod[m])}</small></span>
        </div>`;
      }).join('')}
    </section>
  `;

  // ---------- الرسوم (Chart.js) ----------
  await loadScript('vendor/chart.min.js');
  if (!view.isConnected) return;
  const C = window.Chart;
  C.defaults.font.family = 'Cairo, system-ui, sans-serif';
  C.defaults.color = '#6b7280';
  const money = v => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v);
  const compact = v => (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' k€' : v + ' €');
  const base = (labels, titles) => ({
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    plugins: {
      legend: { display: false },
      tooltip: {
        rtl: getLang() === 'ar', displayColors: false, padding: 10,
        callbacks: { title: items => titles[items[0].dataIndex], label: c => money(c.parsed.y) },
      },
    },
    scales: {
      x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 6 } },
      y: { grid: { color: '#f1e4d6' }, border: { display: false }, ticks: { callback: compact, maxTicksLimit: 5 } },
    },
  });
  const bar = (data, color) => ({ data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22, categoryPercentage: 0.8, barPercentage: 0.9 });

  // 1) مبيعات كل يوم هذا الشهر
  const days = [];
  for (let d = thisMonth + '-01'; d.startsWith(thisMonth) && d <= today; d = addDays(d, 1)) days.push(d);
  const dayTitle = d => new Date(d + 'T12:00:00').toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' });
  const charts = [];
  charts.push(new C($('#chDaily'), { type: 'bar',
    data: { labels: days.map(d => Number(d.slice(8))), datasets: [bar(days.map(tot), BLUE)] },
    options: base(days, days.map(dayTitle)) }));

  // 2) مبيعات كل شهر (12 شهراً)
  const mLabel = ym => new Date(ym + '-15T12:00:00').toLocaleDateString(loc, { month: 'short' });
  charts.push(new C($('#chMonths'), { type: 'bar',
    data: { labels: months.map(m => mLabel(m.ym)), datasets: [bar(months.map(m => m.salesTtc), BLUE)] },
    options: base(months, months.map(m => fmtMonth(m.ym))) }));

  // 3) الربح كل شهر: أزرق للربح، برتقالي للخسارة
  charts.push(new C($('#chProfit'), { type: 'bar',
    data: { labels: months.map(m => mLabel(m.ym)), datasets: [bar(months.map(m => m.profit), months.map(m => (m.profit < 0 ? ORANGE : BLUE)))] },
    options: base(months, months.map(m => fmtMonth(m.ym))) }));

  live(tb => { if (view.isConnected && ['daily_sales', 'expenses', 'payroll_months', 'employees'].includes(tb)) renderHome(view); });
  return () => charts.forEach(c => c.destroy());
}
