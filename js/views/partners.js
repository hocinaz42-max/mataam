import { t, fmtMoney, fmtDayShort, fmtDateTime } from '../i18n.js';
import { db, parseAmount, isoDay } from '../db.js';
import { computeProfit, computeHoldings, periodRange } from '../finance.js';
import { $, esc, toast, guard, go, live } from '../ui.js';

const PERIODS = ['month', 'year', 'all'];

export async function renderPartners(view, periodArg) {
  const period = PERIODS.includes(periodArg) ? periodArg : 'year';
  const [from, to] = await periodRange(period);
  const [d, h] = await Promise.all([computeProfit(from, to), computeHoldings()]);
  const me = db.me();
  const today = isoDay();
  const w = { partner_id: me.id, amount: 0, payment: 'cash', day: today };
  const good = d.profit >= 0;

  view.innerHTML = `
    <h2 class="page-title">🤝 ${t('partnersTile')}</h2>

    ${h ? `<section class="card totals green">
      <div class="big-total"><span>💰 ${t('holdTitle')}</span><b>${fmtMoney(h.total)}</b></div>
      ${h.bank ? `<div class="line"><span>🏦 ${t('holdBank')}</span><span>${fmtMoney(h.bank.balance)}</span></div>` : ''}
      ${h.cash ? `<div class="line"><span>💶 ${t('holdCash')}</span><span>${fmtMoney(h.cash.balance)}</span></div>` : ''}
      ${h.byPartner.map(p => `<div class="line"><span><b>${esc(p.name)}</b>${p.id === me.id ? ` (${t('you')})` : ''}</span><b>${fmtMoney(p.total)}</b></div>
        <div class="line"><small>${p.bank != null ? `🏦 ${fmtMoney(p.bank)}` : ''}${p.bank != null && p.cash != null ? ' · ' : ''}${p.cash != null ? `💶 ${fmtMoney(p.cash)}` : ''}</small><span></span></div>`).join('')}
      <p class="small" style="opacity:.85">${t('holdHint')}</p>
    </section>` : ''}

    <div class="seg period">
      ${PERIODS.map(p => `<button data-p="${p}" class="${p === period ? 'on' : ''}">${t('period_' + p)}</button>`).join('')}
    </div>
    <p class="muted small center">${esc(fmtDayShort(from))} ← ${esc(fmtDayShort(to))}</p>

    <section class="card totals ${good ? 'green' : 'red'}">
      <div class="big-total"><span>${good ? t('netProfit') : t('netLoss')}</span><b>${fmtMoney(Math.abs(d.profit))}</b></div>
      <div class="line"><span>➕ ${t('salesHt')}</span><span>${fmtMoney(d.salesHt)}</span></div>
      <div class="line"><span>➖ ${t('expensesHt')}</span><span>${fmtMoney(d.expHt)}</span></div>
      <div class="line"><span>➖ ${t('payrollWithCharges')}</span><span>${fmtMoney(d.payroll.total)}</span></div>
      <div class="line"><span>➖ ${t('commissionsHt')}</span><span>${fmtMoney(d.commissions)}</span></div>
      <p class="small" style="opacity:.9">⚠️ ${t('profitWarn')}</p>
    </section>

    <section class="partner-cards">
      ${d.byPartner.map(p => `
        <div class="card partner">
          <div class="pname"><span class="av">${esc(p.name.trim()[0] || '?')}</span><b>${esc(p.name)}</b>${p.id === me.id ? `<small>(${t('you')})</small>` : ''}</div>
          <div class="kv"><span>${t('shareOf', { pct: '50 %' })}</span><b>${fmtMoney(p.share)}</b></div>
          <div class="kv"><span>${t('withdrawn')}</span><b>${fmtMoney(p.withdrawn)}</b></div>
          ${good ? `<div class="kv big ${p.remaining < 0 ? 'neg' : 'pos'}"><span>${p.remaining < 0 ? t('overWithdrawn') : t('stillHis')}</span><b>${fmtMoney(Math.abs(p.remaining))}</b></div>` : ''}
        </div>`).join('')}
      ${d.byPartner.length < 2 ? `<div class="card muted">${t('secondPartnerMissing')}</div>` : ''}
    </section>

    ${d.settle ? `
      <section class="card settle">
        <h3>⚖️ ${t('toBeEqual')}</h3>
        <p>${t('settleGive', { a: esc(d.settle.from.name), b: esc(d.settle.to.name), n: fmtMoney(d.settle.give) })}</p>
        <p class="muted small">${t('settleOr', { b: esc(d.settle.to.name), n: fmtMoney(d.settle.orTake) })}</p>
      </section>` : (d.byPartner.length === 2 && d.withdrawals.length ? `<div class="status done">⚖️ ${t('equalNow')}</div>` : '')}

    <section class="card">
      <h3>💸 ${t('newWithdrawal')}</h3>
      <div class="seg" id="who">
        ${d.byPartner.map(p => `<button type="button" data-v="${p.id}" class="${p.id === me.id ? 'on' : ''}">${esc(p.name)}</button>`).join('')}
      </div>
      <div class="amount solo blue mt"><span class="inp"><input id="wamt" inputmode="decimal" placeholder="0" dir="ltr"><i>€</i></span></div>
      <div class="seg mt" id="wway">
        <button type="button" data-v="cash" class="on">💶 ${t('fromCashbox')}</button>
        <button type="button" data-v="bank">🏦 ${t('fromBank')}</button>
      </div>
      <div class="two mt form">
        <label>📅 ${t('payDate')}<input type="date" id="wday" value="${today}" max="${today}"></label>
        <label>📝 ${t('note')}<input id="wnote" maxlength="200"></label>
      </div>
      <button class="btn big primary mt" id="addW">💾 ${t('recordWithdrawal')}</button>
    </section>

    <section class="card">
      <h3>🧾 ${t('withdrawalsOfPeriod')}</h3>
      ${d.withdrawals.length ? `<div class="pay-list">${d.withdrawals.map(x => `
        <div class="pay-row">
          <span class="ic">${x.payment === 'cash' ? '💶' : '🏦'}</span>
          <span class="mid"><b>${esc(db.nameOf(x.partner_id))} — ${fmtMoney(x.amount)}</b>
            <small>${esc(fmtDayShort(x.day))}${x.note ? ' · ' + esc(x.note) : ''}<br>${esc(t('recordedBy', { name: db.nameOf(x.created_by), time: fmtDateTime(x.created_at) }))}</small></span>
          <button class="chip danger" data-del="${x.id}">🗑️</button>
        </div>`).join('')}</div>` : `<p class="muted">${t('noWithdrawals')}</p>`}
    </section>

    <p class="muted small hint">ℹ️ ${t('profitHint')}</p>
  `;

  view.querySelectorAll('[data-p]').forEach(b => b.onclick = () => go(`#/partners/${b.dataset.p}`));
  const seg = (id, key) => $('#' + id).querySelectorAll('button').forEach(b => b.onclick = () => {
    w[key] = b.dataset.v;
    $('#' + id).querySelectorAll('button').forEach(o => o.classList.toggle('on', o === b));
  });
  seg('who', 'partner_id'); seg('wway', 'payment');
  const amt = $('#wamt');
  amt.oninput = () => { amt.value = amt.value.replace(/[^\d.,]/g, ''); w.amount = parseAmount(amt.value); guard.dirty = !!w.amount; };
  $('#wday').onchange = e => { w.day = e.target.value || w.day; };
  $('#addW').onclick = async () => {
    if (!w.amount) { toast(t('needAmount'), 'err'); return; }
    const btn = $('#addW'); btn.disabled = true;
    try {
      await db.save('partner_withdrawals', { partner_id: w.partner_id, day: w.day, amount: w.amount, payment: w.payment, note: $('#wnote').value.trim() || null });
      guard.dirty = false;
      toast(t('saved'));
      renderPartners(view, period);
    } catch (e) { console.error(e); toast(t('saveError'), 'err'); btn.disabled = false; }
  };
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(t('deletePaymentConfirm'))) return;
    try { await db.remove('partner_withdrawals', b.dataset.del); toast(t('deleted')); renderPartners(view, period); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });

  live(tb => {
    if (view.isConnected && !guard.dirty && ['partner_withdrawals', 'daily_sales', 'expenses', 'payroll_months', 'employees'].includes(tb)) renderPartners(view, period);
  });
}
