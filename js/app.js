import { t, setLang, getLang } from './i18n.js';
import { db, mode } from './db.js';
import { renderSales } from './views/sales.js';
import { renderMonth } from './views/month.js';
import { renderSettings } from './views/settings.js';
import { renderExpenses, renderExpenseForm } from './views/expenses.js';
import { renderTva } from './views/tva.js';
import { renderPayroll, renderEmployee, renderEmployeeEdit } from './views/payroll.js';
import { renderMore } from './views/more.js';
import { renderPartners } from './views/partners.js';
import { renderCash } from './views/cash.js';
import { renderBank } from './views/bank.js';
import { renderCb } from './views/cb.js';
import { renderDebts } from './views/debts.js';
import { renderHome } from './views/home.js';
import { renderReports } from './views/reports.js';
import { renderInsights } from './views/insights.js';
import { $, esc, guard, liveDispatch, clearLive } from './ui.js';

// ---------- الهيكل ----------
const tabs = [
  { id: 'home', icon: '🏠', label: 'navHome' },
  { id: 'sales', icon: '🧾', label: 'navSales' },
  { id: 'expenses', icon: '🛒', label: 'navExpenses' },
  { id: 'payroll', icon: '👷', label: 'navPayroll' },
  { id: 'more', icon: '☰', label: 'navMore' },
];

function shell() {
  document.body.innerHTML = `
    ${mode === 'demo' ? `<div class="demo-banner">${t('demoBanner')}</div>` : ''}
    <div id="offline" class="offline-banner" hidden>${t('offline')}</div>
    <main id="view"></main>
    <nav class="tabbar">
      ${tabs.map(tb => `<a href="#/${tb.id}" data-tab="${tb.id}"><span class="ti">${tb.icon}</span><span>${t(tb.label)}</span></a>`).join('')}
    </nav>
    <div id="toast" class="toast"></div>`;
  const upd = () => { $('#offline').hidden = navigator.onLine; };
  window.addEventListener('online', upd); window.addEventListener('offline', upd); upd();
}

let cleanup = null;
let lastHash = location.hash;
async function route() {
  if (guard.dirty && location.hash !== lastHash) {
    if (!confirm(t('leaveConfirm'))) { history.replaceState(null, '', lastHash); return; }
    guard.dirty = false;
  }
  lastHash = location.hash;
  const [, name = 'home', arg, arg2] = (location.hash || '#/home').split('/');
  const tab = { expense: 'expenses', employee: 'payroll', 'employee-edit': 'payroll', month: 'more', settings: 'more', partners: 'more', cash: 'more', bank: 'more', cb: 'more', debts: 'more', tva: 'more', reports: 'more', insights: 'more' }[name] || name;
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  clearLive();
  const view = $('#view');
  view.innerHTML = '<div class="loading">…</div>';
  window.scrollTo(0, 0);
  try {
    const fn = { sales: renderSales, month: renderMonth, settings: renderSettings,
      expenses: renderExpenses, expense: renderExpenseForm, tva: renderTva,
      payroll: renderPayroll, employee: renderEmployee, 'employee-edit': renderEmployeeEdit, more: renderMore,
      partners: renderPartners, cash: renderCash, bank: renderBank, cb: renderCb, debts: renderDebts, home: renderHome, reports: renderReports, insights: renderInsights }[name] || renderHome;
    cleanup = await fn(view, arg, arg2);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card error">${esc(e.message || e)}</div>`;
  }
}

export function rerender() { route(); }

// ---------- شاشة الدخول ----------
function loginScreen() {
  document.body.innerHTML = `
    <div class="login">
      <div class="logo">🍔</div>
      <h1>${t('appName')}</h1>
      ${mode === 'demo' ? `
        <p class="muted">${t('demoBanner')}</p>
        <h2>${t('demoWho')}</h2>
        ${Object.entries(db.demoPeople).map(([id, n]) => `<button class="btn big" data-id="${id}">${esc(n)}</button>`).join('')}
      ` : `
        <form id="lf" class="card">
          <label>${t('email')}<input type="email" name="email" autocomplete="username" required dir="ltr"></label>
          <label>${t('password')}<input type="password" name="password" autocomplete="current-password" required dir="ltr"></label>
          <div class="err" id="lerr"></div>
          <button class="btn big primary" type="submit">${t('login')}</button>
        </form>
      `}
      <div class="lang-switch">
        <button class="chip ${getLang() === 'ar' ? 'on' : ''}" data-lang="ar">العربية</button>
        <button class="chip ${getLang() === 'fr' ? 'on' : ''}" data-lang="fr">Français</button>
      </div>
    </div>`;
  document.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { setLang(b.dataset.lang); loginScreen(); });
  if (mode === 'demo') {
    document.querySelectorAll('[data-id]').forEach(b => b.onclick = async () => { await db.demoLogin(b.dataset.id); start(); });
  } else {
    $('#lf').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      try { await db.signIn(f.get('email').trim(), f.get('password')); start(); }
      catch { $('#lerr').textContent = t('loginError'); btn.disabled = false; }
    };
  }
}

function nameScreen() {
  document.body.innerHTML = `
    <div class="login">
      <div class="logo">👋</div>
      <form id="nf" class="card">
        <h2>${t('yourName')}</h2>
        <p class="muted">${t('yourNameHint')}</p>
        <input name="name" maxlength="40" required autofocus>
        <div class="err" id="nerr"></div>
        <button class="btn big primary" type="submit">${t('continue')}</button>
        <button class="btn" type="button" id="out">${t('logout')}</button>
      </form>
    </div>`;
  $('#out').onclick = async () => { await db.signOut(); start(); };
  $('#nf').onsubmit = async e => {
    e.preventDefault();
    try { await db.setMyName(new FormData(e.target).get('name').trim()); start(); }
    catch { $('#nerr').textContent = t('notMember'); }
  };
}

// ---------- البداية ----------
let started = false;
export async function start() {
  let me = null;
  try { me = await db.session(); } catch (e) { console.error(e); }
  if (!me) return loginScreen();
  if (!me.name) return nameScreen();
  shell();
  if (!started) { window.addEventListener('hashchange', route); db.subscribe(tb => liveDispatch(tb)); started = true; }
  route();
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  // عند وصول نسخة جديدة من التطبيق: أعد التحميل تلقائياً (إلا إذا كان هناك إدخال غير محفوظ).
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded || guard.dirty) return;
    reloaded = true; location.reload();
  });
}

start();
