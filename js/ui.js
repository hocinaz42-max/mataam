export const $ = (sel, root = document) => root.querySelector(sel);
export function h(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- رسائل قصيرة أسفل الشاشة ----------
let toastTimer;
export function toast(msg, kind = 'ok') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast show is-${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
}

// ---------- منع ترك صفحة فيها تغييرات غير محفوظة ----------
export const guard = { dirty: false };
window.addEventListener('beforeunload', e => { if (guard.dirty) { e.preventDefault(); e.returnValue = ''; } });

export function go(hash) { location.hash = hash; }


// ---------- التحديث المباشر: شاشة واحدة فقط تستمع في كل وقت ----------
let liveCb = null;
export function live(cb) { liveCb = cb; }          // الشاشة الحالية تسجّل نفسها (وتستبدل القديمة)
export function liveDispatch(table) { if (liveCb) liveCb(table); }
export function clearLive() { liveCb = null; }
