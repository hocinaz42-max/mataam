import { t, fmtMoney, fmtPct, fmtDays, fmtDayLong, fmtDayShort, fmtDateTime } from '../i18n.js';
import { db, METHODS, computeSale, parseAmount, isoDay, addDays, compressImage } from '../db.js';
import { $, esc, toast, guard, go, live } from '../ui.js';

const META = {
  cb:                { icon: '💳', color: 'm-cb',   code: 'CB' },
  esp:               { icon: '💶', color: 'm-esp',  code: 'ESP' },
  uber_eats:         { icon: '🛵', color: 'm-uber', code: 'UBER' },
  livraison:         { icon: '📦', color: 'm-liv',  code: 'LIVR.' },
  ticket_restaurant: { icon: '🎟️', color: 'm-tr',   code: 'TR' },
};

const amountStr = n => { n = Number(n); return n ? (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')) : ''; };

export async function renderSales(view, dayArg) {
  const today = isoDay();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dayArg || '') ? dayArg : today;
  const [settings, existing] = await Promise.all([db.getSettings(), db.getSale(day)]);

  // النِّسب: من الورقة المحفوظة، أو من الإعدادات الحالية لورقة جديدة
  const state = {
    day,
    cb: 0, esp: 0, uber_eats: 0, livraison: 0, ticket_restaurant: 0,
    closed: false, note: '', photo_path: null,
    tva_rate: settings.tva_rate, uber_rate: settings.uber_rate, cb_rate: settings.cb_rate,
    ...(existing || {}),
  };
  let pendingPhoto = null;   // Blob ينتظر الرفع
  let removePhoto = false;

  view.innerHTML = `
    <div id="missing"></div>

    <header class="day-nav">
      <button class="round" id="prev" aria-label="prev">${document.dir === 'rtl' ? '→' : '←'}</button>
      <label class="day-title">
        <span id="dlabel">${esc(fmtDayLong(day))}</span>
        <input type="date" id="dpick" value="${day}" max="${today}">
      </label>
      <button class="round" id="next" aria-label="next" ${day >= today ? 'disabled' : ''}>${document.dir === 'rtl' ? '←' : '→'}</button>
    </header>
    ${day !== today ? `<div class="center"><button class="chip" id="gotoday">${t('today')}</button></div>` : ''}

    <div class="status ${existing ? 'done' : 'todo'}">
      ${existing
        ? `✅ ${esc(t('recordedBy', { name: db.nameOf(existing.created_by), time: fmtDateTime(existing.created_at) }))}
           ${existing.updated_at && existing.updated_at !== existing.created_at
              ? `<br><small>✏️ ${esc(t('editedBy', { name: db.nameOf(existing.updated_by), time: fmtDateTime(existing.updated_at) }))}</small>` : ''}`
        : `⏳ ${t('notRecorded')}`}
    </div>

    <label class="toggle card">
      <input type="checkbox" id="closed" ${state.closed ? 'checked' : ''}>
      <span class="sw"></span>
      <span>🔒 ${t('closedDay')}</span>
    </label>

    <section id="amounts" class="amounts" ${state.closed ? 'hidden' : ''}>
      ${METHODS.map(k => `
        <label class="amount ${META[k].color}">
          <span class="ic">${META[k].icon}</span>
          <span class="lbl"><b>${t(k)}</b>${t(k) !== META[k].code ? `<small>${META[k].code}</small>` : ''}</span>
          <span class="inp"><input inputmode="decimal" enterkeyhint="next" data-k="${k}" value="${amountStr(state[k])}" placeholder="0" dir="ltr"><i>€</i></span>
        </label>`).join('')}
    </section>

    <section class="card totals" id="totals"></section>

    <section class="card">
      <h3>📷 ${t('photo')}</h3>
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
      <textarea id="note" rows="2" maxlength="500">${esc(state.note || '')}</textarea>
    </section>

    <div class="save-bar">
      <span id="dirty" class="dirty" hidden>${t('unsaved')}</span>
      <button class="btn big primary" id="save">💾 ${t('save')}</button>
    </div>
  `;

  // ---------- المجموع ----------
  function drawTotals() {
    const c = computeSale(state);
    $('#totals').innerHTML = state.closed
      ? `<div class="big-total muted">🔒 ${t('closedLabel')}</div>`
      : `
      <div class="big-total"><span>${t('total')}</span><b>${fmtMoney(c.total)}</b></div>
      <div class="line"><span>${t('ht')}</span><span>${fmtMoney(c.ht)}</span></div>
      <div class="line"><span>${t('tva', { rate: fmtPct(state.tva_rate) })}</span><span>${fmtMoney(c.tva)}</span></div>
      ${c.commUber ? `<div class="line neg"><span>${t('commUber', { rate: fmtPct(state.uber_rate) })}</span><span>${fmtMoney(-c.commUber)}</span></div>` : ''}
      ${c.commCb ? `<div class="line neg"><span>${t('commCb', { rate: fmtPct(state.cb_rate) })}</span><span>${fmtMoney(-c.commCb)}</span></div>` : ''}
      <div class="line net"><span>${t('net')}</span><b>${fmtMoney(c.net)}</b></div>`;
  }

  function setDirty(v = true) {
    guard.dirty = v;
    $('#dirty').hidden = !v;
  }

  // ---------- الصورة ----------
  async function drawPhoto() {
    const box = $('#photoBox');
    let url = null;
    if (pendingPhoto) url = URL.createObjectURL(pendingPhoto);
    else if (state.photo_path && !removePhoto) url = await db.photoUrl(state.photo_path);
    box.innerHTML = url ? `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt=""></a>` : '';
    $('#photoBtn').textContent = url ? `🔄 ${t('changePhoto')}` : `📷 ${t('addPhoto')}`;
    $('#photoDel').hidden = !url;
  }

  // ---------- الأحداث ----------
  view.querySelectorAll('[data-k]').forEach(inp => {
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/[^\d.,]/g, '');
      state[inp.dataset.k] = parseAmount(inp.value);
      drawTotals(); setDirty();
    });
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const all = [...view.querySelectorAll('[data-k]')];
        const nx = all[all.indexOf(inp) + 1];
        nx ? nx.focus() : inp.blur();
      }
    });
  });
  $('#closed').onchange = e => {
    state.closed = e.target.checked;
    $('#amounts').hidden = state.closed;
    drawTotals(); setDirty();
  };
  $('#note').oninput = e => { state.note = e.target.value; setDirty(); };
  $('#photoBtn').onclick = () => $('#photoIn').click();
  $('#galBtn').onclick = () => $('#photoGal').click();
  $('#photoIn').onchange = $('#photoGal').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    pendingPhoto = await compressImage(f);
    removePhoto = false;
    e.target.value = '';
    drawPhoto(); setDirty();
  };
  $('#photoDel').onclick = () => { pendingPhoto = null; removePhoto = true; drawPhoto(); setDirty(); };

  $('#prev').onclick = () => go(`#/sales/${addDays(day, -1)}`);
  $('#next').onclick = () => go(`#/sales/${addDays(day, 1)}`);
  $('#dpick').onchange = e => { if (e.target.value) go(`#/sales/${e.target.value}`); };
  const gt = $('#gotoday'); if (gt) gt.onclick = () => go('#/sales');

  $('#save').onclick = async () => {
    const btn = $('#save');
    btn.disabled = true; btn.textContent = t('saving');
    try {
      let photo_path = removePhoto ? null : state.photo_path;
      if (pendingPhoto) photo_path = await db.uploadPhoto(`sales/${day}`, pendingPhoto);
      const row = {
        day,
        ...Object.fromEntries(METHODS.map(k => [k, state.closed ? 0 : state[k]])),
        closed: state.closed,
        note: state.note?.trim() || null,
        photo_path,
        tva_rate: state.tva_rate, uber_rate: state.uber_rate, cb_rate: state.cb_rate,
      };
      await db.saveSale(row);
      setDirty(false);
      toast(t('saved'));
      renderSales(view, day);   // إعادة الرسم لإظهار "سجّلها فلان"
    } catch (e) {
      console.error(e);
      toast(t('saveError'), 'err');
      btn.disabled = false; btn.textContent = `💾 ${t('save')}`;
    }
  };

  drawTotals();
  drawPhoto();
  drawMissing(settings, day);

  // تحديث مباشر: إذا سجّل الشريك من هاتفه
  live(table => {
    if (table === 'daily_sales' && !guard.dirty && view.isConnected) renderSales(view, day);
  });
  return () => { guard.dirty = false; };
}

// ---------- تنبيه الأيام الناقصة ----------
async function drawMissing(settings, currentDay) {
  const box = $('#missing');
  if (!box) return;
  const yesterday = addDays(isoDay(), -1);
  let from = settings.start_date || await db.firstSaleDay();
  if (!from) return;
  const limit = addDays(yesterday, -89);          // آخر 90 يوماً كحد أقصى
  if (from < limit) from = limit;
  if (from > yesterday) return;
  const have = new Set(await db.listSaleDays(from, yesterday));
  const missing = [];
  for (let d = from; d <= yesterday; d = addDays(d, 1)) if (!have.has(d)) missing.push(d);
  if (!missing.length || !box.isConnected) return;
  missing.reverse();
  box.innerHTML = `
    <div class="card alert">
      <b>⚠️ ${t('missingTitle', { n: fmtDays(missing.length) })}</b>
      <small>${t('missingHint')}</small>
      <div class="chips">
        ${missing.slice(0, 14).map(d => `<a class="chip ${d === currentDay ? 'on' : ''}" href="#/sales/${d}">${esc(fmtDayShort(d))}</a>`).join('')}
        ${missing.length > 14 ? `<span class="chip">+${missing.length - 14}</span>` : ''}
      </div>
    </div>`;
}
