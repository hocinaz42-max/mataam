// طبقة البيانات: Supabase (أونلاين) أو الوضع التجريبي (localStorage)
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const DEFAULT_SETTINGS = {
  tva_rate: 10,
  uber_rate: 30,
  cb_rate: 0.5,
  start_date: null,
};

export const METHODS = ['cb', 'esp', 'uber_eats', 'livraison', 'ticket_restaurant'];

// نِسب TVA على المصاريف: اسم العمود ← النسبة
export const EXP_RATES = [
  { k: 'ttc_20', r: 20 },
  { k: 'ttc_10', r: 10 },
  { k: 'ttc_5_5', r: 5.5 },
  { k: 'ttc_0', r: 0 },
];
export const rateKey = r => EXP_RATES.find(x => x.r === Number(r))?.k || 'ttc_20';

// نفس الأصناف الموجودة في schema.sql (للوضع التجريبي)
export const DEFAULT_CATEGORIES = [
  { key: 'food', name_ar: 'سلع غذائية', name_fr: 'Marchandises alimentaires', icon: '🥩', default_tva: 5.5, sort: 10 },
  { key: 'drinks', name_ar: 'مشروبات', name_fr: 'Boissons', icon: '🥤', default_tva: 5.5, sort: 20 },
  { key: 'rent', name_ar: 'كراء', name_fr: 'Loyer', icon: '🏠', default_tva: 20, sort: 30 },
  { key: 'utilities', name_ar: 'كهرباء وغاز وماء', name_fr: 'Électricité, gaz, eau', icon: '💡', default_tva: 20, sort: 40 },
  { key: 'insurance', name_ar: 'تأمين', name_fr: 'Assurance', icon: '🛡️', default_tva: 0, sort: 50 },
  { key: 'maintenance', name_ar: 'صيانة', name_fr: 'Entretien, réparations', icon: '🔧', default_tva: 20, sort: 60 },
  { key: 'cleaning', name_ar: 'تنظيف', name_fr: 'Nettoyage', icon: '🧽', default_tva: 20, sort: 70 },
  { key: 'packaging', name_ar: 'تغليف وعلب', name_fr: 'Emballages', icon: '🥡', default_tva: 20, sort: 75 },
  { key: 'ads', name_ar: 'إشهار', name_fr: 'Publicité', icon: '📣', default_tva: 20, sort: 80 },
  { key: 'bank', name_ar: 'بنك', name_fr: 'Frais bancaires', icon: '🏦', default_tva: 0, sort: 90 },
  { key: 'accountant', name_ar: 'محاسب', name_fr: 'Expert-comptable', icon: '📊', default_tva: 20, sort: 100 },
  { key: 'taxes', name_ar: 'ضرائب ورسوم', name_fr: 'Impôts et taxes', icon: '🏛️', default_tva: 0, sort: 110 },
  { key: 'other', name_ar: 'أخرى', name_fr: 'Autres', icon: '📌', default_tva: 20, sort: 999 },
];

const isDemo = !SUPABASE_URL || !SUPABASE_ANON_KEY;
export const mode = isDemo ? 'demo' : 'supabase';

