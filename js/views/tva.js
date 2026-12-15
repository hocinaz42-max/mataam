import { t, fmtMoney, fmtPct, fmtMonth, fmtDays, catName } from '../i18n.js';
import { db, computeSale, computeExpense, isoDay, addMonths, monthRange, addDays } from '../db.js';
import { $, esc, toast, go, live } from '../ui.js';

const r2 = n => Math.round(n * 100) / 100;

// حساب TVA الشهر (يُستعمل أيضاً لاحقاً في تصدير Excel/PDF)
export async function computeMonthTva(ym) {
  const [from, to] = monthRange(ym);
  const [sales, expenses, cats, settings] = await Promise.all([
    db.listSales(from, to), db.listExpenses(from, to), db.listCategories(), db.getSettings(),
  ]);

  const collected = {};   // نسبة ← { ttc, ht, tva }
  const uber = { ttc: 0, ht: 0, tva: 0 };   // TVA عمولة Uber Eats (مسترجعة)
  for (const s of sales) {
    if (s.closed) continue;
    const c = computeSale(s);
    uber.ttc += c.commUber; uber.ht += c.commUberHt; uber.tva += c.commUberTva;
    if (!c.total) continue;
    const k = Number(s.tva_rate);
    collected[k] ||= { ttc: 0, ht: 0, tva: 0 };
    collected[k].ttc += c.total; collected[k].ht += c.ht; collected[k].tva += c.tva;
  }
  const deductible = {};
  const byCat = {};
  let noPhoto = 0;
  for (const e of expenses) {
    const c = computeExpense(e);
    for (const [r, v] of Object.entries(c.byRate)) {
      deductible[r] ||= { ttc: 0, ht: 0, tva: 0 };
      deductible[r].ttc += v.ttc; deductible[r].ht += v.ht; deductible[r].tva += v.tva;
    }
    byCat[e.category] ||= { ttc: 0, ht: 0, tva: 0, n: 0 };
    byCat[e.category].ttc += c.ttc; byCat[e.category].ht += c.ht; byCat[e.category].tva += c.tva; byCat[e.category].n++;
    if (!e.photo_path) noPhoto++;
  }
  const tot = o => Object.values(o).reduce((a, v) => ({ ttc: a.ttc + v.ttc, ht: a.ht + v.ht, tva: a.tva + v.tva }), { ttc: 0, ht: 0, tva: 0 });
  const col = tot(collected), dedExp = tot(deductible);
  const ded = { ttc: dedExp.ttc + uber.ttc, ht: dedExp.ht + uber.ht, tva: dedExp.tva + uber.tva };
  for (const o of [col, ded, dedExp, uber, ...Object.values(collected), ...Object.values(deductible), ...Object.values(byCat)])
    for (const k of ['ttc', 'ht', 'tva']) o[k] = r2(o[k]);

  // أيام المبيعات الناقصة في هذا الشهر
  const yesterday = addDays(isoDay(), -1);
  let start = settings.start_date || (await db.firstSaleDay()) || from;
  if (start < from) start = from;
  const end = to < yesterday ? to : yesterday;
  const have = new Set(sales.map(s => s.day));
  let missingDays = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) if (!have.has(d)) missingDays++;

  return {
    ym, collected, deductible, col, ded, dedExp, uber, byCat, cats,
    toPay: r2(col.tva - ded.tva),
    nInvoices: expenses.length, noPhoto, missingDays,
  };
}

