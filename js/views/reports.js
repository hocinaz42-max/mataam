import { t, fmtMonth } from '../i18n.js';
import { isoDay, addMonths } from '../db.js';
import { $, esc, toast, go } from '../ui.js';

export async function renderReports(view, ymArg) {
  const thisMonth = isoDay().slice(0, 7);
  // افتراضياً: الشهر الماضي (هو الذي يُرسل للمحاسب عادة)
  const ym = /^\d{4}-\d{2}$/.test(ymArg || '') ? ymArg : addMonths(thisMonth, -1);

  view.innerHTML = `
    <h2 class="page-title">📊 ${t('reportsTile')}</h2>
    <header class="day-nav">
      <button class="round" id="prev">${document.dir === 'rtl' ? '→' : '←'}</button>
      <div class="day-title"><span>${esc(fmtMonth(ym))}</span></div>
      <button class="round" id="next" ${ym >= thisMonth ? 'disabled' : ''}>${document.dir === 'rtl' ? '←' : '→'}</button>
    </header>
    <p class="muted small center">${t('reportsHint')}</p>

    <button class="btn big rep xl" id="xl">📗 ${t('excelReport')}<small>${t('excelHint')}</small></button>
    <button class="btn big rep pdf" id="pdf">📕 ${t('pdfReport')}<small>${t('pdfHint')}</small></button>
    <a class="btn big rep tva" href="#/tva/${ym}">🏛️ ${t('tvaTitle')}<small>${t('tvaSummaryHint')}</small></a>

    <section class="card">
      <h3>💾 ${t('backupTitle')}</h3>
      <p class="muted small">${t('backupHint')}</p>
      <button class="btn wide" id="bk">💾 ${t('backupBtn')}</button>
    </section>
  `;

  const run = async (btn, fn) => {
    const old = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = `⏳ ${t('preparing')}`;
    try {
      const res = await fn();
      if (res === 'downloaded') toast(t('fileReady'));
    } catch (e) { console.error(e); toast(t('exportError'), 'err'); }
    finally { btn.disabled = false; btn.innerHTML = old; }
  };
  $('#xl').onclick = () => run($('#xl'), async () => (await import('../report.js')).exportExcel(ym));
  $('#pdf').onclick = () => run($('#pdf'), async () => (await import('../report.js')).exportPdf(ym));
  $('#bk').onclick = () => run($('#bk'), async () => (await import('../report.js')).exportBackup());
  $('#prev').onclick = () => go(`#/reports/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/reports/${addMonths(ym, 1)}`);
}
