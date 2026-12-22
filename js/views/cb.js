import { t, fmtMoney, fmtPct, fmtDayShort, fmtDays, fmtMonth } from '../i18n.js';
import { db, computeSale, compressImage, parseAmount, isoDay } from '../db.js';
import { $, esc, toast, guard, live } from '../ui.js';
import { readBank } from '../ocr.js';
import { BANK_KINDS as KINDS, BANK_IN as IN, bankOpId, uniqueOps } from '../bankops.js';

// صفحة البطاقة CB: لكل شهر خانة فيها مبيعات البطاقة (من ورقة اليوم) وعمليات البنك (من صور Qonto).
// عمليات كل شهر محفوظة في الإعدادات (bank_ops_2026-12) ويراها الشريكان فقط.
// هذه العمليات للمتابعة ولا تدخل في الربح ولا في رصيد البنك، حتى لا يُحسب المبلغ مرتين.
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const sum = a => r2(a.reduce((x, y) => x + Number(y), 0));
const KEY = ym => 'bank_ops_' + ym;
const ICON = { cb_in: '💳', uber_in: '🛵', other_in: '➕', card: '🛒', debit: '📄', fee: '🏦' };
const openMonths = new Set();
let pending = [], shotDay = null;   // عمليات مقروءة تنتظر المراجعة

const line = (label, val, cls = '') => `<div class="kv ${cls}"><span>${label}</span><b>${val}</b></div>`;

function monthCard(ym, sales, ops) {
  const cb = sales.filter(s => Number(s.cb) > 0).map(s => ({ day: s.day, v: Number(s.cb), rate: Number(s.tva_rate) || 0 }));
  const total = sum(cb.map(x => x.v)), all = sum(sales.map(s => computeSale(s).total));
  const comm = sum(sales.map(s => computeSale(s).commCb));
  const ht = sum(cb.map(x => x.v / (1 + x.rate / 100)));
  const best = cb.reduce((a, x) => (x.v > (a?.v || 0) ? x : a), null);
  const of = k => sum(ops.filter(o => o.kind === k).map(o => o.amount));
  const days = ops.map(o => o.day).sort(), first = days[0], last = days.at(-1);
  const inBank = of('cb_in');
  const sheet = first ? sum(cb.filter(x => x.day >= first && x.day <= last).map(x => x.v)) : 0;
  const shops = {};
  for (const o of ops) if (o.kind === 'card' || o.kind === 'debit') shops[o.name || '—'] = r2((shops[o.name || '—'] || 0) - o.amount);
  const shopList = Object.entries(shops).sort((a, b) => b[1] - a[1]), topShop = Math.max(1, ...shopList.map(s => s[1]));
  const totIn = sum(ops.filter(o => o.amount > 0).map(o => o.amount)), totOut = sum(ops.filter(o => o.amount < 0).map(o => o.amount));

  return `<details class="card" data-ym="${ym}" ${openMonths.has(ym) ? 'open' : ''}>
    <summary><span class="cb-sum"><span>📅 ${esc(fmtMonth(ym))}</span><b>${fmtMoney(total)}</b></span></summary>
    <h3 class="mt">🧾 ${t('cbSales')}</h3>
    ${cb.length ? `
      ${line(t('cbTotal'), fmtMoney(total))}
      ${line(t('cbShare'), fmtPct(all ? Math.round(total / all * 1000) / 10 : 0))}
      ${line(t('cbDays'), fmtDays(cb.length))}
      ${line(t('cbAvg'), fmtMoney(total / cb.length))}
      ${line(t('cbBest', { d: esc(fmtDayShort(best.day)) }), fmtMoney(best.v))}
      ${line(t('cbHt'), fmtMoney(ht))}
      ${line(t('cbTva'), fmtMoney(total - ht))}
      ${line(t('cbComm'), fmtMoney(-comm))}
      ${line(t('cbNet'), fmtMoney(total - comm))}
      <details class="cb-in"><summary>${t('cbDaily')}</summary>
        ${cb.map(x => `<a class="bar-row" href="#/sales/${x.day}"><span>${esc(fmtDayShort(x.day))}</span><span class="bar"><i class="m-cb" style="width:${Math.max(2, x.v / best.v * 100)}%"></i></span><span class="bv">${fmtMoney(x.v)}</span></a>`).join('')}
      </details>` : `<p class="muted">${t('cbNoSales')}</p>`}

    <h3 class="mt">🏦 ${t('cbBank')}</h3>
    ${ops.length ? `
      <p class="muted small">${t('cbRange', { a: esc(fmtDayShort(first)), b: esc(fmtDayShort(last)), n: ops.length })}</p>
      ${KINDS.filter(k => of(k)).map(k => line(`${ICON[k]} ${t('bk_' + k)}`, `<span class="${of(k) < 0 ? 'neg-txt' : 'pos-txt'}">${fmtMoney(of(k))}</span>`)).join('')}
      ${line(t('cbIn'), fmtMoney(totIn))}${line(t('cbOut'), fmtMoney(totOut))}
      ${line(t('cbDiff'), fmtMoney(totIn + totOut))}
      ${sheet && inBank ? `<div class="status todo">${t('cbCompare', { a: fmtMoney(sheet), b: fmtMoney(inBank), d: fmtMoney(inBank - sheet) })}</div><p class="muted small">${t('cbCompareHint')}</p>` : ''}
      ${shopList.length ? `<details class="cb-in"><summary>${t('cbShops')}</summary>
        ${shopList.map(([n, v]) => `<div class="bar-row"><span dir="auto">${esc(n)}</span><span class="bar"><i class="orange" style="width:${Math.max(2, v / topShop * 100)}%"></i></span><span class="bv">${fmtMoney(v)}</span></div>`).join('')}</details>` : ''}
      <details class="cb-in"><summary>${t('cbOps', { n: ops.length })}</summary><div class="pay-list">
        ${[...ops].sort((a, b) => (b.day + b.time).localeCompare(a.day + a.time)).map(o => `<div class="pay-row"><span class="ic">${ICON[o.kind]}</span>
          <span class="mid"><b dir="auto">${esc(o.name)}</b><small>${esc(fmtDayShort(o.day))} · ${esc(o.time)}</small></span>
          <b class="${o.amount < 0 ? 'neg-txt' : 'pos-txt'}">${fmtMoney(o.amount)}</b>
          <button class="chip danger" data-del="${esc(o.id)}" aria-label="${t('cbDelConfirm')}">🗑️</button></div>`).join('')}
      </div></details>` : `<p class="muted">${t('cbNoOps')}</p>`}
  </details>`;
}

