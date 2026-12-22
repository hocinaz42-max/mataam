import { t, fmtMoney, fmtPct, fmtMonth, fmtDayShort, fmtDateTime, fmtDays, catName } from '../i18n.js';
import { db, EXP_RATES, rateKey, computeExpense, parseAmount, isoDay, addDays, addMonths, monthRange, compressImage } from '../db.js';
import { $, esc, toast, guard, go, live } from '../ui.js';

const amountStr = n => { n = Number(n); return n ? (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')) : ''; };
const RATE_LABEL = r => fmtPct(r);

// =====================================================================
//  قائمة مصاريف الشهر
// =====================================================================
// أسبوع المصاريف: من الثلاثاء إلى الاثنين (دفعات الموردين تكون يوم الاثنين، فتقع في آخر يوم من أسبوعها)
const mondayOf = d => addDays(d, -((new Date(d + 'T12:00:00').getDay() + 5) % 7));

const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
const weekdayOf = d => (new Date(d + 'T12:00:00').getDay() + 6) % 7;   // 0 = الإثنين
const WEEKDAYS = () => t('weekdaysLong');
let supFilter = '';
let forceEditId = null;   // لتصحيح مجموع خانة تراكمية بدل الإضافة عليها

// ---------- مصاريف متكررة أسبوعياً (تُنشأ تلقائياً عند فتح الصفحة) ----------
let recRun = null;
// بصمة القاعدة: نفس المورد + الصنف + طريقة الدفع + المبالغ = نفس القاعدة
const recSig = r => [(r.supplier || '').trim().toLowerCase(), r.category, r.payment,
  ...EXP_RATES.map(x => (Math.round((Number(r[x.k]) || 0) * 100) / 100).toFixed(2))].join('|');
export function runRecurring() {
  return recRun ||= (async () => {
    try {
      const all = (await db.getSettings()).recurring || [];
      // 1) إزالة القواعد المكررة (نُبقي الأقدم ونضمّ أيام التخطي)
      const keep = [], dups = [], bySig = {};
      for (const r of all) {
        const k = recSig(r), first = bySig[k];
        if (!first) { bySig[k] = { ...r, skip: [...(r.skip || [])] }; keep.push(bySig[k]); }
        else { first.skip = [...new Set([...first.skip, ...(r.skip || [])])]; dups.push({ r, keepId: first.id }); }
      }
      if (dups.length) await db.saveSettings({ recurring: keep });
      const today = isoDay();
      // 2) إنشاء مصاريف الأسابيع الناقصة
      for (const r of keep) {
        const days = [];
        for (let d = addDays(r.start, 7); d <= today && days.length < 260; d = addDays(d, 7)) days.push(d);
        if (!days.length) continue;
        const pre = `auto:${r.id}:`;
        const range = await db.listExpenses(addDays(r.start, -3), addDays(today, 3));
        const have = new Set(range.map(x => x.invoice_no).filter(n => n && n.startsWith(pre)));
        const sk = supKey(r.supplier);
        for (const d of days) {
          const mark = pre + d;
          if (have.has(mark) || (r.skip || []).includes(d)) continue;
          // سُجّل نفس المورد بيدكم قريباً من هذا اليوم (±3 أيام): لا نضيف نسخة تلقائية
          if (sk && range.some(x => !(x.invoice_no || '').startsWith('auto:') && supKey(x.supplier) === sk
              && Math.abs(daysBetween(x.day, d)) <= 3)) continue;
          // تحقق أخير قبل الإضافة: ربما أضافه هاتف الشريك في نفس اللحظة
          if ((await db.listExpenses(d, d)).some(x => x.invoice_no === mark)) continue;
          await db.saveExpense({ day: d, category: r.category, supplier: r.supplier || null, invoice_no: mark,
            ...Object.fromEntries(EXP_RATES.map(x => [x.k, Number(r[x.k]) || 0])),
            payment: r.payment, note: r.note || null, photo_path: null });
        }
      }
      // 3) حذف المصاريف التي أنشأتها قاعدة مكررة في يوم أنشأت فيه القاعدة الأصلية مصروفها
      if (dups.length) {
        const from = dups.reduce((m, x) => (x.r.start < m ? x.r.start : m), today);
        const rows = await db.listExpenses(from, today);
        for (const { r, keepId } of dups) {
          for (const x of rows.filter(x => (x.invoice_no || '').startsWith(`auto:${r.id}:`))) {
            if (rows.some(y => y.invoice_no === `auto:${keepId}:${x.day}`)) await db.deleteExpense(x.id);
          }
        }
      }
      // 4) نفس القاعدة أنشأت نفس اليوم مرتين (الهاتفان معاً): نحذف النسخة الزائدة
      const rows2 = await db.listExpenses(keep.reduce((m, r) => (r.start < m ? r.start : m), today), today);
      const seen = new Set();
      for (const x of rows2.filter(x => (x.invoice_no || '').startsWith('auto:')).sort((a, b) => a.id - b.id)) {
        if (seen.has(x.invoice_no)) await db.deleteExpense(x.id); else seen.add(x.invoice_no);
      }
    } catch (e) { console.error('recurring', e); }
    finally { setTimeout(() => { recRun = null; }, 30000); }
  })();
}
// عند حذف مصروف تلقائي نتذكر تاريخه حتى لا يُنشأ ثانية
async function skipAuto(invoiceNo) {
  const m = /^auto:([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(invoiceNo || '');
  if (!m) return;
  const rules = ((await db.getSettings()).recurring || []).map(r => r.id === m[1] ? { ...r, skip: [...(r.skip || []), m[2]] } : r);
  await db.saveSettings({ recurring: rules });
}
const DEFAULT_WEEKLY = ['food', 'drinks', 'cleaning', 'packaging'];
export const freqOf = (map, key) => (map && map[key]) || (DEFAULT_WEEKLY.includes(key) ? 'w' : 'm');
// الأولوية: إعداد المورد ثم إعداد الفئة
const supKey = n => (n || '').trim().toLowerCase();
export const freqRow = (setg, r) => (r.supplier && setg.exp_freq_sup?.[supKey(r.supplier)]) || freqOf(setg.exp_freq, r.category);
export async function renderExpenses(view, arg) {
  const today = isoDay();
  const thisMonth = today.slice(0, 7);
  // الافتراضي: الأسبوع (المشتريات أسبوعية). "2026-12" = شهر، و"w2026-12-14" = أسبوع يبدأ بالاثنين
  const isMonth = /^\d{4}-\d{2}$/.test(arg || '');
  const ym = isMonth ? arg : thisMonth;
  const wk = !isMonth && /^w\d{4}-\d{2}-\d{2}$/.test(arg || '') ? mondayOf(arg.slice(1)) : mondayOf(today);
  const [from, to] = isMonth ? monthRange(ym) : [wk, addDays(wk, 6)];
  const dm = d => d.slice(8) + '/' + d.slice(5, 7);
  const title = isMonth ? fmtMonth(ym) : `${dm(from)} – ${dm(to)}`;
  const canNext = isMonth ? ym < thisMonth : to < today;
  await runRecurring();
  const [allRows, cats, setg] = await Promise.all([db.listExpenses(from, to), db.listCategories(), db.getSettings()]);
  const fmap = setg.exp_freq || {};
  const recRules = setg.recurring || [];
  const rows = allRows.filter(r => freqRow(setg, r) === (isMonth ? 'm' : 'w'));
  const catBy = Object.fromEntries(cats.map(c => [c.key, c]));

  const sum = { ttc: 0, ht: 0, tva: 0 };
  const perCat = {};
  let noPhoto = 0;
  for (const r of rows) {
    const c = computeExpense(r);
    sum.ttc += c.ttc; sum.ht += c.ht; sum.tva += c.tva;
    perCat[r.category] = (perCat[r.category] || 0) + c.ttc;
    if (!r.photo_path) noPhoto++;
  }
  const catRows = Object.entries(perCat).sort((a, b) => b[1] - a[1]);
  const perSup = {};
  for (const r of rows) { const n = (r.supplier || '').trim(); if (n) { const k = n.toLowerCase(); (perSup[k] ||= { name: n, v: 0, n: 0 }); perSup[k].v += computeExpense(r).ttc; perSup[k].n++; } }
  const supRows = Object.values(perSup).sort((a, b) => b.v - a.v);
  if (supFilter && !perSup[supFilter]) supFilter = '';
  const shown = supFilter ? rows.filter(r => (r.supplier || '').trim().toLowerCase() === supFilter) : rows;

  view.innerHTML = `
    <header class="day-nav">
      <button class="round" id="prev">${document.dir === 'rtl' ? '→' : '←'}</button>
      <div class="day-title"><span dir="ltr">${esc(title)}</span></div>
      <button class="round" id="next" ${canNext ? '' : 'disabled'}>${document.dir === 'rtl' ? '←' : '→'}</button>
    </header>
    <div class="seg period" id="pv">
      <button data-v="w" class="${isMonth ? '' : 'on'}">🔁 ${t('freqWeekly')}</button>
      <button data-v="m" class="${isMonth ? 'on' : ''}">📅 ${t('freqMonthly')}</button>
    </div>

    <section class="card totals red">
      <div class="big-total"><span>${t(isMonth ? 'expMonthTotal' : 'expWeekTotal')}</span><b>${fmtMoney(sum.ttc)}</b></div>
      <div class="line"><span>${t('expTotalHt')}</span><span>${fmtMoney(sum.ht)}</span></div>
      <div class="line"><span>${t('expTva')}</span><span>${fmtMoney(sum.tva)}</span></div>
      <div class="line"><span>${t('countInvoices')}</span><span>${rows.length}</span></div>
    </section>

    ${noPhoto ? `<div class="status todo">📷 ${esc(t('noPhotoCount', { n: noPhoto }))}</div>` : ''}

    ${catRows.length ? `<section class="card">
      ${catRows.map(([k, v]) => {
        const pct = sum.ttc ? Math.round(v / sum.ttc * 100) : 0;
        return `<div class="bar-row">
          <span class="bl">${catBy[k]?.icon || '📌'} ${esc(catName(catBy[k]))}</span>
          <span class="bar"><i class="red" style="width:${pct}%"></i></span>
          <span class="bv">${fmtMoney(v)} <small>${pct}%</small></span>
        </div>`;
      }).join('')}
    </section>` : ''}

    ${supRows.length ? `<section class="card">
      <h3>🏪 ${t('bySupplier')}</h3>
      <div class="sup-chips">
        ${supRows.map(x => `<button type="button" class="chip ${supFilter === x.name.toLowerCase() ? 'on' : ''}" data-sup="${esc(x.name.toLowerCase())}">${esc(x.name)} · ${fmtMoney(x.v)}${x.n > 1 ? ` <small>×${x.n}</small>` : ''}</button>`).join('')}
      </div>
      ${supFilter ? `<p class="muted small">${t('supFiltered')} <button type="button" class="chip" id="supAll">✖ ${t('showAll')}</button></p>` : ''}
    </section>` : ''}

    <section class="day-list">
      ${shown.length ? shown.map(r => {
        const c = computeExpense(r);
        const cat = catBy[r.category];
        return `<div class="exp-wrap"><a class="exp-row" href="#/expense/${r.id}">
          <span class="ic">${cat?.icon || '📌'}</span>
          <span class="mid">
            <b>${esc(r.supplier || catName(cat))}</b>
            <small>${esc(fmtDayShort(r.day))} · ${esc(catName(cat))}${r.payment === 'cash' ? ' · 💶' : ''} · ${freqRow(setg, r) === 'w' ? '🔁' : '📅'}${(r.invoice_no || '').startsWith('auto:') ? ' · 🤖' : ''}</small>
          </span>
          <span class="end">
            <b>${fmtMoney(c.ttc)}</b>
            <small>${r.photo_path ? '📷' : `<em class="warn">${t('noPhoto')}</em>`}</small>
          </span>
        </a><button type="button" class="row-del" data-del="${r.id}" aria-label="${t('deleteExpense')}">🗑️</button></div>`;
      }).join('') : `<div class="card center muted">${t('noExpenses')}</div>`}
    </section>

    ${recRules.length ? `<section class="card">
      <h3>🔁 ${t('recurringTitle')}</h3>
      ${recRules.map(r => `<div class="line"><span>${esc(r.supplier || catName(catBy[r.category]))} · ${fmtMoney(computeExpense(r).ttc)} · ${r.payment === 'cash' ? '💶' : '🏦'}</span>
        <select class="chip" data-recday="${esc(r.id)}" aria-label="${t('recurringDay')}">${WEEKDAYS().map((n, i) => `<option value="${i}" ${weekdayOf(r.start) === i ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <button type="button" class="chip" data-recdel="${esc(r.id)}">✖ ${t('stop')}</button></div>`).join('')}
      <p class="muted small">${t('recurringHint')}</p>
    </section>` : ''}

    <a class="fab" href="#/expense/new">＋ ${t('newExpense')}</a>
  `;

  view.querySelectorAll('[data-sup]').forEach(b => b.onclick = () => { supFilter = supFilter === b.dataset.sup ? '' : b.dataset.sup; renderExpenses(view, arg); });
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const r = rows.find(x => String(x.id) === b.dataset.del);
    const label = `${r?.supplier || catName(catBy[r?.category])} — ${fmtMoney(computeExpense(r).ttc)}`;
    if (!confirm(`${t('deleteConfirm')}\n\n${label}`)) return;
    try { await db.deleteExpense(r.id); await skipAuto(r.invoice_no); toast(t('deleted')); renderExpenses(view, arg); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });
  view.querySelectorAll('[data-recday]').forEach(sel => sel.onchange = async () => {
    const want = Number(sel.value);
    const rules = (await db.getSettings()).recurring || [];
    const r = rules.find(x => x.id === sel.dataset.recday); if (!r) return;
    // تاريخ بداية جديد: آخر يوم من الأيام المختارة قبل اليوم، فيبدأ التكرار من الأسبوع القادم
    let st = isoDay(); while (weekdayOf(st) !== want) st = addDays(st, -1);
    r.start = st;
    await db.saveSettings({ recurring: rules });
    // نحذف ما أُضيف تلقائياً من هذه القاعدة بعد البداية الجديدة في يوم غير اليوم المختار
    for (const x of await db.listExpenses(addDays(st, 1), addDays(isoDay(), 7)))
      if ((x.invoice_no || '').startsWith(`auto:${r.id}:`) && weekdayOf(x.day) !== want) await db.deleteExpense(x.id);
    toast(t('saved')); renderExpenses(view, arg);
  });
  view.querySelectorAll('[data-recdel]').forEach(b => b.onclick = async () => {
    if (!confirm(t('recurringStopConfirm'))) return;
    await db.saveSettings({ recurring: recRules.filter(r => r.id !== b.dataset.recdel) });
    renderExpenses(view, arg);
  });
  const sa = $('#supAll'); if (sa) sa.onclick = () => { supFilter = ''; renderExpenses(view, arg); };
  $('#prev').onclick = () => go(isMonth ? `#/expenses/${addMonths(ym, -1)}` : `#/expenses/w${addDays(wk, -7)}`);
  $('#next').onclick = () => go(isMonth ? `#/expenses/${addMonths(ym, 1)}` : `#/expenses/w${addDays(wk, 7)}`);
  $('#pv').querySelectorAll('button').forEach(b => b.onclick = () =>
    go(b.dataset.v === 'm' ? `#/expenses/${(isMonth ? ym : from.slice(0, 7))}` : `#/expenses/w${isMonth ? mondayOf(ym === thisMonth ? today : to) : wk}`));
  live(tb => {
    if ((tb === 'expenses' || tb === 'expense_categories') && view.isConnected) renderExpenses(view, arg);
  });
}

// =====================================================================
//  نموذج مصروف (جديد أو تعديل)
// =====================================================================
export async function renderExpenseForm(view, idArg) {
  const isNew = !idArg || idArg === 'new';
  const [cats, existing, recent, setg] = await Promise.all([
    db.listCategories(),
    isNew ? null : db.getExpense(idArg),
    db.recentExpenses(),
    db.getSettings(),
  ]);
  const fmap = { ...(setg.exp_freq || {}) };
  const smap = { ...(setg.exp_freq_sup || {}) };
  // موردون لهم خانة واحدة في الشهر: كل مبلغ جديد يُجمع عليها
  const amap = { ...(setg.exp_accum_sup || {}) };
  const accOn = () => !!(st.supplier.trim() && amap[supKey(st.supplier)]);
  const monthCache = {};
  let accTarget = null;
  const curFreq = () => (st.supplier.trim() && smap[supKey(st.supplier)]) || (st.category ? freqOf(fmap, st.category) : null);
  if (!isNew && !existing) { go('#/expenses'); return; }

  // ذاكرة الموردين: آخر صنف ونسبة وطريقة دفع لكل مورد
  const supMemory = {};
  for (const r of recent) {
    const name = (r.supplier || '').trim();
    if (!name || supMemory[name.toLowerCase()]) continue;
    const rate = EXP_RATES.filter(x => Number(r[x.k]) > 0);
    supMemory[name.toLowerCase()] = { name, category: r.category, payment: r.payment, rate: rate.length === 1 ? rate[0].r : null };
  }

  const st = {
    id: existing?.id || null,
    day: existing?.day || isoDay(),
    category: existing?.category || null,
    supplier: existing?.supplier || '',
    invoice_no: existing?.invoice_no || '',
    ttc_20: 0, ttc_10: 0, ttc_5_5: 0, ttc_0: 0,
    payment: existing?.payment || 'bank',
    note: existing?.note || '',
    photo_path: existing?.photo_path || null,
  };
  for (const { k } of EXP_RATES) st[k] = Number(existing?.[k]) || 0;
  const usedRates = EXP_RATES.filter(x => st[x.k] > 0);
  let split = usedRates.length > 1;
  let rate = usedRates[0]?.r ?? 20;
  let amount = usedRates[0] ? st[usedRates[0].k] : 0;
  // فتح خانة تراكمية قديمة = إضافة مبلغ جديد عليها (وليس استبدالها)
  const addMode = !isNew && accOn() && forceEditId !== existing.id && !(existing.invoice_no || '').startsWith('auto:');
  forceEditId = null;
  if (addMode) {
    split = false; amount = 0; st.day = isoDay(); st.note = '';
    for (const { k } of EXP_RATES) st[k] = 0;
  }
  let rateTouched = !isNew;
  let payTouched = !isNew;
  const CASH_CATS = ['cleaning'];   // أصناف تُدفع عادةً نقداً
  let pendingPhoto = null, removePhoto = false;
  function backArg() { return (curFreq() === 'm') ? st.day.slice(0, 7) : 'w' + st.day; }
  const visibleCats = cats.filter(c => !c.archived || c.key === st.category);

  view.innerHTML = `
    <header class="form-head">
      <a class="round" href="#/expenses/${backArg()}">${document.dir === 'rtl' ? '→' : '←'}</a>
      <h2>${isNew ? '🧾 ' + t('newExpense') : addMode ? '➕ ' + t('accumAddTitle') : '✏️ ' + t('editExpense')}</h2>
      ${existing ? `<button type="button" class="round del-top" id="delTop" aria-label="${t('deleteExpense')}">🗑️</button>` : ''}
    </header>
    ${existing ? `<div class="status done"><small>✅ ${esc(t('recordedBy', { name: db.nameOf(existing.created_by), time: fmtDateTime(existing.created_at) }))}
      ${existing.updated_at !== existing.created_at ? `<br>✏️ ${esc(t('editedBy', { name: db.nameOf(existing.updated_by), time: fmtDateTime(existing.updated_at) }))}` : ''}</small></div>` : ''}

    <section class="card">
      <h3>${t('category')}</h3>
      <div class="cat-grid">
        ${visibleCats.map(c => `<button type="button" class="cat ${c.key === st.category ? 'on' : ''}" data-cat="${esc(c.key)}">
          <span>${c.icon}</span><small>${esc(catName(c))}</small></button>`).join('')}
      </div>
      <h3 class="mt">${t('freqHow')}</h3>
      <div class="seg" id="freqSeg">
        <button type="button" data-fq="w">🔁 ${t('freqWeekly')}</button>
        <button type="button" data-fq="m">📅 ${t('freqMonthly')}</button>
      </div>
      <p class="muted small">${t('freqHint')}</p>
    </section>

    <section class="card form">
      <label>🏪 ${t('supplier')}
        <input id="supplier" list="suppliers" value="${esc(st.supplier)}" placeholder="${t('supplierPh')}" maxlength="80" autocomplete="off">
        <datalist id="suppliers">${Object.values(supMemory).map(s => `<option value="${esc(s.name)}">`).join('')}</datalist>
      </label>
      <div class="two">
        <label>📅 ${t('expDate')}<input type="date" id="day" value="${st.day}" max="${isoDay()}"></label>
        <label>#️⃣ ${t('invoiceNo')}<input id="invoice" value="${esc(st.invoice_no)}" maxlength="40" dir="ltr"></label>
      </div>
    </section>

    <section class="card" id="accCard" hidden>
      <label class="chk-line"><input type="checkbox" id="acc"> 📥 ${t('accumCheck')}</label>
      <p class="muted small">${t('accumHint')}</p>
      <div id="accInfo"></div>
    </section>

    <section class="card" id="amountCard"></section>

    <section class="card totals red" id="expTotals"></section>

    <section class="card">
      <h3>${t('paidHow')}</h3>
      <div class="seg">
        <button type="button" data-pay="bank" class="${st.payment === 'bank' ? 'on' : ''}">🏦 ${t('payBank')}</button>
        <button type="button" data-pay="cash" class="${st.payment === 'cash' ? 'on' : ''}">💶 ${t('payCash')}</button>
      </div>
    </section>

    ${(existing?.invoice_no || '').startsWith('auto:') ? '' : `<section class="card">
      <label class="chk-line"><input type="checkbox" id="rec"> 🔁 ${t('recurringCheck')}</label>
      <p class="muted small">${t('recurringCheckHint')}</p>
    </section>`}

    <section class="card">
      <h3>📷 ${t('invoicePhoto')}</h3>
      <div id="photoBox" class="photo-box"></div>
      <input type="file" id="photoIn" accept="image/*" capture="environment" hidden>
      <input type="file" id="photoGal" accept="image/*" hidden>
      <div class="row">
        <button class="btn" id="photoBtn"></button>
        <button class="btn" id="galBtn" type="button">🖼️ ${t('fromGallery')}</button>
        <button class="btn danger" id="photoDel" hidden>${t('removePhoto')}</button>
      </div>
    </section>

    <section class="card">
      <h3>📝 ${t('note')}</h3>
      <textarea id="note" rows="2" maxlength="2000">${esc(st.note)}</textarea>
    </section>

    ${existing ? `<button class="btn danger wide" id="del">🗑️ ${t('deleteExpense')}</button>` : ''}

    <div class="save-bar">
      <span id="dirty" class="dirty" hidden>${t('unsaved')}</span>
      <button class="btn big primary" id="save">💾 ${t('save')}</button>
    </div>
  `;

  const setDirty = (v = true) => { guard.dirty = v; $('#dirty').hidden = !v; };

  // ---------- خانة المبلغ ----------
  function syncSimple() {
    for (const { k } of EXP_RATES) st[k] = 0;
    st[rateKey(rate)] = amount;
  }
  function drawAmount() {
    const box = $('#amountCard');
    if (!split) {
      box.innerHTML = `
        <h3>💶 ${t(addMode ? 'accumNewAmount' : 'amountTtc')}</h3>
        <div class="amount solo red"><span class="inp"><input id="amt" inputmode="decimal" value="${amountStr(amount)}" placeholder="0" dir="ltr"><i>€</i></span></div>
        <h3 class="mt">${t('tvaRateExp')}</h3>
        <div class="seg rates">${EXP_RATES.map(x => `<button type="button" data-rate="${x.r}" class="${x.r === rate ? 'on' : ''}">${RATE_LABEL(x.r)}</button>`).join('')}</div>
        <button type="button" class="link" id="toSplit">➕ ${t('splitRates')}</button>`;
      const a = $('#amt');
      a.oninput = () => { a.value = a.value.replace(/[^\d.,]/g, ''); amount = parseAmount(a.value); syncSimple(); drawTotals(); setDirty(); };
      a.onfocus = () => a.select();
      box.querySelectorAll('[data-rate]').forEach(b => b.onclick = () => {
        rate = Number(b.dataset.rate); rateTouched = true; syncSimple();
        box.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('on', x === b));
        drawTotals(); setDirty();
      });
      $('#toSplit').onclick = () => { split = true; drawAmount(); };
    } else {
      box.innerHTML = `
        <h3>💶 ${t('amountTtc')}</h3>
        <p class="muted small">${t('splitHint')}</p>
        ${EXP_RATES.map(x => `
          <label class="split-row"><span>TVA ${RATE_LABEL(x.r)}</span>
            <span class="inp"><input data-sk="${x.k}" inputmode="decimal" value="${amountStr(st[x.k])}" placeholder="0" dir="ltr"><i>€</i></span>
          </label>`).join('')}
        <button type="button" class="link" id="toSimple">↩️ ${t('oneRate')}</button>`;
      box.querySelectorAll('[data-sk]').forEach(inp => {
        inp.oninput = () => { inp.value = inp.value.replace(/[^\d.,]/g, ''); st[inp.dataset.sk] = parseAmount(inp.value); drawTotals(); setDirty(); };
        inp.onfocus = () => inp.select();
      });
      $('#toSimple').onclick = () => {
        const used = EXP_RATES.filter(x => st[x.k] > 0);
        rate = used[0]?.r ?? rate;
        amount = EXP_RATES.reduce((s, x) => s + st[x.k], 0);
        split = false; syncSimple(); drawAmount(); drawTotals();
      };
    }
  }
  function drawTotals() {
    const c = computeExpense(st);
    $('#expTotals').innerHTML = `
      <div class="big-total"><span>TTC</span><b>${fmtMoney(c.ttc)}</b></div>
      <div class="line"><span>${t('expTotalHt')}</span><span>${fmtMoney(c.ht)}</span></div>
      ${Object.entries(c.byRate).filter(([r]) => Number(r) > 0).map(([r, v]) =>
        `<div class="line"><span>TVA ${fmtPct(r)}</span><span>${fmtMoney(v.tva)}</span></div>`).join('')}
      <div class="line net"><span>${t('expTva')}</span><b>${fmtMoney(c.tva)}</b></div>`;
    drawAccInfo();
  }

  // ---------- خانة شهرية تراكمية ----------
  async function findAccTarget() {
    accTarget = null;
    if (addMode) { accTarget = existing; return; }
    if (!isNew || !accOn()) return;
    const ym = st.day.slice(0, 7);
    monthCache[ym] ||= db.listExpenses(...monthRange(ym));
    const rows = await monthCache[ym];
    const k = supKey(st.supplier);
    accTarget = rows.filter(r => supKey(r.supplier) === k && !(r.invoice_no || '').startsWith('auto:'))
      .sort((a, b) => b.id - a.id)[0] || null;
  }
  function drawAccInfo() {
    const box = $('#accInfo'); if (!box) return;
    if (!(isNew || addMode) || !accOn()) { box.innerHTML = ''; return; }
    if (!accTarget) { box.innerHTML = `<div class="status todo"><small>🆕 ${esc(t('accumFirst'))}</small></div>`; return; }
    const before = computeExpense(accTarget).ttc;
    const add = computeExpense(st).ttc;
    box.innerHTML = `<div class="status done"><small>📥 ${esc(t('accumNow'))} <b>${fmtMoney(before)}</b><br>
      ➕ ${esc(t('accumAfter'))} <b>${fmtMoney(before + add)}</b></small></div>
      ${addMode ? `<button type="button" class="link" id="accFix">✏️ ${t('accumFix')}</button>` : ''}`;
    const fx = $('#accFix');
    if (fx) fx.onclick = () => { forceEditId = existing.id; guard.dirty = false; renderExpenseForm(view, idArg); };
  }
  async function refreshAcc() {
    const card = $('#accCard');
    card.hidden = !st.supplier.trim();
    $('#acc').checked = accOn();
    await findAccTarget(); drawAccInfo();
  }
  $('#acc').onchange = async e => {
    const k = supKey(st.supplier); if (!k) return;
    if (e.target.checked) amap[k] = true; else delete amap[k];
    await refreshAcc();
    try { await db.saveSettings({ exp_accum_sup: amap }); toast(t('saved')); } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
    if (!isNew) { guard.dirty = false; renderExpenseForm(view, idArg); }
  };

  // ---------- الصنف والمورد ----------
  function drawFreq() {
    const f = curFreq();
    view.querySelectorAll('[data-fq]').forEach(b => b.classList.toggle('on', b.dataset.fq === f));
  }
  view.querySelectorAll('[data-fq]').forEach(b => b.onclick = async () => {
    const sup = st.supplier.trim();
    if (!sup && !st.category) { toast(t('pickCatFirst'), 'err'); return; }
    if (sup) smap[supKey(sup)] = b.dataset.fq; else fmap[st.category] = b.dataset.fq;
    drawFreq();
    try { await db.saveSettings(sup ? { exp_freq_sup: smap } : { exp_freq: fmap }); toast(t('saved')); } catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });
  function pickCategory(key, fromUser = true) {
    st.category = key; drawFreq();
    view.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === key));
    const c = cats.find(x => x.key === key);
    if (c && !rateTouched && !split) { rate = Number(c.default_tva); syncSimple(); drawAmount(); drawTotals(); }
    if (isNew && fromUser && !payTouched) setPayment(CASH_CATS.includes(key) ? 'cash' : 'bank');
    if (fromUser) setDirty();
  }
  view.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => pickCategory(b.dataset.cat));

  const sup = $('#supplier');
  sup.oninput = () => {
    st.supplier = sup.value; setDirty(); drawFreq(); refreshAcc();
    const m = supMemory[sup.value.trim().toLowerCase()];
    if (m && isNew) {
      if (m.category) { rateTouched = false; pickCategory(m.category); }
      if (m.rate != null && !split) { rate = m.rate; rateTouched = true; syncSimple(); drawAmount(); drawTotals(); }
      if (m.payment) setPayment(m.payment);
    }
  };
  $('#day').onchange = e => { st.day = e.target.value || st.day; setDirty(); refreshAcc(); };
  $('#invoice').oninput = e => { st.invoice_no = e.target.value; setDirty(); };
  $('#note').oninput = e => { st.note = e.target.value; setDirty(); };

  function setPayment(p) {
    st.payment = p;
    view.querySelectorAll('[data-pay]').forEach(b => b.classList.toggle('on', b.dataset.pay === p));
  }
  view.querySelectorAll('[data-pay]').forEach(b => b.onclick = () => { payTouched = true; setPayment(b.dataset.pay); setDirty(); });

  // ---------- الصورة ----------
  async function drawPhoto() {
    let url = null;
    if (pendingPhoto) url = URL.createObjectURL(pendingPhoto);
    else if (st.photo_path && !removePhoto) url = await db.photoUrl(st.photo_path);
    $('#photoBox').innerHTML = url ? `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt=""></a>` : '';
    $('#photoBtn').textContent = url ? `🔄 ${t('changePhoto')}` : `📷 ${t('addPhoto')}`;
    $('#photoDel').hidden = !url;
  }
  $('#photoBtn').onclick = () => $('#photoIn').click();
  $('#galBtn').onclick = () => $('#photoGal').click();
  $('#photoIn').onchange = $('#photoGal').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    pendingPhoto = await compressImage(f); removePhoto = false; e.target.value = '';
    drawPhoto(); setDirty();
  };
  $('#photoDel').onclick = () => { pendingPhoto = null; removePhoto = true; drawPhoto(); setDirty(); };

  // ---------- حفظ / حذف ----------
  $('#save').onclick = async () => {
    if (!st.category) { toast(t('needCategory'), 'err'); return; }
    if (!split) syncSimple();
    if (computeExpense(st).ttc <= 0) { toast(t('needAmount'), 'err'); return; }
    // تنبيه: نفس المورد ونفس المبلغ تقريباً مسجّل قبل أيام (تسجيل مرتين بالغلط)
    if ((isNew || addMode) && supKey(st.supplier)) {
      try {
        const amt = computeExpense(st).ttc, near = (a, b) => Math.abs(a - b) <= Math.max(1, b * 0.03);
        const hits = [];
        for (const x of await db.listExpenses(addDays(st.day, -3), addDays(st.day, 3))) {
          if (supKey(x.supplier) !== supKey(st.supplier) || (x.invoice_no || '').startsWith('auto:')) continue;
          const lines = [...String(x.note || '').matchAll(/^(\d\d)\/(\d\d): ([\d.,]+) €\s*$/gm)];
          if (lines.length) { for (const m of lines) { const d = `${x.day.slice(0, 4)}-${m[2]}-${m[1]}`; const v = Number(m[3].replace(',', '.'));
              if (Math.abs(daysBetween(d, st.day)) <= 3 && near(amt, v)) hits.push(`${m[1]}/${m[2]}: ${fmtMoney(v)}`); } }
          else if (x.id !== st.id && near(amt, computeExpense(x).ttc)) hits.push(`${x.day.slice(8)}/${x.day.slice(5, 7)}: ${fmtMoney(computeExpense(x).ttc)}`);
        }
        if (hits.length && !confirm(t('dupWarn', { s: st.supplier.trim(), list: hits.join(' · ') }))) return;
      } catch (e) { console.error('dup check', e); }
    }
    const btn = $('#save');
    btn.disabled = true; btn.textContent = t('saving');
    try {
      let photo_path = removePhoto ? null : st.photo_path;
      if (pendingPhoto) photo_path = await db.uploadPhoto(`expenses/${st.day.slice(0, 7)}`, pendingPhoto);
      let row = {
        ...(st.id ? { id: st.id } : {}),
        day: st.day, category: st.category,
        supplier: st.supplier.trim() || null, invoice_no: st.invoice_no.trim() || null,
        ...Object.fromEntries(EXP_RATES.map(x => [x.k, st[x.k]])),
        payment: st.payment, note: st.note.trim() || null, photo_path,
      };
      // خانة تراكمية: نجمع المبلغ على خانة هذا الشهر بدل سطر جديد
      if ((isNew || addMode) && accOn()) {
        if (!addMode) { monthCache[st.day.slice(0, 7)] = null; await findAccTarget(); }
        const tg = addMode ? await db.getExpense(existing.id) : accTarget && await db.getExpense(accTarget.id);
        if (tg) {
          const dm = d => d.slice(8) + '/' + d.slice(5, 7);
          const hist = /^\d\d\/\d\d: /m.test(tg.note || '') ? [] : [`${dm(tg.day)}: ${amountStr(computeExpense(tg).ttc)} €`];
          row = {
            id: tg.id, day: tg.day > st.day ? tg.day : st.day, category: tg.category, supplier: tg.supplier,
            invoice_no: tg.invoice_no || row.invoice_no,
            ...Object.fromEntries(EXP_RATES.map(x => [x.k, Math.round(((Number(tg[x.k]) || 0) + st[x.k]) * 100) / 100])),
            payment: tg.payment,
            note: [tg.note, ...hist, `${dm(st.day)}: ${amountStr(computeExpense(st).ttc)} €`, st.note.trim()].filter(Boolean).join('\n'),
            photo_path: pendingPhoto ? photo_path : tg.photo_path,
          };
        }
      }
      await db.saveExpense(row);
      // مصروف سجّلتموه بيدكم يعوّض النسخة التلقائية لنفس المورد (±3 أيام)
      if (!(row.invoice_no || '').startsWith('auto:') && supKey(row.supplier)) {
        const near = (await db.listExpenses(addDays(st.day, -3), addDays(st.day, 3)))
          .filter(x => x.id !== row.id && (x.invoice_no || '').startsWith('auto:') && supKey(x.supplier) === supKey(row.supplier))
          .sort((a, b) => Math.abs(daysBetween(a.day, st.day)) - Math.abs(daysBetween(b.day, st.day)))[0];
        if (near) { await db.deleteExpense(near.id); await skipAuto(near.invoice_no); toast(t('autoReplaced')); }
      }
      const recBox = $('#rec');
      if (recBox && recBox.checked) {
        const rules = (await db.getSettings()).recurring || [];
        const nr = { id: Date.now().toString(36), supplier: row.supplier, category: row.category, payment: row.payment, note: row.note,
          start: row.day, ...Object.fromEntries(EXP_RATES.map(x => [x.k, st[x.k]])) };
        // لا نضيف قاعدة موجودة من قبل (نفس المورد ونفس المبلغ)
        if (!rules.some(r => recSig(r) === recSig(nr))) { rules.push(nr); await db.saveSettings({ recurring: rules }); }
      }
      setDirty(false);
      toast(t('saved'));
      go(`#/expenses/${backArg()}`);
    } catch (e) {
      console.error(e);
      toast(t('saveError'), 'err');
      btn.disabled = false; btn.textContent = `💾 ${t('save')}`;
    }
  };
  const del = $('#del');
  const delTop = $('#delTop');
  if (delTop) delTop.onclick = () => del.click();
  if (del) del.onclick = async () => {
    if (!confirm(t('deleteConfirm'))) return;
    try { await db.deleteExpense(st.id); await skipAuto(st.invoice_no); setDirty(false); toast(t('deleted')); go(`#/expenses/${backArg()}`); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  };

  drawAmount(); drawFreq();
  drawTotals(); refreshAcc();
  drawPhoto();
  return () => { guard.dirty = false; };
}
