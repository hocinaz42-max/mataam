import { t, getLang, fmtMoney, fmtMonth, fmtDayShort, fmtDateTime } from '../i18n.js';
import { db, parseAmount, isoDay, addMonths, addDays, monthRange } from '../db.js';
import { $, esc, toast, guard, go, live } from '../ui.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const amountStr = n => { n = Number(n); return n ? (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')) : ''; };
const validYm = (ym, def) => (/^\d{4}-\d{2}$/.test(ym || '') ? ym : def);
const arrowPrev = () => (document.dir === 'rtl' ? '→' : '←');
const arrowNext = () => (document.dir === 'rtl' ? '←' : '→');

export function activeIn(emp, ym) {
  const [from, to] = monthRange(ym);
  // بدون تاريخ بداية: نعتبر يوم إضافة العامل للتطبيق هو البداية (حتى لا تظهر رواتب لأشهر لم يعمل فيها)
  const start = emp.start_date || (emp.created_at || '').slice(0, 10) || to;
  return start <= to && (!emp.end_date || emp.end_date >= from);
}

// يجهّز رواتب الشهر: ينشئ سطراً لكل عامل يعمل في هذا الشهر (مرة واحدة، ثم يبقى ثابتاً)
export async function loadPayrollMonth(ym) {
  const thisMonth = isoDay().slice(0, 7);
  const employees = await db.rows('employees', { order: [['name', true]] });
  let months = await db.rows('payroll_months', { eq: { month: ym } });
  if (ym <= thisMonth) {
    const missing = employees
      .filter(e => activeIn(e, ym) && !months.some(m => m.employee_id === e.id))
      .map(e => ({ employee_id: e.id, month: ym, net_due: isDaily(e) ? (Number(e.bank_amount) || 0) : e.monthly_net, charges: isDaily(e) ? 0 : e.monthly_charges }));
    if (missing.length) {
      await db.insertMissing('payroll_months', missing, 'employee_id,month');
      months = await db.rows('payroll_months', { eq: { month: ym } });
    }
  }
  const payments = await db.rows('payroll_payments', { eq: { month: ym }, order: [['day', true], ['id', true]] });
  const list = employees
    .filter(e => activeIn(e, ym) || months.some(m => m.employee_id === e.id) || payments.some(p => p.employee_id === e.id))
    .map(e => {
      const m = months.find(x => x.employee_id === e.id);
      const pays = payments.filter(p => p.employee_id === e.id);
      const due = r2(m ? m.net_due : (isDaily(e) ? e.bank_amount : e.monthly_net));
      const charges = r2(m ? m.charges : e.monthly_charges);
      const paid = r2(pays.reduce((s, p) => s + Number(p.amount), 0));
      const advances = r2(pays.filter(p => p.kind === 'advance').reduce((s, p) => s + Number(p.amount), 0));
      return { emp: e, row: m, pays, due, charges, paid, advances, remaining: r2(due - paid) };
    });
  const sum = k => r2(list.reduce((s, x) => s + x[k], 0));
  return {
    list,
    totals: { due: sum('due'), charges: sum('charges'), paid: sum('paid'), cost: r2(sum('due') + sum('charges')), remaining: r2(sum('due') - sum('paid')) },
  };
}