// ================= Supabase =================
function supabaseBackend() {
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  let me = null;           // { id, name }
  let names = {};          // id -> display_name

  // Supabase يعطي 1000 سطر كحد أقصى في كل طلب: نجلب على دفعات حتى لا يضيع شيء
  async function fetchAll(build) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await build().range(i, i + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }

  async function loadProfiles() {
    const { data, error } = await sb.from('profiles').select('id, display_name');
    if (error) throw error;
    names = Object.fromEntries(data.map(p => [p.id, p.display_name]));
  }

  return {
    async session() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      const uid = data.session.user.id;
      await loadProfiles();
      me = names[uid] ? { id: uid, name: names[uid] } : { id: uid, name: null };
      return me;
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return this.session();
    },
    async setMyName(name) {
      const { error } = await sb.from('profiles').upsert({ id: me.id, display_name: name });
      if (error) throw error;
      await loadProfiles();
      me.name = name;
      return me;
    },
    async signOut() { await sb.auth.signOut(); me = null; },
    me: () => me,
    nameOf: id => names[id] || '—',
    partners: () => Object.entries(names).map(([id, name]) => ({ id, name })),

    async getSettings() {
      const { data, error } = await sb.from('settings').select('key, value');
      if (error) throw error;
      const s = { ...DEFAULT_SETTINGS };
      for (const r of data) s[r.key] = r.value;
      return s;
    },
    async saveSettings(obj) {
      const rows = Object.entries(obj).map(([key, value]) => ({ key, value }));
      const { error } = await sb.from('settings').upsert(rows);
      if (error) throw error;
    },

    async getSale(day) {
      const { data, error } = await sb.from('daily_sales').select('*').eq('day', day).maybeSingle();
      if (error) throw error;
      return data;
    },
    async listSales(from, to) {
      return fetchAll(() => sb.from('daily_sales').select('*').gte('day', from).lte('day', to).order('day'));
    },
    async listSaleDays(from, to) {
      const data = await fetchAll(() => sb.from('daily_sales').select('day').gte('day', from).lte('day', to).order('day'));
      return data.map(r => r.day);
    },
    async firstSaleDay() {
      const { data } = await sb.from('daily_sales').select('day').order('day').limit(1);
      return data && data[0] ? data[0].day : null;
    },
    async saveSale(row) {
      const { data, error } = await sb.from('daily_sales')
        .upsert(row, { onConflict: 'day' }).select().single();
      if (error) throw error;
      return data;
    },

    async uploadPhoto(folder, blob) {
      const path = `${folder}/${Date.now()}.jpg`;
      const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      return path;
    },
    async photoUrl(path, seconds = 3600) {
      if (!path) return null;
      const { data, error } = await sb.storage.from('photos').createSignedUrl(path, seconds);
      if (error) return null;
      return data.signedUrl;
    },

    // ---------- المصاريف ----------
    async listCategories() {
      const { data, error } = await sb.from('expense_categories').select('*').order('sort');
      if (error) throw error;
      return data;
    },
    async saveCategory(row) {
      const { error } = await sb.from('expense_categories').upsert(row);
      if (error) throw error;
    },
    async listExpenses(from, to) {
      return fetchAll(() => sb.from('expenses').select('*')
        .gte('day', from).lte('day', to).order('day', { ascending: false }).order('id', { ascending: false }));
    },
    async getExpense(id) {
      const { data, error } = await sb.from('expenses').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return data;
    },
    async saveExpense(row) {
      const { id, ...rest } = row;
      const q = id ? sb.from('expenses').update(rest).eq('id', id) : sb.from('expenses').insert(rest);
      const { data, error } = await q.select().single();
      if (error) throw error;
      return data;
    },
    async deleteExpense(id) {
      const { error } = await sb.from('expenses').delete().eq('id', id);
      if (error) throw error;
    },
    async recentExpenses(limit = 400) {
      const { data, error } = await sb.from('expenses')
        .select('supplier, category, ttc_20, ttc_10, ttc_5_5, ttc_0, payment')
        .order('id', { ascending: false }).limit(limit);
      if (error) throw error;
      return data;
    },

    // ---------- دوال عامة (للعمال والرواتب والمراحل القادمة) ----------
    async rows(table, q = {}) {
      return fetchAll(() => {
        let r = sb.from(table).select('*');
        for (const [k, v] of Object.entries(q.eq || {})) r = r.eq(k, v);
        for (const [k, v] of Object.entries(q.gte || {})) r = r.gte(k, v);
        for (const [k, v] of Object.entries(q.lte || {})) r = r.lte(k, v);
        for (const [k, asc] of q.order || [['id', true]]) r = r.order(k, { ascending: asc });
        return r;
      });
    },
    async one(table, id) {
      const { data, error } = await sb.from(table).select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return data;
    },
    async save(table, row) {
      const { id, ...rest } = row;
      const q = id ? sb.from(table).update(rest).eq('id', id) : sb.from(table).insert(rest);
      const { data, error } = await q.select().single();
      if (error) throw error;
      return data;
    },
    async insertMissing(table, rowsIn, onConflict) {
      if (!rowsIn.length) return;
      const { error } = await sb.from(table).upsert(rowsIn, { onConflict, ignoreDuplicates: true });
      if (error) throw error;
    },
    async remove(table, id) {
      const { error } = await sb.from(table).delete().eq('id', id);
      if (error) throw error;
    },

    subscribe(onChange) {
      const ch = sb.channel('all-changes')
        .on('postgres_changes', { event: '*', schema: 'public' }, p => onChange(p.table, p))
        .subscribe();
      return () => sb.removeChannel(ch);
    },
  };
}