export async function renderTva(view, ymArg) {
  const thisMonth = isoDay().slice(0, 7);
  const ym = /^\d{4}-\d{2}$/.test(ymArg || '') ? ymArg : thisMonth;
  const d = await computeMonthTva(ym);
  const rates = o => Object.keys(o).map(Number).sort((a, b) => b - a);

  const table = (o, showZero) => `
    <table class="tbl">
      <tr><th>${t('rate')}</th><th>${t('base')}</th><th>TVA</th></tr>
      ${rates(o).filter(r => showZero || r > 0).map(r => `
        <tr><td>${fmtPct(r)}</td><td>${fmtMoney(o[r].ht)}</td><td>${fmtMoney(o[r].tva)}</td></tr>`).join('')}
    </table>`;

  view.innerHTML = `
    <header class="day-nav">
      <button class="round" id="prev">${document.dir === 'rtl' ? '→' : '←'}</button>
      <div class="day-title"><span>${t('tvaTitle')}<br><small>${esc(fmtMonth(ym))}</small></span></div>
      <button class="round" id="next" ${ym >= thisMonth ? 'disabled' : ''}>${document.dir === 'rtl' ? '←' : '→'}</button>
    </header>

    ${d.missingDays ? `<div class="card alert"><b>⚠️ ${esc(t('missingSalesDays', { n: fmtDays(d.missingDays) }))}</b></div>` : ''}

    <section class="card totals ${d.toPay >= 0 ? '' : 'green'}">
      <div class="big-total"><span>${d.toPay >= 0 ? t('tvaToPay') : t('tvaCredit')}</span><b>${fmtMoney(Math.abs(d.toPay))}</b></div>
      <div class="line"><span>➕ ${t('tvaCollected')}</span><span>${fmtMoney(d.col.tva)}</span></div>
      <div class="line"><span>➖ ${t('totalDeductible')}</span><span>${fmtMoney(d.ded.tva)}</span></div>
    </section>

    <section class="card">
      <h3>🧾 ${t('tvaCollected')}</h3>
      <div class="kv"><span>${t('salesTtc')}</span><b>${fmtMoney(d.col.ttc)}</b></div>
      ${rates(d.collected).length ? table(d.collected, true) : ''}
    </section>

    <section class="card">
      <h3>🛒 ${t('tvaDeductible')}</h3>
      <div class="kv"><span>${t('expensesTtc')}</span><b>${fmtMoney(d.dedExp.ttc)}</b></div>
      <div class="kv"><span>${t('countInvoices')}</span><b>${d.nInvoices}${d.noPhoto ? ` <small class="warn">(${esc(t('noPhotoCount', { n: d.noPhoto }))})</small>` : ''}</b></div>
      ${rates(d.deductible).length ? table(d.deductible, true) : ''}
      ${d.uber.ttc ? `
        <div class="kv mt"><span>🛵 ${t('uberCommTva')}</span><b>${fmtMoney(d.uber.tva)}</b></div>
        <p class="muted small">${t('uberCommTvaHint', { ttc: fmtMoney(d.uber.ttc), ht: fmtMoney(d.uber.ht) })}</p>` : ''}
      <div class="kv mt"><span><b>${t('totalDeductible')}</b></span><b>${fmtMoney(d.ded.tva)}</b></div>
    </section>

    <button class="btn big primary" id="share">📤 ${t('shareAccountant')}</button>
    <p class="muted small center">ℹ️ ${t('tvaNote')}</p>
  `;

  $('#prev').onclick = () => go(`#/tva/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/tva/${addMonths(ym, 1)}`);
  $('#share').onclick = () => shareSummary(d);

  live(tb => {
    if (['daily_sales', 'expenses'].includes(tb) && view.isConnected) renderTva(view, ym);
  });
}

// ملخص نصي بالفرنسية للمحاسب (يُرسل عبر واتساب أو الإيميل)
function summaryText(d) {
  const eur = n => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);
  const pct = r => String(r).replace('.', ',') + ' %';
  const month = new Date(d.ym + '-15T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const catBy = Object.fromEntries(d.cats.map(c => [c.key, c]));
  const L = [];
  L.push(`Récapitulatif TVA — ${month}`, '');
  L.push(`VENTES : ${eur(d.col.ttc)} TTC`);
  for (const r of Object.keys(d.collected).map(Number).sort((a, b) => b - a)) {
    const v = d.collected[r];
    L.push(`  • TVA ${pct(r)} : base HT ${eur(v.ht)} — TVA ${eur(v.tva)}`);
  }
  L.push(`TVA collectée : ${eur(d.col.tva)}`, '');
  L.push(`ACHATS ET FRAIS : ${eur(d.dedExp.ttc)} TTC (${d.nInvoices} factures)`);
  for (const r of Object.keys(d.deductible).map(Number).sort((a, b) => b - a)) {
    const v = d.deductible[r];
    L.push(`  • TVA ${pct(r)} : base HT ${eur(v.ht)} — TVA ${eur(v.tva)}`);
  }
  if (d.uber.ttc) L.push(`  • Commissions Uber Eats (TVA 20 %, estimées sur ventes) : TTC ${eur(d.uber.ttc)} — base HT ${eur(d.uber.ht)} — TVA ${eur(d.uber.tva)}`);
  L.push(`TVA déductible : ${eur(d.ded.tva)}`, '');
  L.push(d.toPay >= 0 ? `TVA À PAYER : ${eur(d.toPay)}` : `CRÉDIT DE TVA : ${eur(-d.toPay)}`, '');
  const cats = Object.entries(d.byCat).sort((a, b) => b[1].ttc - a[1].ttc);
  if (cats.length) {
    L.push('Détail des dépenses par catégorie (TTC / HT) :');
    for (const [k, v] of cats) {
      const c = catBy[k];
      L.push(`  • ${c?.name_fr || c?.name_ar || k} : ${eur(v.ttc)} / ${eur(v.ht)} (${v.n})`);
    }
  }
  if (d.noPhoto) L.push('', `⚠ ${d.noPhoto} facture(s) sans photo.`);
  if (d.missingDays) L.push(`⚠ ${d.missingDays} jour(s) sans feuille de ventes.`);
  return L.join('\n');
}

async function shareSummary(d) {
  const text = summaryText(d);
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast(t('copied')); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select();
    document.execCommand('copy'); ta.remove(); toast(t('copied'));
  }
}
