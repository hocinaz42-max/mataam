// يحفظ ملفات التطبيق في الهاتف ليفتح بسرعة حتى مع إنترنت ضعيف.
// غيّر رقم النسخة عند كل تحديث للتطبيق.
const VERSION = 'v51';
const CACHE = 'mataam-' + VERSION;
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './vendor/supabase.js',
  './js/app.js', './js/ui.js', './js/db.js', './js/i18n.js', './js/config.js',
  './js/views/sales.js', './js/views/month.js', './js/views/settings.js',
  './js/views/expenses.js', './js/views/tva.js',
  './js/views/payroll.js', './js/views/more.js',
  './js/views/partners.js', './js/views/cash.js',
  './js/views/bank.js', './js/views/cb.js', './js/bankops.js',
  './js/views/debts.js', './js/finance.js', './js/insights.js', './js/views/insights.js',
  './js/views/home.js', './js/views/reports.js', './js/report.js', './js/lazy.js', './js/ocr.js',
  './vendor/chart.min.js',
  './fonts/cairo-arabic-400-normal.woff2', './fonts/cairo-arabic-700-normal.woff2',
  './fonts/cairo-arabic-800-normal.woff2', './fonts/cairo-latin-700-normal.woff2',
  './icons/icon-192.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// ملفات التطبيق: من الإنترنت أولاً (لتصل التحديثات)، ومن الذاكرة إذا انقطع الإنترنت.
// بيانات Supabase لا تُحفظ هنا أبداً.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(new Request(e.request.url, { cache: 'no-cache' }))
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
