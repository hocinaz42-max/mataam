import { t, fmtMoney, fmtMonth, fmtDayShort, fmtDateTime } from '../i18n.js';
import { db, parseAmount, isoDay, addMonths, monthRange } from '../db.js';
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
      .map(e => ({ employee_id: e.id, month: ym, net_due: e.monthly_net, charges: e.monthly_charges }));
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
      const due = r2(m ? m.net_due : e.monthly_net);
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
//  رواتب الشهر
// =====================================================================
export async function renderPayroll(view, ymArg) {
  const thisMonth = isoDay().slice(0, 7);
  const ym = validYm(ymArg, thisMonth);
  const { list, totals } = await loadPayrollMonth(ym);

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

    <section class="emp-list">
      ${list.length ? list.map(x => {
        const pct = x.due ? Math.min(100, Math.round(x.paid / x.due * 100)) : (x.paid ? 100 : 0);
        const done = x.due > 0 && x.remaining <= 0;
        return `<a class="emp-card ${done ? 'done' : ''}" href="#/employee/${x.emp.id}/${ym}">
          <div class="top">
            <span class="av">${esc(x.emp.name.trim()[0] || '?')}</span>
            <span class="nm"><b>${esc(x.emp.name)}</b><small>${esc(x.emp.role || '')}</small></span>
            <span class="end"><b>${fmtMoney(x.due)}</b><small>${t('chargesShort')} ${fmtMoney(x.charges)}</small></span>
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

  $('#prev').onclick = () => go(`#/payroll/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/payroll/${addMonths(ym, 1)}`);
  live(tb => {
    if (['employees', 'payroll_months', 'payroll_payments'].includes(tb) && view.isConnected && !guard.dirty) renderPayroll(view, ym);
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
            <small>${p.kind === 'advance' ? t('advance') : t('salaryPay')} · ${p.payment === 'cash' ? '💶' : '🏦'} · ${esc(fmtDayShort(p.day))}<br>
            ${esc(t('recordedBy', { name: db.nameOf(p.created_by), time: fmtDateTime(p.created_at) }))}</small></span>
          <button class="chip danger" data-del="${p.id}">🗑️</button>
        </div>`).join('')}</div>` : `<p class="muted">${t('noPayments')}</p>`}
    </section>

    <form class="card form" id="mf">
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
  $('#prev').onclick = () => go(`#/employee/${emp.id}/${addMonths(ym, -1)}`);
  $('#next').onclick = () => go(`#/employee/${emp.id}/${addMonths(ym, 1)}`);

  live(tb => {
    if (['payroll_months', 'payroll_payments'].includes(tb) && view.isConnected && !document.activeElement?.matches('input')) renderEmployee(view, emp.id, ym);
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
      <div class="two">
        <label>💶 ${t('netSalary')}<input name="monthly_net" inputmode="decimal" value="${amountStr(emp?.monthly_net)}" dir="ltr" placeholder="0"></label>
        <label>🏛️ ${t('chargesLabel')}<input name="monthly_charges" inputmode="decimal" value="${amountStr(emp?.monthly_charges)}" dir="ltr" placeholder="0"></label>
      </div>
      <p class="muted small">ℹ️ ${t('chargesHint')}</p>
      <div class="two">
        <label>📅 ${t('startDate2')}<input type="date" name="start_date" value="${emp?.start_date || (isNew ? isoDay() : '')}" required></label>
        <label>🚪 ${t('endDate')}<input type="date" name="end_date" value="${emp?.end_date || ''}"></label>
      </div>
      <p class="muted small">${t('endDateHint')}</p>
      <label>📝 ${t('note')}<input name="note" value="${esc(emp?.note || '')}" maxlength="200"></label>
      <button class="btn big primary" type="submit">💾 ${t('save')}</button>
    </form>
  `;
  $('#ef').oninput = () => { guard.dirty = true; };
  $('#ef').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const row = {
      ...(emp ? { id: emp.id } : {}),
      name: f.get('name').trim(),
      role: f.get('role').trim() || null,
      monthly_net: parseAmount(f.get('monthly_net')),
      monthly_charges: parseAmount(f.get('monthly_charges')),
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
        if (cur && Number(cur.net_due) === Number(emp.monthly_net) && Number(cur.charges) === Number(emp.monthly_charges)) {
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
