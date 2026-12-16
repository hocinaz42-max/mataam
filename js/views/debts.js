import { t, fmtMoney, fmtDayShort } from '../i18n.js';
import { db, parseAmount, isoDay, addMonths } from '../db.js';
import { $, esc, toast, go } from '../ui.js';

const r2 = n => Math.round(n * 100) / 100;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// الديون مشتركة: تُحفظ في الإعدادات (يراها الشريكان)
const KEY = 'mataam_private_debts';   // قديماً كانت خاصة بالهاتف: ننقلها مرة واحدة
async function load() {
  let list = (await db.getSettings()).debts || [];
  try {
    const old = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (old.length) {
      const have = new Set(list.map(d => d.id));
      list = [...list, ...old.filter(d => !have.has(d.id))];
      await db.saveSettings({ debts: list });
      localStorage.removeItem(KEY);
    }
  } catch (e) { console.error(e); }
  return list;
}
const save = debts => db.saveSettings({ debts });

// عدد الأشهر المنقضية من بداية الخطة (للمقارنة بين المفروض والمدفوع)
function monthsElapsed(start, today) {
  const a = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7));
  const b = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7));
  return Math.max(0, b - a + (today.slice(8) >= start.slice(8) ? 1 : 0));
}

export async function renderDebts(view) {
  const debts = await load();
  const today = isoDay();

  view.innerHTML = `
    <h2 class="page-title">📒 ${t('debtsTile')}</h2>
    ${debts.map(d => {
      const paid = r2((d.payments || []).reduce((a, p) => a + Number(p.amount), 0));
      const left = r2(Math.max(0, d.total - paid));
      const pct = d.total ? Math.min(100, Math.round(paid / d.total * 100)) : 0;
      const monthly = r2(d.total / d.months);
      const should = Math.min(d.months, monthsElapsed(d.start, today));
      const due = r2(monthly * should);
      const diff = r2(paid - due);
      const endMonth = addMonths(d.start.slice(0, 7), d.months - 1);
      return `<section class="card" data-debt="${esc(d.id)}">
        <h3>${esc(d.name)}</h3>
        <div class="big-total"><span>${t('debtLeft')}</span><b>${fmtMoney(left)}</b></div>
        <div class="bar-row"><span class="bl">${pct}%</span><span class="bar"><i class="green" style="width:${pct}%"></i></span><span class="bv">${fmtMoney(paid)} / ${fmtMoney(d.total)}</span></div>
        <div class="line"><span>${t('debtMonthly')}</span><b>${fmtMoney(monthly)}</b></div>
        <div class="line"><span>${t('debtEnds')}</span><b>${esc(endMonth)}</b></div>
        ${should ? `<div class="status ${diff >= 0 ? 'done' : 'todo'}">${diff >= 0 ? '✅ ' + t('debtAhead', { n: fmtMoney(diff) }) : '⚠️ ' + t('debtBehind', { n: fmtMoney(-diff) })}</div>` : ''}

        <h3 class="mt">➕ ${t('debtAddPay')}</h3>
        <div class="two form">
          <label>💶<input class="pamt" inputmode="decimal" placeholder="${monthly}" dir="ltr"></label>
          <label>📅<input class="pday" type="date" value="${today}" max="${today}"></label>
        </div>
        <div class="seg mt pway">
          <button type="button" data-v="cash" class="on">💶 ${t('payCash')}</button>
          <button type="button" data-v="bank">🏦 ${t('payBank')}</button>
        </div>
        <button class="btn big primary mt padd">💾 ${t('save')}</button>

        ${(d.payments || []).length ? `<div class="pay-list mt">${[...d.payments].sort((a, b) => b.day.localeCompare(a.day)).map(p => `
          <div class="pay-row"><span class="ic">${p.way === 'bank' ? '🏦' : '💶'}</span>
            <span class="mid"><b>${fmtMoney(p.amount)}</b><small>${esc(fmtDayShort(p.day))}</small></span>
            <button class="chip danger" data-delp="${esc(p.id)}">🗑️</button></div>`).join('')}</div>` : ''}
        <button class="btn danger wide mt" data-deld="${esc(d.id)}">🗑️ ${t('debtDelete')}</button>
      </section>`;
    }).join('')}

    <section class="card">
      <h3>➕ ${t('debtNew')}</h3>
      <form class="form" id="nd">
        <label>📝 ${t('debtName')}<input name="name" maxlength="80" placeholder="${t('debtNamePh')}" required></label>
        <div class="two">
          <label>💶 ${t('debtTotal')}<input name="total" inputmode="decimal" dir="ltr" required></label>
          <label>🗓️ ${t('debtMonths')}<input name="months" inputmode="numeric" dir="ltr" value="12" required></label>
        </div>
        <label>📅 ${t('debtStart')}<input type="date" name="start" value="${today.slice(0, 8)}01" required></label>
        <button class="btn big primary" type="submit">💾 ${t('save')}</button>
      </form>
      <p class="muted small">${t('debtHint')}</p>
    </section>`;

  const persist = async (fn, msg) => {
    try { const list = await load(); await save(fn(list)); toast(msg || t('saved')); renderDebts(view); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  };
  $('#nd').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const total = parseAmount(f.get('total')), months = Math.max(1, parseInt(f.get('months'), 10) || 12);
    if (!total) { toast(t('needAmount'), 'err'); return; }
    persist(l => [...l, { id: uid(), name: f.get('name').trim(), total, months, start: f.get('start'), payments: [] }]);
  };
  view.querySelectorAll('[data-debt]').forEach(card => {
    const id = card.dataset.debt;
    let way = 'cash';
    card.querySelectorAll('.pway button').forEach(b => b.onclick = () => {
      way = b.dataset.v; card.querySelectorAll('.pway button').forEach(o => o.classList.toggle('on', o === b));
    });
    card.querySelector('.padd').onclick = () => {
      const amount = parseAmount(card.querySelector('.pamt').value);
      if (!amount) { toast(t('needAmount'), 'err'); return; }
      const day = card.querySelector('.pday').value || today;
      persist(l => l.map(d => d.id === id ? { ...d, payments: [...(d.payments || []), { id: uid(), day, amount, way }] } : d));
    };
    card.querySelectorAll('[data-delp]').forEach(b => b.onclick = () => {
      if (!confirm(t('deletePaymentConfirm'))) return;
      persist(l => l.map(d => d.id === id ? { ...d, payments: d.payments.filter(p => p.id !== b.dataset.delp) } : d), t('deleted'));
    });
    card.querySelector('[data-deld]').onclick = () => {
      if (!confirm(t('debtDeleteConfirm'))) return;
      persist(l => l.filter(d => d.id !== id), t('deleted'));
    };
  });
}