// =====================================================================
//  العمال باليوم أو بالأسبوع: جدول الحضور، والأجرة تُحسب وحدها
// =====================================================================
export const isDaily = e => e && (e.pay_type === 'day' || e.pay_type === 'week');
const dow = d => new Date(d + 'T12:00:00').getDay();               // 0 = الأحد
export const mondayOf = d => addDays(d, -((dow(d) + 6) % 7));
export function rateFor(e, d) {
  if (e.pay_type === 'week') return Number(e.week_rate) || 0;
  const we = Number(e.weekend_rate) || 0;
  return we > 0 && (dow(d) === 0 || dow(d) === 6) ? we : Number(e.day_rate) || 0;
}
const WD = { ar: ['إثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت', 'أحد'], fr: ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'] };

// يجعل راتب الشهر = مجموع أيام العمل المسجّلة (فتبقى الأرباح والتقارير صحيحة)
export async function syncWorkMonth(empId, ym) {
  const [from, to] = monthRange(ym);
  const [emp, days, rows] = await Promise.all([
    db.one('employees', empId),
    db.rows('work_days', { eq: { employee_id: empId }, gte: { day: from }, lte: { day: to }, order: [['day', true]] }),
    db.rows('payroll_months', { eq: { employee_id: empId, month: ym } }),
  ]);
  if (!emp) return;
  // أول أسبوع من الشهر (الأيام 1..bank_days) يغطيه التحويل البنكي، فلا يُدفع عنه نقداً (أجرته 0)
  const free = emp.pay_type === 'day' ? Number(emp.bank_days) || 0 : 0;
  let cash = 0;
  for (const d of days) {
    const want = free && Number(d.day.slice(8)) <= free ? 0 : rateFor(emp, d.day);
    if (Number(d.amount) !== want) await db.save('work_days', { id: d.id, employee_id: empId, day: d.day, amount: want });
    cash += want;
  }
  const bank = isDaily(emp) ? Number(emp.bank_amount) || 0 : 0;
  const net = r2(bank + cash);
  const cur = rows[0];
  if (cur) { if (Number(cur.net_due) !== net || Number(cur.charges)) await db.save('payroll_months', { id: cur.id, employee_id: empId, month: ym, net_due: net, charges: 0, note: cur.note }); }
  else if (net) await db.save('payroll_months', { employee_id: empId, month: ym, net_due: net, charges: 0 });
  await syncAutoCash(emp, ym);
}

// دفعة نقدية تلقائية لكل يوم عمل (إذا فعّلتم "النقد كل يوم"): علامتها note = auto:التاريخ
async function syncAutoCash(emp, ym) {
  const [from, to] = monthRange(ym);
  const [wd, pays] = await Promise.all([
    db.rows('work_days', { eq: { employee_id: emp.id }, gte: { day: from }, lte: { day: to } }),
    db.rows('payroll_payments', { eq: { employee_id: emp.id, month: ym } }),
  ]);
  const on = emp.cash_daily && emp.pay_type === 'day';
  const want = new Map(on ? wd.filter(x => Number(x.amount) > 0).map(x => ['auto:' + x.day, x]) : []);
  for (const p of pays.filter(p => typeof p.note === 'string' && p.note.startsWith('auto:'))) {
    const w = want.get(p.note);
    if (!w || Number(p.amount) !== Number(w.amount)) await db.remove('payroll_payments', p.id); else want.delete(p.note);
  }
  for (const [note, w] of want) await db.save('payroll_payments', { employee_id: emp.id, month: ym, day: w.day, amount: Number(w.amount), kind: 'salary', payment: 'cash', note });
}

async function toggleWork(emp, d, on) {
  const ex = await db.rows('work_days', { eq: { employee_id: emp.id, day: d } });
  if (on && !ex.length) await db.save('work_days', { employee_id: emp.id, day: d, amount: rateFor(emp, d) });
  if (!on) for (const x of ex) await db.remove('work_days', x.id);
  await syncWorkMonth(emp.id, d.slice(0, 7));
}

let wkStart = null, wkBusy = 0;
async function drawWeek(box, ym, onDone) {
  const today = isoDay();
  if (!wkStart) wkStart = mondayOf(ym === today.slice(0, 7) ? today : monthRange(ym)[1]);
  const ds = [...Array(7)].map((_, i) => addDays(wkStart, i));
  const [emps, days] = await Promise.all([
    db.rows('employees', { order: [['name', true]] }),
    db.rows('work_days', { gte: { day: ds[0] }, lte: { day: ds[6] } }),
  ]);
  const workers = emps.filter(e => isDaily(e) && (!e.end_date || e.end_date >= ds[0]) && (!e.start_date || e.start_date <= ds[6]));
  if (!workers.length) { box.hidden = true; return; }
  box.hidden = false;
  const dm = d => d.slice(8) + '/' + d.slice(5, 7);
  const names = WD[getLang()] || WD.ar;
  const has = (e, d) => days.some(x => String(x.employee_id) === String(e.id) && x.day === d);
  box.innerHTML = `
    <h3>📅 ${t('weekGrid')}</h3>
    <div class="wk-nav">
      <button type="button" class="round" id="wkPrev">${arrowPrev()}</button>
      <b dir="ltr">${dm(ds[0])} – ${dm(ds[6])}</b>
      <button type="button" class="round" id="wkNext" ${ds[6] >= today ? 'disabled' : ''}>${arrowNext()}</button>
    </div>
    <div class="wk-scroll"><table class="wk">
      <thead><tr><th></th>${ds.map((d, i) => `<th class="${d === today ? 'today' : ''}">${names[i]}<small dir="ltr">${dm(d)}</small></th>`).join('')}</tr></thead>
      <tbody>${workers.map(e => {
        if (e.pay_type === 'week') {
          const on = has(e, ds[0]);
          return `<tr><td class="nm">${esc(e.name)}<small>${fmtMoney(on ? rateFor(e, ds[0]) : 0)}</small></td>
            <td colspan="7"><label class="wk-week"><input type="checkbox" data-e="${e.id}" data-d="${ds[0]}" ${on ? 'checked' : ''}>
            ${t('workedThisWeek')} (${fmtMoney(e.week_rate)})</label></td></tr>`;
        }
        const n = ds.filter(d => has(e, d)).length;
        const sum = days.filter(x => String(x.employee_id) === String(e.id)).reduce((a, x) => a + Number(x.amount), 0);
        return `<tr><td class="nm">${esc(e.name)}<small>${n} · ${fmtMoney(sum)}</small></td>${ds.map(d =>
          `<td><input type="checkbox" aria-label="${esc(e.name)} ${d}" data-e="${e.id}" data-d="${d}" ${has(e, d) ? 'checked' : ''} ${d > today ? 'disabled' : ''}></td>`).join('')}</tr>`;
      }).join('')}</tbody>
    </table></div>
    <p class="muted small">✅ ${t('weekHelp')}</p>`;
  box.querySelector('#wkPrev').onclick = () => { wkStart = addDays(wkStart, -7); drawWeek(box, ym, onDone); };
  box.querySelector('#wkNext').onclick = () => { wkStart = addDays(wkStart, 7); drawWeek(box, ym, onDone); };
  box.querySelectorAll('input[data-e]').forEach(c => c.onchange = async () => {
    const e = workers.find(w => String(w.id) === c.dataset.e);
    c.disabled = true; wkBusy++;
    try { await toggleWork(e, c.dataset.d, c.checked); }
    catch (err) { console.error(err); c.checked = !c.checked; toast(t('saveError'), 'err'); }
    c.disabled = false; wkBusy--;
    if (!wkBusy && onDone) onDone();
  });
}

// تحويلات بنكية لم تُسجَّل بعد: الشهر الحالي (يُدفع في أول الشهر) + الشهر الماضي إذا بقي منه شيء
async function bankReminders(thisMonth) {
  const out = [];
  const emps = (await db.rows('employees')).filter(e => Number(e.bank_amount) > 0);
  for (const m of [addMonths(thisMonth, -1), thisMonth]) {
    const pays = await db.rows('payroll_payments', { eq: { month: m } });
    for (const e of emps.filter(e => activeIn(e, m))) {
      const paid = r2(pays.filter(p => p.employee_id === e.id && p.payment === 'bank').reduce((a, p) => a + Number(p.amount), 0));
      const left = r2(Number(e.bank_amount) - paid);
      if (left > 0.009) out.push({ emp: e, ym: m, left });
    }
  }
  return out;
}

// =====================================================================
//  رواتب الشهر
// =====================================================================
const resynced = new Set();
export async function renderPayroll(view, ymArg) {
  const thisMonth = isoDay().slice(0, 7);
  const ym = validYm(ymArg, thisMonth);
  if (!resynced.has(ym) && ym <= thisMonth) {
    resynced.add(ym);
    try { for (const e of (await db.rows('employees')).filter(e => isDaily(e) && activeIn(e, ym))) await syncWorkMonth(e.id, ym); }
    catch (err) { console.error(err); }
  }
  const { list, totals } = await loadPayrollMonth(ym);
  const reminders = ym === thisMonth ? await bankReminders(thisMonth) : [];

  view.innerHTML = `
    <header class="day-nav">
      <button class="round" id="prev">${arrowPrev()}</button>
      <div class="day-title"><span>${t('payrollTitle')}<br><small>${esc(fmtMonth(ym))}</small></span></div>
      <button class="round" id="next" ${ym >= thisMonth ? 'disabled' : ''}>${arrowNext()}</button>
    </header>

    <section class="card totals purple">
      <div class="big-total"><span>${t('payrollCost')}</span><b>${fmtMoney(totals.cost)}</b></div>
      <div class="line"><span>${t('netForWorkers')}</span><span>${fmtMoney(totals.due)}</span></div>
      <div class="line"><span>${t('chargesLabel')}</span><span>${fmtMoney(totals.charges)}</span></div>
      <div class="line"><span>${t('paidSoFar')}</span><span>${fmtMoney(totals.paid)}</span></div>
      <div class="line net"><span>${t('remainingToPay')}</span><b>${fmtMoney(totals.remaining)}</b></div>
    </section>

    ${reminders.length ? `<section class="card status todo">
      <h3>🏦 ${t('remindBank')}</h3>
      ${reminders.map(r => `<a class="line" href="#/employee/${r.emp.id}/${r.ym}"><span>${esc(r.emp.name)} · ${esc(fmtMonth(r.ym))}</span><b>${fmtMoney(r.left)} ›</b></a>`).join('')}
    </section>` : ''}

    <section class="card wk-card" id="week" hidden></section>

    <section class="emp-list">
      ${list.length ? list.map(x => {
        const pct = x.due ? Math.min(100, Math.round(x.paid / x.due * 100)) : (x.paid ? 100 : 0);
        const done = x.due > 0 && x.remaining <= 0;
        return `<a class="emp-card ${done ? 'done' : ''}" href="#/employee/${x.emp.id}/${ym}">
          <div class="top">
            <span class="av">${esc(x.emp.name.trim()[0] || '?')}</span>
            <span class="nm"><b>${esc(x.emp.name)}</b><small>${esc(x.emp.role || '')}</small></span>
            <span class="end"><b>${fmtMoney(x.due)}</b><small>${isDaily(x.emp) ? (x.emp.pay_type === 'week' ? t('payWeek') : t('payDay')) : `${t('chargesShort')} ${fmtMoney(x.charges)}`}</small></span>
          </div>
          <div class="bar"><i class="${done ? 'green' : 'purple'}" style="width:${pct}%"></i></div>
          <div class="bot">
            <span>${t('paidSoFar')}: <b>${fmtMoney(x.paid)}</b>${x.advances ? ` <small>(${t('advancesShort')} ${fmtMoney(x.advances)})</small>` : ''}</span>
            <span class="${x.remaining < 0 ? 'warn' : ''}">${done
              ? (x.remaining < 0 ? `${t('overpaid')} ${fmtMoney(-x.remaining)}` : `✅ ${t('fullyPaid')}`)
              : `${t('remaining')}: <b>${fmtMoney(x.remaining)}</b>`}</span>
          </div>
        </a>`;
      }).join('') : `<div class="card center muted">${t('noEmployees')}</div>`}
    </section>

    <p class="muted small hint">ℹ️ ${t('payrollHint')}</p>

    <a class="fab purple" href="#/employee-edit/new">＋ ${t('newEmployee')}</a>
  `;

  $('#prev').onclick = () => { wkStart = null; go(`#/payroll/${addMonths(ym, -1)}`); };
  $('#next').onclick = () => { wkStart = null; go(`#/payroll/${addMonths(ym, 1)}`); };
  await drawWeek($('#week'), ym, () => { if (view.isConnected) renderPayroll(view, ym); });
  live(tb => {
    if (['employees', 'payroll_months', 'payroll_payments', 'work_days'].includes(tb) && view.isConnected && !guard.dirty
        && !wkBusy) renderPayroll(view, ym);
  });
}

// =====================================================================
//  صفحة عامل في شهر: الراتب + الدفعات
// =====================================================================
export async function renderEmployee(view, idArg, ymArg) {
  const thisMonth = isoDay().slice(0, 7);
  const ym = validYm(ymArg, thisMonth);
  const { list } = await loadPayrollMonth(ym);
  let x = list.find(i => String(i.emp.id) === String(idArg));
  if (!x) {
    const emp = await db.one('employees', idArg);
    if (!emp) { go('#/payroll'); return; }
    x = { emp, row: null, pays: [], due: 0, charges: 0, paid: 0, advances: 0, remaining: 0 };
  }
  const { emp } = x;
  const today = isoDay();
  const defaultDay = ym === thisMonth ? today : (ym < thisMonth ? today : monthRange(ym)[0]);
  const pay = { amount: 0, kind: 'advance', payment: 'cash', day: defaultDay };

  view.innerHTML = `
    <header class="form-head">
      <a class="round" href="#/payroll/${ym}">${arrowPrev()}</a>
      <h2>👷 ${esc(emp.name)}<small class="muted"> ${esc(emp.role || '')}</small></h2>
    </header>
    <header class="day-nav">
      <button class="round" id="prev">${arrowPrev()}</button>
      <div class="day-title"><span>${esc(fmtMonth(ym))}</span></div>
      <button class="round" id="next" ${ym >= thisMonth ? 'disabled' : ''}>${arrowNext()}</button>
    </header>

    <section class="card totals purple">
      <div class="big-total"><span>${t('remaining')}</span><b>${fmtMoney(Math.max(0, x.remaining))}</b></div>
      <div class="line"><span>${t('netThisMonth')}</span><span>${fmtMoney(x.due)}</span></div>
      <div class="line"><span>${t('paidSoFar')}</span><span>${fmtMoney(x.paid)}</span></div>
      ${x.remaining < 0 ? `<div class="line neg"><span>${t('overpaid')}</span><span>${fmtMoney(-x.remaining)}</span></div>` : ''}
    </section>

    <section class="card">
      <h3>💸 ${t('newPayment')}</h3>
      <div class="amount solo purple"><span class="inp"><input id="pamt" inputmode="decimal" placeholder="0" dir="ltr"><i>€</i></span></div>
      ${x.remaining > 0 ? `<button type="button" class="link" id="payRest">✅ ${t('payRest', { n: fmtMoney(x.remaining) })}</button>` : ''}
      <h3 class="mt">${t('paymentKind')}</h3>
      <div class="seg" id="kind">
        <button type="button" data-v="advance" class="on">⏩ ${t('advance')}</button>
        <button type="button" data-v="salary">💰 ${t('salaryPay')}</button>
      </div>
      <h3 class="mt">${t('paidHow')}</h3>
      <div class="seg" id="pway">
        <button type="button" data-v="cash" class="on">💶 ${t('payCash')}</button>
        <button type="button" data-v="bank">🏦 ${t('payBank')}</button>
      </div>
      <label class="form mt"><b>📅 ${t('payDate')}</b><input type="date" id="pday" value="${pay.day}" max="${today}"></label>
      <button class="btn big primary mt" id="addPay">💾 ${t('recordPayment')}</button>
    </section>

    <section class="card">
      <h3>🧾 ${t('paymentsOfMonth')}</h3>
      ${x.pays.length ? `<div class="pay-list">${x.pays.map(p => `
        <div class="pay-row">
          <span class="ic">${p.kind === 'advance' ? '⏩' : '💰'}</span>
          <span class="mid"><b>${fmtMoney(p.amount)}</b>
            <small>${p.kind === 'advance' ? t('advance') : t('salaryPay')} · ${p.payment === 'cash' ? '💶' : '🏦'}${String(p.note || '').startsWith('auto:') ? ' 🤖' : ''} · ${esc(fmtDayShort(p.day))}<br>
            ${esc(t('recordedBy', { name: db.nameOf(p.created_by), time: fmtDateTime(p.created_at) }))}</small></span>
          <button class="chip danger" data-del="${p.id}">🗑️</button>
        </div>`).join('')}</div>` : `<p class="muted">${t('noPayments')}</p>`}
    </section>

    ${Number(emp.bank_amount) > 0 ? `<section class="card" id="split"></section>` : ''}
    ${isDaily(emp) ? `<section class="card" id="wdays"></section>` : ''}

    <form class="card form" id="mf" ${isDaily(emp) ? 'hidden' : ''}>
      <h3>📄 ${t('salaryThisMonth')}</h3>
      <p class="muted small">${t('salaryThisMonthHint')}</p>
      <div class="two">
        <label>${t('netSalary')}<input name="net_due" inputmode="decimal" value="${amountStr(x.due)}" dir="ltr"></label>
        <label>${t('chargesLabel')}<input name="charges" inputmode="decimal" value="${amountStr(x.charges)}" dir="ltr"></label>
      </div>
      <label>${t('note')}<input name="note" value="${esc(x.row?.note || '')}" maxlength="200"></label>
      <button class="btn" type="submit">💾 ${t('saveSalary')}</button>
    </form>

    <a class="btn wide center" href="#/employee-edit/${emp.id}">✏️ ${t('editEmployee')}</a>
  `;

  const seg = (id, key) => $('#' + id).querySelectorAll('button').forEach(b => b.onclick = () => {
    pay[key] = b.dataset.v;
    $('#' + id).querySelectorAll('button').forEach(o => o.classList.toggle('on', o === b));
  });
  seg('kind', 'kind'); seg('pway', 'payment');
  const amt = $('#pamt');
  amt.oninput = () => { amt.value = amt.value.replace(/[^\d.,]/g, ''); pay.amount = parseAmount(amt.value); };
  const rest = $('#payRest');
  if (rest) rest.onclick = () => {
    pay.amount = x.remaining; amt.value = amountStr(x.remaining);
    pay.kind = 'salary';
    $('#kind').querySelectorAll('button').forEach(o => o.classList.toggle('on', o.dataset.v === 'salary'));
  };
  $('#pday').onchange = e => { pay.day = e.target.value || pay.day; };

  $('#addPay').onclick = async () => {
    if (!pay.amount) { toast(t('needAmount'), 'err'); return; }
    const btn = $('#addPay'); btn.disabled = true;
    try {
      await db.save('payroll_payments', { employee_id: emp.id, month: ym, day: pay.day, amount: pay.amount, kind: pay.kind, payment: pay.payment });
      toast(t('saved'));
      renderEmployee(view, emp.id, ym);
    } catch (e) { console.error(e); toast(t('saveError'), 'err'); btn.disabled = false; }
  };
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(t('deletePaymentConfirm'))) return;
    try { await db.remove('payroll_payments', b.dataset.del); toast(t('deleted')); renderEmployee(view, emp.id, ym); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });
  $('#mf').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const row = { employee_id: emp.id, month: ym, net_due: parseAmount(f.get('net_due')), charges: parseAmount(f.get('charges')), note: f.get('note').trim() || null };
    try {
      if (x.row) await db.save('payroll_months', { id: x.row.id, ...row });
      else await db.save('payroll_months', row);
      toast(t('saved'));
      renderEmployee(view, emp.id, ym);
    } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };
  if ($('#split')) {
    const bankDue = r2(emp.bank_amount), cashDue = r2(Math.max(0, x.due - bankDue));
    const sumBy = m => r2(x.pays.filter(p => p.payment === m).reduce((a, p) => a + Number(p.amount), 0));
    const bankPaid = sumBy('bank'), cashPaid = sumBy('cash');
    const row = (ic, nm, due, paid) => `<div class="line"><span>${ic} ${nm}</span><span>${fmtMoney(due)} − ${fmtMoney(paid)} = <b>${fmtMoney(Math.max(0, r2(due - paid)))}</b></span></div>`;
    $('#split').innerHTML = `<h3>${t('splitTitle')}</h3>
      ${row('🏦', t('bankShort'), bankDue, bankPaid)}${row('💶', t('cashShort'), cashDue, cashPaid)}
      ${bankDue > bankPaid ? `<button type="button" class="btn" id="payBankBtn">🏦 ${t('recordTransfer', { n: fmtMoney(bankDue - bankPaid) })}</button>` : ''}`;
    const pb = $('#payBankBtn');
    if (pb) pb.onclick = () => {
      pay.amount = r2(bankDue - bankPaid); amt.value = amountStr(pay.amount); pay.kind = 'salary'; pay.payment = 'bank';
      $('#kind').querySelectorAll('button').forEach(o => o.classList.toggle('on', o.dataset.v === 'salary'));
      $('#pway').querySelectorAll('button').forEach(o => o.classList.toggle('on', o.dataset.v === 'bank'));
      amt.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }
  if (isDaily(emp)) {
    const [from, to] = monthRange(ym);
    const wd = await db.rows('work_days', { eq: { employee_id: emp.id }, gte: { day: from }, lte: { day: to }, order: [['day', true]] });
    $('#wdays').innerHTML = `<h3>📅 ${t('daysWorked')}: ${wd.length}${emp.pay_type === 'week' ? ' ' + t('weeksShort') : ''}</h3>
      ${wd.length ? `<div class="pay-list">${wd.map(x => `<div class="pay-row"><span class="ic">✅</span>
        <span class="mid"><b>${fmtMoney(x.amount)}</b><small>${esc(fmtDayShort(x.day))}</small></span></div>`).join('')}</div>`
        : `<p class="muted">${t('noDaysYet')}</p>`}
      <p class="muted small">ℹ️ ${t('autoDueHint')}</p>`;
  }
  $('#prev').onclick = () => go(`#/employee/${emp.id}/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/employee/${emp.id}/${addMonths(ym, 1)}`);

  live(tb => {
    if (['payroll_months', 'payroll_payments', 'work_days'].includes(tb) && view.isConnected && !document.activeElement?.matches('input')) renderEmployee(view, emp.id, ym);
  });
}

