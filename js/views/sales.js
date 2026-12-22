import { t, fmtMoney, fmtPct, fmtDays, fmtDayLong, fmtDayShort, fmtDateTime } from '../i18n.js';
import { db, METHODS, computeSale, parseAmount, isoDay, addDays, compressImage } from '../db.js';
import { $, esc, toast, guard, go, live } from '../ui.js';
import { readSheet } from '../ocr.js';

const META = {
  cb:                { icon: '💳', color: 'm-cb',   code: 'CB' },
  esp:               { icon: '💶', color: 'm-esp',  code: 'ESP' },
  uber_eats:         { icon: '🛵', color: 'm-uber', code: 'UBER' },
  livraison:         { icon: '📦', color: 'm-liv',  code: 'LIVR.' },
  ticket_restaurant: { icon: '🎟️', color: 'm-tr',   code: 'TR' },
};

const amountStr = n => { n = Number(n); return n ? (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')) : ''; };

// ملخص اليوم المحفوظ لإرساله إلى الشريك
function dayText(r) {
  const plain = n => fmtMoney(n).replace(/[\u2066\u2069]/g, '');
  const head = `*Manhattan — ${fmtDayLong(r.day)}*`;
  if (r.closed) return `${head}\n${t('closedDay')}`;
  const c = computeSale(r);
  return [head, `${t('total')}: *${plain(c.total)}*`, '',
    ...METHODS.filter(k => Number(r[k])).map(k => `• ${t(k)}: ${plain(r[k])}`), '',
    `${t('net')}: ${plain(c.net)}`, ...(r.note ? [`📝 ${r.note}`] : [])].join('\n');
}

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
  let ocrPhoto = null;       // نسخة أوضح وأكبر من الصورة للقراءة فقط (لا تُرفع)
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

    ${existing ? `<a class="btn big wa" id="wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(dayText(existing))}">📤 ${t('waDay')}</a>` : ''}

    <label class="toggle card">
      <input type="checkbox" id="closed" ${state.closed ? 'checked' : ''}>
      <span class="sw"></span>
      <span>🔒 ${t('closedDay')}</span>
    </label>

    <div id="ocrState" hidden></div>
    <section id="amounts" class="amounts" ${state.closed ? 'hidden' : ''}>
      ${METHODS.map(k => `
        <label class="amount ${META[k].color}">
          <span class="ic">${META[k].icon}</span>
          <span class="lbl"><b>${t(k)}</b>${t(k) !== META[k].code ? `<small>${META[k].code}</small>` : ''}</span>
          <span class="inp"><input inputmode="decimal" enterkeyhint="next" data-k="${k}" value="${amountStr(state[k])}" placeholder="0" dir="ltr"><i>€</i></span>
        </label>
        <div class="ocr-check" data-chk="${k}" hidden></div>`).join('')}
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
      <button class="btn big ocr" id="ocrBtn" type="button" hidden>🤖 ${t('ocrRead')}</button>
      <p class="ocr-warn" id="ocrWarn" hidden></p>
      <p class="muted small" id="ocrLines" dir="auto" hidden></p>
      <div id="keyBox" class="key-box" ${settings.gemini_key ? 'hidden' : ''}>
        <p>🔑 ${t('ocrPasteKey')}</p>
        <div class="row">
          <input id="keyIn" type="text" autocomplete="off" dir="ltr" placeholder="AIza...">
          <button class="btn primary" id="keySave" type="button">💾 ${t('save')}</button>
        </div>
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
    $('#ocrBtn').hidden = !url || state.closed;
  }

  // ---------- الأحداث ----------
  view.querySelectorAll('[data-k]').forEach(inp => {
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/[^\d.,]/g, '');
      state[inp.dataset.k] = parseAmount(inp.value);
      view.querySelector(`[data-chk="${inp.dataset.k}"]`).hidden = true;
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
    ocrPhoto = await compressImage(f, 2600, 0.92).catch(() => null);
    removePhoto = false;
    e.target.value = '';
    await drawPhoto(); setDirty();
    // قراءة تلقائية إذا كانت الخانات فارغة
    if (!state.closed && METHODS.every(k => !Number(state[k]))) runOcr(true);
  };

  // ---------- قراءة الأرقام من الصورة (Gemini) ----------
  let ocrBusy = false;
  // آخر ورقتين محفوظتين مع صورهما: يتعلّم منهما القارئ خط اليد
  async function ocrExamples(past) {
    const pick = past.filter(s => s.photo_path && !s.closed && METHODS.some(k => Number(s[k]))).slice(-2);
    const load = Promise.all(pick.map(async s => {
      try {
        const b = await (await fetch(await db.photoUrl(s.photo_path))).blob();
        return { blob: await compressImage(b, 1000, 0.8), amounts: Object.fromEntries(METHODS.filter(k => Number(s[k])).map(k => [k, Number(s[k])])) };
      } catch { return null; }
    }));
    const slow = new Promise(res => setTimeout(() => res([]), 8000));   // إنترنت ضعيف: نقرأ بدون أمثلة
    return (await Promise.race([load, slow])).filter(Boolean);
  }
  // مبلغ أكبر بكثير من كل ما سُجّل من قبل: غالباً فاصلة ضائعة
  function unusual(past, k, v) {
    const old = past.map(s => Number(s[k]) || 0).filter(Boolean);
    return old.length >= 5 && v > Math.max(...old) * 2.5;
  }
  function drawChecks(keys, options, odd) {
    view.querySelectorAll('[data-chk]').forEach(box => {
      const k = box.dataset.chk;
      box.hidden = !keys.includes(k);
      box.innerHTML = box.hidden ? '' : `<span>⚠️ ${t(odd.includes(k) ? 'ocrOdd' : 'ocrCheck')}</span>
        ${(options[k] || []).map(v => `<button type="button" class="chip" data-v="${v}">${fmtMoney(v)}</button>`).join('')}`;
      box.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {
        const inp = view.querySelector(`[data-k="${k}"]`);
        inp.value = amountStr(b.dataset.v); inp.dispatchEvent(new Event('input'));
      });
    });
  }
  async function runOcr(auto = false) {
    if (ocrBusy) return;
    if (!settings.gemini_key) {
      if (!auto) { toast(t('ocrNoKey'), 'err'); $('#keyIn').focus(); }
      return;
    }
    const btn = $('#ocrBtn');
    try {
      ocrBusy = true; btn.disabled = true;
      btn.textContent = `⏳ ${t('ocrReading')}`;
      let blob = ocrPhoto || pendingPhoto;
      if (!blob && state.photo_path) blob = await (await fetch(await db.photoUrl(state.photo_path))).blob();
      if (!blob) return;
      const past = await db.listSales(addDays(day, -60), addDays(day, -1)).catch(() => []);
      const { amounts, total, count, lines, check, options, status, date } = await readSheet(blob, settings.gemini_key, await ocrExamples(past));
      const seen = $('#ocrLines');
      seen.textContent = lines?.length ? `📄 ${t('ocrSeen')} ${lines.join(' · ')}` : '';
      seen.hidden = !lines?.length;
      if (!count) { toast(t('ocrNothing'), 'err'); return; }
      METHODS.forEach(k => {
        state[k] = amounts[k];
        const inp = view.querySelector(`[data-k="${k}"]`);
        inp.value = amountStr(amounts[k]);
        inp.classList.toggle('ocr-filled', amounts[k] > 0);
      });
      const odd = METHODS.filter(k => unusual(past, k, amounts[k]));
      drawChecks([...new Set([...check, ...odd])], options, odd);
      drawTotals(); setDirty();
      const sum = METHODS.reduce((a, k) => a + amounts[k], 0);
      const warn = $('#ocrWarn');
      if (total != null && Math.abs(total - sum) > 0.009) {
        warn.textContent = t(status === 'agree' ? 'ocrTotalWrong' : 'ocrTotalWarn', { w: fmtMoney(total), r: fmtMoney(sum) });
        warn.hidden = false;
      } else warn.hidden = true;
      const st = $('#ocrState');
      const wrongDay = date && (date.d !== Number(day.slice(8)) || date.m !== Number(day.slice(5, 7)));
      st.className = `status ${status === 'unsure' || wrongDay ? 'todo' : 'done'}`;
      st.innerHTML = [t({ total: 'ocrOkTotal', agree: 'ocrOkAgree', unsure: 'ocrUnsure' }[status]),
        wrongDay ? `📅 ${esc(t('ocrOtherDay', { a: `${date.d}/${date.m}`, b: fmtDayShort(day) }))}` : ''].filter(Boolean).join('<br>');
      st.hidden = false;
      toast(t('ocrDone'), 'ok');
      $('#ocrState').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      console.error(err);
      const map = { badkey: 'ocrBadKey', quota: 'ocrQuota', network: 'ocrNet', busy: 'ocrBusy' };
      toast(t(map[err.code] || 'ocrFail'), 'err');
      const warn = $('#ocrWarn');   // تفاصيل الخطأ (تساعد على الإصلاح)
      warn.textContent = `⚠️ ${t(map[err.code] || 'ocrFail')} · ${err.code || err.name || ''} ${String(err.message || '').slice(0, 160)}`;
      warn.hidden = false;
    } finally {
      ocrBusy = false; btn.disabled = false;
      btn.textContent = `🤖 ${t('ocrRead')}`;
    }
  }
  $('#ocrBtn').onclick = () => runOcr();
  $('#keySave').onclick = async () => {
    const k = $('#keyIn').value.trim();
    if (!/^AIza[\w-]{20,}$/.test(k)) { toast(t('ocrBadKey'), 'err'); return; }
    try {
      await db.saveSettings({ gemini_key: k });
      settings.gemini_key = k;
      $('#keyBox').hidden = true;
      toast(t('geminiSaved'));
      runOcr();
    } catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };
  $('#photoDel').onclick = () => { pendingPhoto = null; ocrPhoto = null; removePhoto = true; drawPhoto(); setDirty(); };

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
