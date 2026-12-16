// تقارير المحاسب: Excel و PDF (بالفرنسية) + نسخة احتياطية كاملة
import { db, mode, METHODS, EXP_RATES, computeSale, computeExpense, monthRange, isoDay } from './db.js';
import { computeProfit, computeCash } from './finance.js';
import { computeMonthTva } from './views/tva.js';
import { loadPayrollMonth } from './views/payroll.js';
import { loadScript, shareOrDownload } from './lazy.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const eur = n => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);
const frDate = d => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });
const frMonth = ym => new Date(ym + '-15T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
const METHOD_FR = { cb: 'CB', esp: 'Espèces', uber_eats: 'Uber Eats', livraison: 'Livraison', ticket_restaurant: 'Ticket Resto' };

// ---------- جمع بيانات الشهر ----------
export async function monthData(ym) {
  const [from, last] = monthRange(ym);
  const to = last < isoDay() ? last : isoDay();
  const [sales, expenses, cats, settings, tva, profit, payroll, cash] = await Promise.all([
    db.listSales(from, last), db.listExpenses(from, last), db.listCategories(), db.getSettings(),
    computeMonthTva(ym), computeProfit(from, last), loadPayrollMonth(ym), computeCash(),
  ]);
  const catBy = Object.fromEntries(cats.map(c => [c.key, c]));
  expenses.sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
  const cashEvents = cash ? cash.events.filter(e => e.day >= from && e.day <= last).sort((a, b) => a.day.localeCompare(b.day)) : [];
  return { ym, from, to, last, sales, expenses, catBy, settings, tva, profit, payroll, cash, cashEvents,
    name: settings.restaurant_name || 'Restaurant' };
}

// =====================================================================
//  Excel
// =====================================================================
export async function exportExcel(ym) {
  const [d] = await Promise.all([monthData(ym), loadScript('vendor/exceljs.min.js')]);
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Compta Resto';
  wb.created = new Date();
  const MONEY = '#,##0.00 "€"';
  const HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF97316' } };
  const TOT = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF7ED' } };

  function sheet(name, cols, rows, opts = {}) {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map(c => ({ header: c.h, key: c.k, width: c.w || 14, style: c.money ? { numFmt: MONEY } : {} }));
    ws.getRow(1).eachCell(cell => { cell.fill = HEAD; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.alignment = { vertical: 'middle', wrapText: true }; });
    ws.getRow(1).height = 30;
    rows.forEach(r => ws.addRow(r));
    if (opts.total && rows.length) {
      const n = rows.length + 1;
      const tr = ws.addRow({});
      cols.forEach((c, i) => {
        const L = ws.getColumn(i + 1).letter;
        const cell = tr.getCell(i + 1);
        if (i === 0) cell.value = 'TOTAL';
        else if (c.money && c.sum !== false) cell.value = { formula: `SUM(${L}2:${L}${n})`, result: r2(rows.reduce((a, r) => a + (Number(r[c.k]) || 0), 0)) };
        cell.font = { bold: true }; cell.fill = TOT;
      });
    }
    return ws;
  }

  // 1) Synthèse
  const p = d.profit, t = d.tva;
  const syn = wb.addWorksheet('Synthèse');
  syn.columns = [{ width: 46 }, { width: 18, style: { numFmt: MONEY } }];
  const lines = [
    [`${d.name} — ${frMonth(ym)}`], [`Généré le ${new Date().toLocaleString('fr-FR')}`], [],
    ['CHIFFRE D’AFFAIRES'], ['Ventes TTC', p.salesTtc], ['Ventes HT', p.salesHt], ['TVA collectée', t.col.tva], [],
    ['TVA'], ['TVA collectée', t.col.tva], ['TVA déductible sur achats et frais', t.dedExp.tva],
    ['TVA déductible sur commissions Uber Eats (estimée)', t.uber.tva], ['Total TVA déductible', t.ded.tva],
    [t.toPay >= 0 ? 'TVA à payer' : 'Crédit de TVA', Math.abs(t.toPay)], [],
    ['RÉSULTAT (estimation)'], ['Ventes HT', p.salesHt], ['− Dépenses HT', p.expHt], ['− Salaires nets', p.payroll.net],
    ['− Charges sociales', p.payroll.charges], ['− Commissions Uber Eats HT', p.commUber], ['− Commissions CB', p.commCb],
    ['= Résultat avant impôt', p.profit], [],
    ['Jours saisis', d.sales.length], ['Factures', d.expenses.length], ['Factures sans photo', t.noPhoto], ['Jours sans feuille de ventes', t.missingDays],
  ];
  lines.forEach(l => syn.addRow(l));
  syn.getRow(1).font = { bold: true, size: 14 };
  [4, 9, 16].forEach(i => { syn.getRow(i).font = { bold: true, color: { argb: 'FFEA580C' } }; });
  [14, 23].forEach(i => { syn.getRow(i).font = { bold: true }; syn.getRow(i).fill = TOT; });
  [25, 26, 27, 28].forEach(i => { syn.getCell(`B${i}`).numFmt = '0'; });

  // 2) Ventes
  sheet('Ventes', [
    { h: 'Date', k: 'day', w: 12 }, { h: 'Jour', k: 'wd', w: 10 },
    ...METHODS.map(m => ({ h: METHOD_FR[m], k: m, money: true })),
    { h: 'Total TTC', k: 'total', money: true }, { h: 'Taux TVA', k: 'rate', w: 9, money: false },
    { h: 'HT', k: 'ht', money: true }, { h: 'TVA', k: 'tva', money: true },
    { h: 'Commission Uber', k: 'cu', money: true }, { h: 'Commission CB', k: 'cc', money: true },
    { h: 'Net encaissé', k: 'net', money: true }, { h: 'Fermé', k: 'closed', w: 8 }, { h: 'Saisi par', k: 'by', w: 14 }, { h: 'Remarque', k: 'note', w: 24 },
  ], d.sales.map(s => {
    const c = computeSale(s);
    return { day: s.day, wd: new Date(s.day + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long' }),
      ...Object.fromEntries(METHODS.map(m => [m, Number(s[m]) || 0])), total: c.total, rate: `${s.tva_rate} %`,
      ht: c.ht, tva: c.tva, cu: c.commUber, cc: c.commCb, net: c.net, closed: s.closed ? 'oui' : '',
      by: db.nameOf(s.updated_by || s.created_by), note: s.note || '' };
  }), { total: true });

  // 3) Dépenses
  const expRows = [];
  for (const e of d.expenses) {
    const c = computeExpense(e);
    const row = { day: e.day, sup: e.supplier || '', inv: e.invoice_no || '', cat: d.catBy[e.category]?.name_fr || d.catBy[e.category]?.name_ar || e.category,
      ht: c.ht, tva: c.tva, ttc: c.ttc, pay: e.payment === 'cash' ? 'Espèces' : 'Banque', by: db.nameOf(e.created_by), photo: '' };
    for (const { r } of EXP_RATES) { row['b' + r] = c.byRate[r]?.ht || 0; row['t' + r] = c.byRate[r]?.tva || 0; }
    if (e.photo_path) {
      const url = mode === 'supabase' ? await db.photoUrl(e.photo_path, 60 * 60 * 24 * 30) : null;
      row.photo = url ? { text: 'voir la photo', hyperlink: url } : 'oui';
    }
    expRows.push(row);
  }
  const wsE = sheet('Dépenses', [
    { h: 'Date', k: 'day', w: 12 }, { h: 'Fournisseur', k: 'sup', w: 20 }, { h: 'N° facture', k: 'inv', w: 14 }, { h: 'Catégorie', k: 'cat', w: 22 },
    ...EXP_RATES.flatMap(({ r }) => (r ? [{ h: `Base HT ${String(r).replace('.', ',')} %`, k: 'b' + r, money: true }, { h: `TVA ${String(r).replace('.', ',')} %`, k: 't' + r, money: true }]
      : [{ h: 'Montant 0 %', k: 'b0', money: true }])),
    { h: 'Total HT', k: 'ht', money: true }, { h: 'Total TVA', k: 'tva', money: true }, { h: 'Total TTC', k: 'ttc', money: true },
    { h: 'Paiement', k: 'pay', w: 10 }, { h: 'Saisi par', k: 'by', w: 14 }, { h: 'Photo (lien 30 j)', k: 'photo', w: 16 },
  ], expRows, { total: true });
  wsE.getColumn('photo').eachCell((cell, i) => { if (i > 1 && cell.value?.hyperlink) cell.font = { color: { argb: 'FF2563EB' }, underline: true }; });

  // 4) Salaires
  sheet('Salaires', [
    { h: 'Salarié', k: 'n', w: 20 }, { h: 'Poste', k: 'r', w: 16 }, { h: 'Net', k: 'net', money: true }, { h: 'Charges', k: 'ch', money: true },
    { h: 'Coût total', k: 'cost', money: true }, { h: 'Acomptes', k: 'adv', money: true }, { h: 'Payé total', k: 'paid', money: true }, { h: 'Reste à payer', k: 'rest', money: true },
  ], d.payroll.list.map(x => ({ n: x.emp.name, r: x.emp.role || '', net: x.due, ch: x.charges, cost: r2(x.due + x.charges), adv: x.advances, paid: x.paid, rest: x.remaining })), { total: true });

  // 5) Paiements salaires (détail)
  const pays = d.payroll.list.flatMap(x => x.pays.map(pp => ({ day: pp.day, n: x.emp.name, k: pp.kind === 'advance' ? 'Acompte' : 'Salaire', m: pp.payment === 'cash' ? 'Espèces' : 'Banque', a: Number(pp.amount) })))
    .sort((a, b) => a.day.localeCompare(b.day));
  sheet('Paiements salaires', [{ h: 'Date', k: 'day', w: 12 }, { h: 'Salarié', k: 'n', w: 20 }, { h: 'Type', k: 'k', w: 10 }, { h: 'Mode', k: 'm', w: 10 }, { h: 'Montant', k: 'a', money: true }], pays, { total: true });

  // 6) Associés
  sheet('Associés', [{ h: 'Date', k: 'day', w: 12 }, { h: 'Associé', k: 'n', w: 18 }, { h: 'Mode', k: 'm', w: 10 }, { h: 'Montant', k: 'a', money: true }, { h: 'Remarque', k: 'note', w: 24 }],
    [...d.profit.withdrawals].sort((a, b) => a.day.localeCompare(b.day)).map(w => ({ day: w.day, n: db.nameOf(w.partner_id), m: w.payment === 'cash' ? 'Espèces' : 'Banque', a: Number(w.amount), note: w.note || '' })), { total: true });

  // 7) Caisse
  if (d.cash) {
    const label = e => ({ sales: 'Ventes espèces', expense: `Dépense ${e.label || ''}`, salary: 'Salaire espèces', withdrawal: `Retrait ${db.nameOf(e.partner_id)}`,
      deposit: 'Dépôt banque', in: 'Entrée', out: 'Sortie', adjust: 'Correction comptage' }[e.kind] + (['in', 'out', 'deposit'].includes(e.kind) && e.label ? ` — ${e.label}` : ''));
    sheet('Caisse', [{ h: 'Date', k: 'day', w: 12 }, { h: 'Mouvement', k: 'l', w: 30 }, { h: 'Entrée', k: 'in', money: true }, { h: 'Sortie', k: 'out', money: true }],
      d.cashEvents.map(e => ({ day: e.day, l: label(e), in: e.amount > 0 ? e.amount : 0, out: e.amount < 0 ? -e.amount : 0 })), { total: true });
  }

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  return shareOrDownload(blob, `Compta_${ym}.xlsx`, `Compta ${frMonth(ym)}`);
}

// =====================================================================
//  PDF (صفحات A4 تُرسم كصورة: العربية تظهر صحيحة)
// =====================================================================
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function exportPdf(ym) {
  const [d] = await Promise.all([monthData(ym), loadScript('vendor/html2canvas.min.js'), loadScript('vendor/jspdf.min.js')]);
  const p = d.profit, t = d.tva;
  const kv = rows => `<table class="kv">${rows.map(([k, v, cls]) => `<tr class="${cls || ''}"><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;

  // كتل المحتوى: html عادي، أو جدول يُقسَّم على الصفحات
  const blocks = [
    { html: `<div class="hdr"><div><h1>${esc(d.name)}</h1><h2>Rapport mensuel — ${frMonth(ym)}</h2></div><div class="gen">Généré le ${new Date().toLocaleString('fr-FR')}</div></div>` },
    { html: `<div class="grid"><div><h3>Chiffre d’affaires et résultat</h3>${kv([
      ['Ventes TTC', eur(p.salesTtc)], ['Ventes HT', eur(p.salesHt)], ['− Dépenses HT', eur(p.expHt)],
      ['− Salaires nets', eur(p.payroll.net)], ['− Charges sociales', eur(p.payroll.charges)],
      ['− Commissions (Uber HT + CB)', eur(p.commissions)], ['= Résultat avant impôt', eur(p.profit), 'tot']])}</div>
      <div><h3>TVA</h3>${kv([
      ...Object.keys(t.collected).sort((a, b) => b - a).map(r => [`Collectée ${String(r).replace('.', ',')} % (base ${eur(t.collected[r].ht)})`, eur(t.collected[r].tva)]),
      ...Object.keys(t.deductible).sort((a, b) => b - a).filter(r => Number(r) > 0).map(r => [`Déductible ${String(r).replace('.', ',')} % (base ${eur(t.deductible[r].ht)})`, eur(t.deductible[r].tva)]),
      ...(t.uber.tva ? [['Déductible commissions Uber (20 %)', eur(t.uber.tva)]] : []),
      [t.toPay >= 0 ? 'TVA à payer' : 'Crédit de TVA', eur(Math.abs(t.toPay)), 'tot']])}</div></div>` },
    { html: `<p class="note">${d.sales.length} jours saisis · ${d.expenses.length} factures${t.noPhoto ? ` (${t.noPhoto} sans photo)` : ''}${t.missingDays ? ` · ⚠ ${t.missingDays} jour(s) sans feuille de ventes` : ''}</p>` },
    { title: 'Ventes par jour', num: [1, 2, 3, 4, 5, 6], head: ['Date', ...METHODS.map(m => METHOD_FR[m]), 'Total TTC'],
      rows: d.sales.map(s => [frDate(s.day), ...METHODS.map(m => (s.closed ? '' : eur(s[m]))), s.closed ? 'Fermé' : eur(computeSale(s).total)]),
      foot: ['Total', ...METHODS.map(m => eur(d.sales.reduce((a, s) => a + (Number(s[m]) || 0), 0))), eur(p.salesTtc)] },
    { title: 'Dépenses ( ⚠ = facture sans photo )', num: [4, 5, 6], head: ['Date', 'Fournisseur', 'N° facture', 'Catégorie', 'HT', 'TVA', 'TTC', 'Paiement'],
      rows: d.expenses.map(e => { const c = computeExpense(e); return [frDate(e.day), esc(e.supplier || ''), esc(e.invoice_no || ''), esc(d.catBy[e.category]?.name_fr || d.catBy[e.category]?.name_ar || ''), eur(c.ht), eur(c.tva), eur(c.ttc), (e.payment === 'cash' ? 'Espèces' : 'Banque') + (e.photo_path ? '' : ' ⚠')]; }),
      foot: ['Total', '', '', '', eur(t.dedExp.ht), eur(t.dedExp.tva), eur(t.dedExp.ttc), ''] },
    { title: 'Salaires', num: [2, 3, 4, 5, 6], head: ['Salarié', 'Poste', 'Net', 'Charges', 'Coût total', 'Payé', 'Reste'],
      rows: d.payroll.list.map(x => [esc(x.emp.name), esc(x.emp.role || ''), eur(x.due), eur(x.charges), eur(x.due + x.charges), eur(x.paid), eur(x.remaining)]),
      foot: ['Total', '', eur(d.payroll.totals.due), eur(d.payroll.totals.charges), eur(d.payroll.totals.cost), eur(d.payroll.totals.paid), eur(d.payroll.totals.remaining)] },
    { title: 'Retraits des associés', num: [3], head: ['Date', 'Associé', 'Mode', 'Montant'],
      rows: [...p.withdrawals].sort((a, b) => a.day.localeCompare(b.day)).map(w => [frDate(w.day), esc(db.nameOf(w.partner_id)), w.payment === 'cash' ? 'Espèces' : 'Banque', eur(w.amount)]) },
  ];

  // ---------- توزيع الكتل على صفحات A4 ----------
  const W = 794, H = 1123;
  const host = document.createElement('div');
  host.className = 'pdf-host';
  host.innerHTML = `<style>
    .pdf-host { position: fixed; left: -20000px; top: 0; }
    .pdf-page { width: ${W}px; height: ${H}px; padding: 40px 44px 50px; box-sizing: border-box; background: #fff; color: #1f2937;
      font: 12px/1.45 Cairo, system-ui, sans-serif; direction: ltr; position: relative; overflow: hidden; }
    .pdf-page .num { position: absolute; bottom: 18px; right: 44px; color: #9ca3af; font-size: 10px; }
    .pdf-page h1 { margin: 0; font-size: 22px; color: #ea580c; } .pdf-page h2 { margin: 0; font-size: 15px; }
    .pdf-page h3 { margin: 14px 0 6px; font-size: 13px; color: #ea580c; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #f97316; padding-bottom: 8px; }
    .gen { color: #6b7280; font-size: 10px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
    table { width: 100%; border-collapse: collapse; }
    .kv td { padding: 3px 4px; border-bottom: 1px solid #f1e4d6; } .kv td:last-child { text-align: right; white-space: nowrap; }
    .kv tr.tot td { font-weight: 800; border-top: 2px solid #1f2937; background: #fff7ed; }
    .ptbl th { background: #f97316; color: #fff; padding: 4px; font-size: 10.5px; text-align: left; }
    .ptbl td { padding: 3px 4px; border-bottom: 1px solid #eee; font-size: 10.5px; white-space: nowrap; overflow: hidden; max-width: 150px; text-overflow: ellipsis; }
    .ptbl tr:nth-child(even) td { background: #fafafa; }
    .ptbl tr.foot td { font-weight: 800; background: #fff7ed; border-top: 2px solid #1f2937; }
    .ptbl td.n, .ptbl th.n { text-align: right; }
    .note { color: #6b7280; font-size: 11px; }
  </style>`;
  document.body.append(host);
  const pages = [];
  const newPage = () => { const pg = document.createElement('div'); pg.className = 'pdf-page'; host.append(pg); pages.push(pg); return pg; };
  const fits = pg => pg.scrollHeight <= H;
  let page = newPage();

  for (const b of blocks) {
    if (b.html) {
      page.insertAdjacentHTML('beforeend', b.html);
      if (!fits(page)) { const el = page.lastElementChild; page = newPage(); page.append(el); }
      continue;
    }
    if (!b.rows.length) continue;
    const startTable = () => {
      page.insertAdjacentHTML('beforeend', `<h3>${b.title}</h3><table class="ptbl"><thead><tr>${b.head.map((h, i) => `<th class="${b.num.includes(i) ? 'n' : ''}">${h}</th>`).join('')}</tr></thead><tbody></tbody></table>`);
      return page.lastElementChild.querySelector('tbody');
    };
    let body = startTable();
    if (!fits(page)) { page.lastElementChild.remove(); page.lastElementChild.remove(); page = newPage(); body = startTable(); }
    const all = b.foot ? [...b.rows, { foot: b.foot }] : b.rows;
    for (const r of all) {
      const tr = document.createElement('tr');
      if (r.foot) tr.className = 'foot';
      tr.innerHTML = (r.foot || r).map((c, i) => `<td class="${b.num.includes(i) ? 'n' : ''}">${c}</td>`).join('');
      body.append(tr);
      if (!fits(page)) { tr.remove(); page = newPage(); body = startTable(); body.append(tr); }
    }
  }
  pages.forEach((pg, i) => pg.insertAdjacentHTML('beforeend', `<div class="num">${esc(d.name)} · ${frMonth(ym)} · page ${i + 1}/${pages.length}</div>`));

  try {
    await document.fonts.ready;
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    for (let i = 0; i < pages.length; i++) {
      const canvas = await window.html2canvas(pages[i], { scale: 2, backgroundColor: '#ffffff', logging: false });
      if (i) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.85), 'JPEG', 0, 0, 595.28, 841.89);
    }
    const blob = pdf.output('blob');
    return shareOrDownload(blob, `Rapport_${ym}.pdf`, `Rapport ${frMonth(ym)}`);
  } finally {
    host.remove();
  }
}

// =====================================================================
//  نسخة احتياطية كاملة (ملف JSON فيه كل البيانات)
// =====================================================================
export async function exportBackup() {
  const ALL = ['1900-01-01', '2999-12-31'];
  const [sales, expenses, categories, settings, ...rest] = await Promise.all([
    db.listSales(...ALL), db.listExpenses(...ALL), db.listCategories(), db.getSettings(),
    ...['employees', 'payroll_months', 'payroll_payments', 'partner_withdrawals', 'cash_movements', 'work_days', 'bank_movements'].map(tb => db.rows(tb)),
  ]);
  const [employees, payroll_months, payroll_payments, partner_withdrawals, cash_movements, work_days, bank_movements] = rest;
  delete settings.gemini_key; // المفتاح لا يُوضع في ملف النسخة الاحتياطية
  const data = {
    app: 'mataam', version: 5, exported_at: new Date().toISOString(), exported_by: db.me()?.name,
    partners: db.partners(),
    settings, expense_categories: categories, daily_sales: sales, expenses,
    employees, payroll_months, payroll_payments, partner_withdrawals, cash_movements, work_days, bank_movements,
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  return shareOrDownload(blob, `sauvegarde_${isoDay()}.json`, 'Sauvegarde');
}
