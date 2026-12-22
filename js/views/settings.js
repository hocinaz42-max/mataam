import { t, getLang, setLang, catName, fmtPct } from '../i18n.js';
import { db, mode, parseAmount } from '../db.js';
import { $, esc, toast } from '../ui.js';

export async function renderSettings(view) {
  const s = await db.getSettings();
  const me = db.me();
  const num = v => String(v ?? '').replace('.', ',');

  view.innerHTML = `
    <h2 class="page-title">⚙️ ${t('settingsTitle')}</h2>

    <form class="card form" id="sf">
      <label>🍔 ${t('restaurantName')}
        <input name="restaurant_name" value="${esc(s.restaurant_name || '')}" maxlength="60" placeholder="${t('restaurantNamePh')}">
      </label>
      <label>🧾 ${t('tvaRate')}
        <select name="tva_rate">
          ${[10, 5.5, 20, 0].map(v => `<option value="${v}" ${Number(s.tva_rate) === v ? 'selected' : ''}>${num(v)} %</option>`).join('')}
        </select>
      </label>
      <label>🛵 ${t('uberRate')}
        <input name="uber_rate" inputmode="decimal" value="${num(s.uber_rate)}" dir="ltr">
      </label>
      <label>💳 ${t('cbRate')}
        <input name="cb_rate" inputmode="decimal" value="${num(s.cb_rate)}" dir="ltr">
      </label>
      <p class="muted small">ℹ️ ${t('ratesHint')}</p>
      <label>📅 ${t('startDate')}
        <input type="date" name="start_date" value="${s.start_date || ''}">
      </label>
      <p class="muted small">${t('startDateHint')}</p>
      <button class="btn big primary" type="submit">💾 ${t('save')}</button>
    </form>

    <form class="card form" id="gf">
      <h3>🤖 ${t('geminiTitle')} ${s.gemini_key ? `<small>${t('geminiOn')}</small>` : ''}</h3>
      <label>🔑 ${t('geminiKey')}
        <input name="gemini_key" type="password" autocomplete="off" dir="ltr" value="${esc(s.gemini_key || '')}" placeholder="AIza...">
      </label>
      <p class="muted small">${t('geminiHint')}</p>
      <button class="btn" type="submit">💾 ${t('save')}</button>
    </form>

    <section class="card" id="cats"></section>

    <section class="card">
      <h3>🌐 ${t('language')}</h3>
      <div class="row">
        <button class="btn ${getLang() === 'ar' ? 'primary' : ''}" data-lang="ar">العربية</button>
        <button class="btn ${getLang() === 'fr' ? 'primary' : ''}" data-lang="fr">Français</button>
      </div>
    </section>

    <section class="card">
      <h3>👤 ${t('account')}</h3>
      <p>${esc(t('loggedAs', { name: me?.name }))}</p>
      <button class="btn danger" id="logout">🚪 ${t('logout')}</button>
    </section>

    <p class="muted small center">v50 · ${mode === 'demo' ? 'demo' : 'online'}</p>
  `;

  $('#sf').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const pct = v => Math.min(100, parseAmount(v));
    try {
      await db.saveSettings({
        tva_rate: Number(f.get('tva_rate')),
        uber_rate: pct(f.get('uber_rate')),
        cb_rate: pct(f.get('cb_rate')),
        start_date: f.get('start_date') || null,
        restaurant_name: f.get('restaurant_name').trim() || null,
      });
      toast(t('settingsSaved'));
    } catch (err) {
      console.error(err);
      toast(t('saveError'), 'err');
    }
  };
  $('#gf').onsubmit = async e => {
    e.preventDefault();
    const k = new FormData(e.target).get('gemini_key').trim();
    try { await db.saveSettings({ gemini_key: k || null }); toast(t('geminiSaved')); }
    catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };
  await drawCategories();
  view.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { setLang(b.dataset.lang); location.reload(); });
  $('#logout').onclick = async () => { await db.signOut(); location.hash = ''; location.reload(); };
}

const ICONS = ['🥩', '🥖', '🍟', '🧀', '🥤', '☕', '🧴', '🥡', '🧾', '🚚', '⛽', '🚗', '📱', '🌐', '🧯', '👕', '🎓', '⚖️', '🪑', '🔥', '📌'];

async function drawCategories() {
  const box = $('#cats');
  if (!box) return;
  const cats = await db.listCategories();
  box.innerHTML = `
    <h3>🗂️ ${t('categories')}</h3>
    <div class="cat-list">
      ${cats.map(c => `<div class="cat-item ${c.archived ? 'off' : ''}">
        <span class="ic">${c.icon}</span>
        <span class="nm">${esc(catName(c))}<small>TVA ${fmtPct(c.default_tva)}${c.archived ? ' · ' + t('hidden') : ''}</small></span>
        <button class="chip" data-rename="${esc(c.key)}" aria-label="${t('renameCat')}">✏️</button>
        <button class="chip" data-toggle="${esc(c.key)}">${c.archived ? t('show') : t('hide')}</button>
      </div>`).join('')}
    </div>
    <details class="add-cat">
      <summary class="btn">➕ ${t('addCategory')}</summary>
      <form id="cf" class="form">
        <label>${t('catIcon')}</label>
        <div class="icon-pick">${ICONS.map((i, n) => `<label><input type="radio" name="icon" value="${i}" ${n === 0 ? 'checked' : ''}><span>${i}</span></label>`).join('')}</div>
        <label>${t('catNameAr')}<input name="name_ar" maxlength="40" required></label>
        <label>${t('catNameFr')}<input name="name_fr" maxlength="40" dir="ltr"></label>
        <label>${t('catDefaultTva')}
          <select name="default_tva">${[20, 10, 5.5, 0].map(v => `<option value="${v}">${String(v).replace('.', ',')} %</option>`).join('')}</select>
        </label>
        <button class="btn big primary" type="submit">${t('add')}</button>
      </form>
    </details>`;
  box.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    const c = cats.find(x => x.key === b.dataset.toggle);
    try { await db.saveCategory({ ...c, archived: !c.archived }); drawCategories(); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });
  box.querySelectorAll('[data-rename]').forEach(b => b.onclick = async () => {
    const c = cats.find(x => x.key === b.dataset.rename);
    const ar = prompt(t('catNameAr'), c.name_ar || '');
    if (ar === null || !ar.trim()) return;
    const fr = prompt(t('catNameFr'), c.name_fr || '');
    try { await db.saveCategory({ ...c, name_ar: ar.trim(), name_fr: (fr || '').trim() || c.name_fr || null }); toast(t('saved')); drawCategories(); }
    catch (e) { console.error(e); toast(t('saveError'), 'err'); }
  });
  $('#cf').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const row = {
      key: 'c_' + Date.now().toString(36),
      name_ar: f.get('name_ar').trim(),
      name_fr: f.get('name_fr').trim() || null,
      icon: f.get('icon') || '📌',
      default_tva: Number(f.get('default_tva')),
      sort: 500,
      archived: false,
    };
    try { await db.saveCategory(row); toast(t('saved')); drawCategories(); }
    catch (err) { console.error(err); toast(t('saveError'), 'err'); }
  };
}