// ================= الوضع التجريبي =================
function demoBackend() {
  const K = 'demo_db_v1';
  const load = () => {
    const d = JSON.parse(localStorage.getItem(K) || '{}');
    d.sales ||= {}; d.settings ||= {}; d.photos ||= {}; d.expenses ||= {}; d.categories ||= {}; d.nextId ||= 1;
    return d;
  };
  const store = d => localStorage.setItem(K, JSON.stringify(d));
  const PEOPLE = { p1: 'الشريك 1', p2: 'الشريك 2' };
  let me = null;
  const listeners = new Set();
  const emit = t => listeners.forEach(f => f(t));
  window.addEventListener('storage', e => { if (e.key === K) ['daily_sales', 'expenses', 'employees', 'payroll_months', 'payroll_payments', 'work_days', 'partner_withdrawals', 'cash_movements', 'bank_movements', 'settings'].forEach(emit); });

  return {
    demoPeople: PEOPLE,
    async session() {
      const id = localStorage.getItem('demo_me');
      me = id ? { id, name: PEOPLE[id] } : null;
      return me;
    },
    async demoLogin(id) { localStorage.setItem('demo_me', id); return this.session(); },
    async setMyName(name) { me.name = name; return me; },
    async signOut() { localStorage.removeItem('demo_me'); me = null; },
    me: () => me,
    nameOf: id => PEOPLE[id] || '—',
    partners: () => Object.entries(PEOPLE).map(([id, name]) => ({ id, name })),

    async getSettings() { return { ...DEFAULT_SETTINGS, ...load().settings }; },
    async saveSettings(obj) { const d = load(); Object.assign(d.settings, obj); store(d); emit('settings'); },

    async getSale(day) { return load().sales[day] || null; },
    async listSales(from, to) {
      return Object.values(load().sales).filter(r => r.day >= from && r.day <= to)
        .sort((a, b) => a.day.localeCompare(b.day));
    },
    async listSaleDays(from, to) { return (await this.listSales(from, to)).map(r => r.day); },
    async firstSaleDay() { const days = Object.keys(load().sales).sort(); return days[0] || null; },
    async saveSale(row) {
      const d = load();
      const old = d.sales[row.day];
      const now = new Date().toISOString();
      d.sales[row.day] = {
        ...row,
        created_by: old ? old.created_by : me.id,
        created_at: old ? old.created_at : now,
        updated_by: me.id,
        updated_at: now,
      };
      store(d);
      emit('daily_sales');
      return d.sales[row.day];
    },

    async uploadPhoto(folder, blob) {
      const dataUrl = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
      const d = load();
      const path = `${folder}/${Date.now()}.jpg`;
      d.photos[path] = dataUrl;
      store(d);
      return path;
    },
    async photoUrl(path) { return path ? load().photos[path] || null : null; },

    async listCategories() {
      const own = load().categories;
      const all = { ...Object.fromEntries(DEFAULT_CATEGORIES.map(c => [c.key, { archived: false, ...c }])), ...own };
      return Object.values(all).sort((a, b) => a.sort - b.sort);
    },
    async saveCategory(row) {
      const d = load();
      const base = (await this.listCategories()).find(c => c.key === row.key) || {};
      d.categories[row.key] = { ...base, ...row };
      store(d); emit('expense_categories');
    },
    async listExpenses(from, to) {
      return Object.values(load().expenses).filter(r => r.day >= from && r.day <= to)
        .sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
    },
    async getExpense(id) { return load().expenses[id] || null; },
    async saveExpense(row) {
      const d = load();
      const now = new Date().toISOString();
      const id = row.id || d.nextId++;
      const old = d.expenses[id];
      d.expenses[id] = { ...row, id,
        created_by: old ? old.created_by : me.id, created_at: old ? old.created_at : now,
        updated_by: me.id, updated_at: now };
      store(d); emit('expenses');
      return d.expenses[id];
    },
    async deleteExpense(id) { const d = load(); delete d.expenses[id]; store(d); emit('expenses'); },
    async recentExpenses() {
      return Object.values(load().expenses).sort((a, b) => b.id - a.id).slice(0, 400);
    },

    // ---------- دوال عامة ----------
    async rows(table, q = {}) {
      let list = Object.values(load().tables?.[table] || {});
      for (const [k, v] of Object.entries(q.eq || {})) list = list.filter(r => String(r[k]) === String(v));
      for (const [k, v] of Object.entries(q.gte || {})) list = list.filter(r => r[k] >= v);
      for (const [k, v] of Object.entries(q.lte || {})) list = list.filter(r => r[k] <= v);
      const order = q.order || [['id', true]];
      list.sort((a, b) => { for (const [k, asc] of order) { if (a[k] < b[k]) return asc ? -1 : 1; if (a[k] > b[k]) return asc ? 1 : -1; } return 0; });
      return list;
    },
    async one(table, id) { return load().tables?.[table]?.[id] || null; },
    async save(table, row) {
      const d = load(); d.tables ||= {}; d.tables[table] ||= {};
      const now = new Date().toISOString();
      const id = row.id || d.nextId++;
      const old = d.tables[table][id];
      d.tables[table][id] = { ...old, ...row, id,
        created_by: old ? old.created_by : me.id, created_at: old ? old.created_at : now,
        updated_by: me.id, updated_at: now };
      store(d); emit(table);
      return d.tables[table][id];
    },
    async insertMissing(table, rowsIn, onConflict) {
      const keys = onConflict.split(',');
      const existing = await this.rows(table);
      for (const r of rowsIn) {
        if (!existing.some(e => keys.every(k => String(e[k]) === String(r[k])))) await this.save(table, r);
      }
    },
    async remove(table, id) { const d = load(); if (d.tables?.[table]) delete d.tables[table][id]; store(d); emit(table); },

    subscribe(onChange) { listeners.add(onChange); return () => listeners.delete(onChange); },
  };
}