function reviewCard(have) {
  if (!pending.length) return '';
  return `<section class="card" id="rev"><h3>👀 ${t('cbReview', { n: pending.length })}</h3><p class="muted small">${t('cbReviewHint')}</p>
    ${pending.map((o, i) => `<div class="cb-rev" data-i="${i}">
      <label class="chk-line"><input type="checkbox" data-f="on" ${o.on ? 'checked' : ''}><span dir="auto">${esc(o.name)}</span>${have.has(o.id) ? `<small class="muted">${t('cbDup')}</small>` : ''}</label>
      <div class="cb-f"><input type="date" data-f="day" value="${esc(o.day)}" max="${isoDay()}" aria-label="${t('payDate')}">
        <input inputmode="decimal" dir="ltr" data-f="amount" value="${String(Math.abs(o.amount)).replace('.', ',')}" aria-label="€">
        <select data-f="kind" aria-label="${t('cbKind')}">${KINDS.map(k => `<option value="${k}" ${k === o.kind ? 'selected' : ''}>${ICON[k]} ${t('bk_' + k)}</option>`).join('')}</select></div></div>`).join('')}
    <button class="btn big primary mt" id="revSave">💾 ${t('save')}</button>
    <button class="btn wide mt" id="revNo">${t('cancel')}</button></section>`;
}