// =====================================================================
//  بيانات العامل (جديد أو تعديل)
// =====================================================================
export async function renderEmployeeEdit(view, idArg) {
  const isNew = !idArg || idArg === 'new';
  const emp = isNew ? null : await db.one('employees', idArg);
  if (!isNew && !emp) { go('#/payroll'); return; }

  view.innerHTML = `
    <header class="form-head">
      <a class="round" href="${isNew ? '#/payroll' : `#/employee/${emp.id}`}">${arrowPrev()}</a>
      <h2>${isNew ? '👷 ' + t('newEmployee') : '✏️ ' + t('editEmployee')}</h2>
    </header>
    <form class="card form" id="ef">
      <label>👤 ${t('empName')}<input name="name" value="${esc(emp?.name || '')}" maxlength="60" required></label>
      <label>🍳 ${t('empRole')}<input name="role" value="${esc(emp?.role || '')}" maxlength="60" placeholder="${t('empRolePh')}"></label>
      <b>💼 ${t('payType')}</b>
      <div class="seg" id="ptype">
        ${['month', 'day', 'week'].map(v => `<button type="button" data-v="${v}" class="${(emp?.pay_type || 'month') === v ? 'on' : ''}">${t({ month: 'payMonth', day: 'payDay', week: 'payWeek' }[v])}</button>`).join('')}
      </div>
      <input type="hidden" name="pay_type" value="${emp?.pay_type || 'month'}">
      <div data-pt="month">
        <div class="two">
          <label>💶 ${t('netSalary')}<input name="monthly_net" inputmode="decimal" value="${amountStr(emp?.monthly_net)}" dir="ltr" placeholder="0"></label>
          <label>🏛️ ${t('chargesLabel')}<input name="monthly_charges" inputmode="decimal" value="${amountStr(emp?.monthly_charges)}" dir="ltr" placeholder="0"></label>
        </div>
        <p class="muted small">ℹ️ ${t('chargesHint')}</p>
      </div>
      <div data-pt="month day">
        <label>🏦 ${t('bankAmount')}<input name="bank_amount" inputmode="decimal" value="${amountStr(emp?.bank_amount)}" dir="ltr" placeholder="0"></label>
        <p class="muted small" data-pt="month">ℹ️ ${t('bankMonthHint')}</p>
      </div>
      <div data-pt="day">
        <div class="two">
          <label>💶 ${t('dayRate')}<input name="day_rate" inputmode="decimal" value="${amountStr(emp?.day_rate)}" dir="ltr" placeholder="0"></label>
          <label>🗓️ ${t('weekendRate')}<input name="weekend_rate" inputmode="decimal" value="${amountStr(emp?.weekend_rate)}" dir="ltr" placeholder="—"></label>
        </div>
      </div>
      <div data-pt="week">
        <label>💶 ${t('weekRate')}<input name="week_rate" inputmode="decimal" value="${amountStr(emp?.week_rate)}" dir="ltr" placeholder="0"></label>
      </div>
      <div data-pt="day">
        <label>🗓️ ${t('bankDays')}<input name="bank_days" inputmode="numeric" value="${emp?.bank_days || ''}" dir="ltr" placeholder="0"></label>
        <label class="chk-line"><input type="checkbox" name="cash_daily" ${emp?.cash_daily ? 'checked' : ''}> 💶 ${t('cashDaily')}</label>
        <p class="muted small">ℹ️ ${t('bankHint')}</p>
      </div>
      <p class="muted small" data-pt="day week">✅ ${t('dailyHint')}</p>
      <div class="two">
        <label>📅 ${t('startDate2')}<input type="date" name="start_date" value="${emp?.start_date || (isNew ? isoDay() : '')}" required></label>
        <label>🚪 ${t('endDate')}<input type="date" name="end_date" value="${emp?.end_date || ''}"></label>
      </div>
      <p class="muted small">${t('endDateHint')}</p>
      <label>📝 ${t('note')}<input name="note" value="${esc(emp?.note || '')}" maxlength="200"></label>
      <button class="btn big primary" type="submit">💾 ${t('save')}</button>
    </form>
    ${emp ? `<button class="btn danger wide" id="delEmp" type="button">🗑️ ${t('deleteEmployee')}</button>` : ''}
  `;
  const delEmp = $('#delEmp');
  if (delEmp) delEmp.onclick = async () => {
    if (!confirm(t('deleteEmployeeConfirm').replace('{n}', emp.name))) return;
    try {
      await db.remove('employees', emp.id);   // تُحذف معه رواتبه ودفعاته وأيامه
      guard.dirty = false;
      toast(t('deleted'));
      go('#/payroll');
    } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };
  $('#ef').oninput = () => { guard.dirty = true; };
  const showPt = v => {
    $('#ef').elements.pay_type.value = v;
    $('#ptype').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    view.querySelectorAll('[data-pt]').forEach(el => { el.hidden = !el.dataset.pt.split(' ').includes(v); });
  };
  $('#ptype').querySelectorAll('button').forEach(b => b.onclick = () => { showPt(b.dataset.v); guard.dirty = true; });
  showPt(emp?.pay_type || 'month');
  $('#ef').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const row = {
      ...(emp ? { id: emp.id } : {}),
      name: f.get('name').trim(),
      role: f.get('role').trim() || null,
      pay_type: f.get('pay_type'),
      monthly_net: f.get('pay_type') === 'month' ? parseAmount(f.get('monthly_net')) : 0,
      monthly_charges: f.get('pay_type') === 'month' ? parseAmount(f.get('monthly_charges')) : 0,
      day_rate: parseAmount(f.get('day_rate')),
      weekend_rate: parseAmount(f.get('weekend_rate')),
      week_rate: parseAmount(f.get('week_rate')),
      bank_amount: f.get('pay_type') === 'week' ? 0 : parseAmount(f.get('bank_amount')),
      bank_days: f.get('pay_type') === 'day' ? Math.min(31, parseInt(f.get('bank_days'), 10) || 0) : 0,
      cash_daily: f.get('pay_type') === 'day' && f.get('cash_daily') === 'on',
      start_date: f.get('start_date') || null,
      end_date: f.get('end_date') || null,
      note: f.get('note').trim() || null,
    };
    try {
      const saved = await db.save('employees', row);
      // إذا تغيّر الراتب: نحدّث راتب الشهر الحالي أيضاً، إلا إذا عدّلتموه يدوياً من قبل
      if (emp) {
        const ym = isoDay().slice(0, 7);
        const [cur] = await db.rows('payroll_months', { eq: { month: ym, employee_id: emp.id } });
        if (row.pay_type !== 'month') await syncWorkMonth(emp.id, ym);
        else if (cur && Number(cur.net_due) === Number(emp.monthly_net) && Number(cur.charges) === Number(emp.monthly_charges)) {
          await db.save('payroll_months', { id: cur.id, employee_id: emp.id, month: ym, net_due: row.monthly_net, charges: row.monthly_charges });
        }
      }
      guard.dirty = false;
      toast(t('saved'));
      go(`#/employee/${saved.id}`);
    } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };
  return () => { guard.dirty = false; };
}