export const db = isDemo ? demoBackend() : supabaseBackend();

// ================= الحسابات =================
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

export function computeSale(row) {
  const v = k => Number(row?.[k]) || 0;
  const total = r2(METHODS.reduce((s, k) => s + v(k), 0));
  const tvaRate = Number(row?.tva_rate) || 0;
  const ht = r2(total / (1 + tvaRate / 100));
  const tva = r2(total - ht);
  const commUber = r2(v('uber_eats') * (Number(row?.uber_rate) || 0) / 100);
  const commCb = r2(v('cb') * (Number(row?.cb_rate) || 0) / 100);
  const net = r2(total - commUber - commCb);
  // عمولة Uber Eats مبلغ كامل (TTC) فيه TVA 20% يمكن استرجاعها. عمولة البطاقة البنكية معفاة.
  const commUberTva = r2(commUber - commUber / 1.2);
  return { total, ht, tva, commUber, commCb, net, commUberTva, commUberHt: r2(commUber - commUberTva) };
}

// المصروف: لكل نسبة TVA نحسب HT و TVA ثم نجمع
export function computeExpense(row) {
  const out = { ttc: 0, ht: 0, tva: 0, byRate: {} };
  for (const { k, r } of EXP_RATES) {
    const ttc = r2(row?.[k]);
    if (!ttc) continue;
    const ht = r2(ttc / (1 + r / 100));
    const tva = r2(ttc - ht);
    out.byRate[r] = { ttc, ht, tva };
    out.ttc = r2(out.ttc + ttc); out.ht = r2(out.ht + ht); out.tva = r2(out.tva + tva);
  }
  return out;
}

export function parseAmount(str) {
  if (str == null) return 0;
  const s = String(str).replace(/\s/g, '').replace(/[€]/g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 ? r2(n) : 0;
}

// ================= التواريخ =================
export function isoDay(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}
export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return isoDay(d);
}
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`];
}
export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// تصغير الصورة قبل الرفع (أسرع وأخف على الإنترنت)
export async function compressImage(file, maxSide = 1600, quality = 0.75) {
  const bmp = await createImageBitmap(file).catch(() => null);
  let w, h, src;
  if (bmp) { w = bmp.width; h = bmp.height; src = bmp; }
  else {
    src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    w = src.naturalWidth; h = src.naturalHeight;
  }
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', quality));
}