export async function renderCb(view) {
  const today = isoDay(), s = await db.getSettings();
  shotDay ||= today;
  const sales = (await db.listSales('2000-01-01', today)).filter(x => !x.closed);
  const opsOf = {};
  for (const [k, v] of Object.entries(s)) if (k.startsWith('bank_ops_') && Array.isArray(v) && v.length) opsOf[k.slice(9)] = v;
  const have = new Set(Object.values(opsOf).flat().map(o => o.id));
  const months = [...new Set([today.slice(0, 7), ...sales.filter(x => Number(x.cb)).map(x => x.day.slice(0, 7)), ...Object.keys(opsOf)])].sort().reverse();
  if (!openMonths.size) openMonths.add(months[0]);
  const year = today.slice(0, 4), inYear = sales.filter(x => x.day.startsWith(year));

  view.innerHTML = `
    <h2 class="page-title">💳 ${t('cbTile')}</h2>
    <section class="card totals"><div class="big-total"><span>${t('cbYear', { y: year })}</span><b>${fmtMoney(sum(inYear.map(x => x.cb)))}</b></div></section>
    <section class="card form"><h3>📷 ${t('cbUpload')}</h3><p class="muted small">${t('cbUploadHint')}</p>
      <label>📅 ${t('cbShotDay')}<input type="date" id="shotDay" value="${shotDay}" max="${today}"></label>
      <input type="file" id="shots" accept="image/*" multiple hidden>
      <button class="btn big ocr" id="pick" type="button">🖼️ ${t('cbPick')}</button>
      <p id="upMsg" role="status"></p></section>
    ${reviewCard(have)}
    ${months.map(ym => monthCard(ym, sales.filter(x => x.day.startsWith(ym)), opsOf[ym] || [])).join('')}
    <p class="muted small">${t('cbNote')}</p>`;

  view.querySelectorAll('details[data-ym]').forEach(d => d.addEventListener('toggle', () => openMonths[d.open ? 'add' : 'delete'](d.dataset.ym)));
  $('#shotDay').onchange = e => { shotDay = e.target.value || today; };
  $('#pick').onclick = () => {
    if (!s.gemini_key) { toast(t('cbNeedKey'), 'err'); location.hash = '#/settings'; return; }
    $('#shots').click();
  };
  $('#shots').onchange = async e => {
    const files = [...e.target.files], msg = $('#upMsg');
    if (!files.length) return;
    $('#pick').disabled = true; guard.dirty = true;
    const got = []; let bad = 0, why = '';
    for (const [i, f] of files.entries()) {
      msg.textContent = t('cbReading', { i: i + 1, n: files.length });
      try { got.push(...await readBank(await compressImage(f, 2400, 0.9), s.gemini_key, shotDay)); }
      catch (err) { console.error(err); bad++; why = err.code; if (['badkey', 'network'].includes(err.code)) { bad += files.length - i - 1; break; } }
    }
    pending = uniqueOps([...pending, ...got]).map(o => ({ on: !have.has(o.id), ...o }))
      .sort((a, b) => (b.day + b.time).localeCompare(a.day + a.time));
    guard.dirty = pending.length > 0;
    if (!view.isConnected || !$('#upMsg')) return;
    await renderCb(view);
    $('#upMsg').textContent = bad ? t(why === 'badkey' ? 'cbBadKey' : 'cbFailed', { n: bad }) : got.length ? '' : t('cbNothing');
    $('#rev')?.scrollIntoView({ behavior: 'smooth' });
  };

  view.querySelectorAll('.cb-rev').forEach(row => row.querySelectorAll('[data-f]').forEach(el => el.onchange = () => {
    const o = pending[row.dataset.i], f = el.dataset.f;
    if (f === 'on') o.on = el.checked;
    else if (f === 'amount') o.amount = parseAmount(el.value);
    else if (el.value) o[f] = el.value;
    o.amount = Math.abs(o.amount) * (IN.includes(o.kind) ? 1 : -1);
  }));
  if ($('#rev')) {
    $('#revNo').onclick = () => { pending = []; guard.dirty = false; renderCb(view); };
    $('#revSave').onclick = async () => {
      const add = pending.filter(o => o.on && o.amount);
      if (!add.length) { toast(t('cbNoneSel'), 'err'); return; }
      $('#revSave').disabled = true;
      try {
        const fresh = await db.getSettings(), out = {};
        for (const { on, id, ...o } of add) {
          const k = KEY(o.day.slice(0, 7)), list = out[k] ||= [...(fresh[k] || [])];
          const nid = bankOpId(o, id.split('#')[1]);
          if (!list.some(x => x.id === nid)) list.push({ id: nid, ...o });
          openMonths.add(o.day.slice(0, 7));
        }
        await db.saveSettings(out);
        pending = []; guard.dirty = false; toast(t('saved')); renderCb(view);
      } catch (err) { console.error(err); toast(t('saveError'), 'err'); $('#revSave').disabled = false; }
    };
  }
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(t('cbDelConfirm'))) return;
    const k = KEY(b.closest('[data-ym]').dataset.ym);
    try {
      const fresh = await db.getSettings();
      await db.saveSettings({ [k]: (fresh[k] || []).filter(o => o.id !== b.dataset.del) });
      toast(t('deleted')); renderCb(view);
    } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  });
  live(tb => { if (['settings', 'daily_sales'].includes(tb) && view.isConnected && !guard.dirty && !document.activeElement?.matches('input,select')) renderCb(view); });
}
