import { t, fmtMoney, fmtDayShort } from '../i18n.js';
import { db, parseAmount, isoDay } from '../db.js';
import { computeBank } from '../finance.js';
import { $, esc, toast, guard, go, live } from '../ui.js';

const ICON = { sales_cb: '💳', sales_uber: '🛵', expense: '🛒', salary: '👷', withdrawal: '🤝', deposit: '💶', in: '➕', out: '➖', adjust: '🔢' };

export async function renderBank(view) {
  const c = await computeBank();
  const today = isoDay();

  // ---------- أول مرة: رصيد البداية ----------
  if (!c) {
    view.innerHTML = `
      <h2 class="page-title">🏦 ${t('bankTile')}</h2>
      <form class="card form" id="of">
        <h3>${t('bankStartTitle')}</h3>
        <p class="muted">${t('bankStartHint')}</p>
        <label>📅 ${t('cashStartDay')}<input type="date" name="day" value="${today}" max="${today}" required></label>
        <label>🏦 ${t('cashStartAmount')}<input name="amount" inputmode="decimal" placeholder="0" dir="ltr"></label>
        <button class="btn big primary" type="submit">💾 ${t('save')}</button>
      </form>`;
    $('#of').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await db.saveSettings({ bank_opening: { day: f.get('day'), amount: parseAmount(f.get('amount')) } });
        toast(t('saved')); renderBank(view);
      } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
    };
    return;
  }

  const p = c.parts;
  const recent = c.events.slice(0, 40);
  const label = e => {
    if (e.kind === 'sales_cb') return t('bankSalesCb');
    if (e.kind === 'sales_uber') return t('bankSalesUber');
    if (e.kind === 'expense') return `${t('bankExpenses')}${e.label ? ' — ' + esc(e.label) : ''}`;
    if (e.kind === 'salary') return t('cashSalary');
    if (e.kind === 'withdrawal') return t('bankWithdrawals');
    if (e.kind === 'deposit') return t('bankDepositIn');
    return `${t('mvb_' + e.kind)}${e.label ? ' — ' + esc(e.label) : ''}`;
  };
  const mv = { kind: 'in', amount: 0, day: today };

  view.innerHTML = `
    <h2 class="page-title">🏦 ${t('bankTile')}</h2>

    <section class="card totals ${c.balance < 0 ? 'red' : 'green'}">
      <div class="big-total"><span>${t('bankBalance')}</span><b>${fmtMoney(c.balance)}</b></div>
      <div class="line"><span>${t('bankOpening', { d: esc(fmtDayShort(c.opening.day)) })}</span><span>${fmtMoney(c.opening.amount)}</span></div>
      ${p.sales_cb ? `<div class="line"><span>💳 ${t('bankSalesCb')}</span><span>${fmtMoney(p.sales_cb)}</span></div>` : ''}
      ${p.sales_uber ? `<div class="line"><span>🛵 ${t('bankSalesUber')}</span><span>${fmtMoney(p.sales_uber)}</span></div>` : ''}
      ${p.deposit ? `<div class="line"><span>💶 ${t('bankDepositIn')}</span><span>${fmtMoney(p.deposit)}</span></div>` : ''}
      ${p.in ? `<div class="line"><span>➕ ${t('mvb_in')}</span><span>${fmtMoney(p.in)}</span></div>` : ''}
      ${p.expense ? `<div class="line"><span>➖ ${t('bankExpenses')}</span><span>${fmtMoney(p.expense)}</span></div>` : ''}
      ${p.salary ? `<div class="line"><span>➖ ${t('bankSalary')}</span><span>${fmtMoney(p.salary)}</span></div>` : ''}
      ${p.withdrawal ? `<div class="line"><span>➖ ${t('bankWithdrawals')}</span><span>${fmtMoney(p.withdrawal)}</span></div>` : ''}
      ${p.out ? `<div class="line"><span>➖ ${t('mvb_out')}</span><span>${fmtMoney(p.out)}</span></div>` : ''}
      ${p.adjust ? `<div class="line"><span>🔢 ${t('mv_adjust')}</span><span>${fmtMoney(p.adjust)}</span></div>` : ''}
    </section>

    <section class="card">
      <h3>🔢 ${t('matchBank')}</h3>
      <p class="muted small">${t('matchBankHint')}</p>
      <div class="amount solo blue"><span class="inp"><input id="counted" inputmode="decimal" placeholder="0" dir="ltr"><i>€</i></span></div>
      <div id="countRes"></div>
    </section>

    <section class="card">
      <h3>🔁 ${t('newMovement')}</h3>
      <div class="seg" id="mkind">
        <button type="button" data-v="in" class="on">➕ ${t('mvb_in')}</button>
        <button type="button" data-v="out">➖ ${t('mvb_out')}</button>
      </div>
      <div class="amount solo blue mt"><span class="inp"><input id="mamt" inputmode="decimal" placeholder="0" dir="ltr"><i>€</i></span></div>
      <div class="two mt form">
        <label>📅 ${t('payDate')}<input type="date" id="mday" value="${today}" max="${today}" min="${c.opening.day}"></label>
        <label>📝 ${t('note')}<input id="mnote" maxlength="200"></label>
      </div>
      <button class="btn big primary mt" id="addM">💾 ${t('save')}</button>
    </section>

    <section class="card">
      <h3>📜 ${t('bankHistory')}</h3>
      <div class="pay-list">
        ${recent.map(e => `
          <div class="pay-row">
            <span class="ic">${ICON[e.kind] || '•'}</span>
            <span class="mid"><b>${label(e)}</b><small>${esc(fmtDayShort(e.day))}${e.created_by ? ' · ' + esc(db.nameOf(e.created_by)) : ''}</small></span>
            <b class="${e.amount < 0 ? 'neg-txt' : 'pos-txt'}">${fmtMoney(e.amount)}</b>
            ${e.id ? `<button class="chip danger" data-del="${e.id}">🗑️</button>` : (e.ref ? `<a class="chip" href="${e.ref}">↗</a>` : '')}
          </div>`).join('') || `<p class="muted">—</p>`}
      </div>
    </section>

    <details class="card">
      <summary>⚙️ ${t('changeOpening')}</summary>
      <form class="form mt" id="of">
        <div class="two">
          <label>📅 ${t('cashStartDay')}<input type="date" name="day" value="${c.opening.day}" max="${today}" required></label>
          <label>🏦 ${t('cashStartAmount')}<input name="amount" inputmode="decimal" value="${String(c.opening.amount).replace('.', ',')}" dir="ltr"></label>
        </div>
        <button class="btn" type="submit">💾 ${t('save')}</button>
      </form>
    </details>
  `;

  // ---------- عدّ الصندوق ----------
  const cnt = $('#counted');
  cnt.oninput = () => {
    cnt.value = cnt.value.replace(/[^\d.,]/g, '');
    if (!cnt.value) { $('#countRes').innerHTML = ''; return; }
    const diff = Math.round((parseAmount(cnt.value) - c.balance) * 100) / 100;
    $('#countRes').innerHTML = Math.abs(diff) < 0.01
      ? `<div class="status done">✅ ${t('countOk')}</div>`
      : `<div class="status todo">${diff > 0 ? t('countMore', { n: fmtMoney(diff) }) : t('countLess', { n: fmtMoney(-diff) })}</div>
         <button class="btn wide" id="fix">🔢 ${t('fixBalance')}</button>`;
    const fix = $('#fix');
    if (fix) fix.onclick = async () => {
      try {
        await db.save('bank_movements', { day: today, kind: 'adjust', amount: diff, note: t('matchBankNote', { n: fmtMoney(parseAmount(cnt.value)) }) });
        toast(t('saved')); renderBank(view);
      } catch (e) { console.error(e); toast(t('saveError'), 'err'); }
    };
  };

  // ---------- حركة جديدة ----------
  $('#mkind').querySelectorAll('button').forEach(b => b.onclick = () => {
    mv.kind = b.dataset.v;
    $('#mkind').querySelectorAll('button').forEach(o => o.classList.toggle('on', o === b));
  });
  const ma = $('#mamt');
  ma.oninput = () => { ma.value = ma.value.replace(/[^\d.,]/g, ''); mv.amount = parseAmount(ma.value); guard.dirty = !!mv.amount; };
  $('#mday').onchange = e => { mv.day = e.target.value || mv.day; };
  $('#addM').onclick = async () => {
    if (!mv.amount) { toast(t('needAmount'), 'err'); return; }
    try {
      await db.save('bank_movements', { day: mv.day, kind: mv.kind, amount: mv.amount, note: $('#mnote').value.trim() || null });
      guard.dirty = false; toast(t('saved')); renderBank(view);
    } catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  };
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(t('deletePaymentConfirm'))) return;
    try { await db.remove('bank_movements', b.dataset.del); toast(t('deleted')); renderBank(view); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });
  $('#of').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await db.saveSettings({ bank_opening: { day: f.get('day'), amount: parseAmount(f.get('amount')) } });
      toast(t('saved')); renderBank(view);
    } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };

  live(tb => {
    if (view.isConnected && !guard.dirty && !document.activeElement?.matches('input')) renderBank(view);
  });
}
