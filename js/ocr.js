// قراءة ورقة المبيعات المكتوبة باليد بالذكاء الاصطناعي (Google Gemini، مفتاح مجاني).
// المفتاح محفوظ في إعدادات Supabase، ولا يراه إلا الشريكان (محمي بكلمة السر).
import { parseBank } from './bankops.js';

// القراءة الثانية بنموذج مختلف (رأي مستقل وحصة مجانية مستقلة)، والثالث أسرع للحسم أو عند الضغط
const PLAN = [{ id: 'gemini-flash-latest', ms: 45000 }, { id: 'gemini-3.6-flash', ms: 45000 }, { id: 'gemini-flash-lite-latest', ms: 30000 }];

const bankPrompt = day => `This is a screenshot of the transaction list of a French bank app (Qonto), taken on ${day}.
List every transaction whose amount is fully visible, top to bottom, one row each. Never merge, skip or invent rows.
- date: YYYY-MM-DD, from the day header above the row. "Aujourd'hui" = ${day}, "Hier" = the day before. A header without a year is the most recent such date not after ${day}.
- time: HH:MM as shown.
- name: the merchant or counterparty, as written.
- type: the small text under the name (Carte, Frais, Prélèvement entrant, Virement, Revenu...).
- amount: signed number with a dot as decimal separator; negative when the screen shows a minus, positive when it shows a plus.
Reply with only this JSON: {"rows":[{"date":string,"time":string,"name":string,"type":string,"amount":number}]}`;

const PROMPT = `This photo shows a daily sales sheet from a fast-food restaurant in France (often handwritten, sometimes a printed Z ticket).
Each line is a payment channel and an amount in euros. Labels are often abbreviated or misspelled: match each label to the closest channel by meaning and shape, never skip a line because its label is unusual.
- "cb" = bank card: CB, C.B, C.A, CA, Carte, Carte bleue, Visa, TPE
- "esp" = cash: ESP, Esp, Espèces, Espece, Cash, Liquide
- "uber_eats" = Uber Eats: Uber, uBer, UBR, UAER, UBEr, Uber Eats, any word starting with U
- "livraison" = delivery: Liv, Livr, LVR, Livraison, Ciuraison, Deliveroo, Delivero, Just Eat
- "ticket_restaurant" = meal vouchers: Risto, Resto, Ticket, TR, T.R, Swile, Ticket Restaurant, Edenred
- "total" = TOT, Total, or a last number alone under the others
Ignore the € sign.

How to read:
1. Copy every line exactly as written into "lines": label and amount as you see them, digit by digit, with the channel you matched (use "total" for the total and "other" for anything else). If two lines belong to the same channel, keep both lines.
2. Handwriting is French style: a 1 often has a long upstroke and looks like a 7 without a bar; a crossed 7 is a 7; a 9 can be written with an open or curly loop and look like a 2, a d or a σ. Check 4/9, 5/6, 3/8, 0/6 carefully.
3. A comma or a dot is the decimal separator. Never drop or add a digit.
4. Never change an amount to make the sum match the total: report what is written. The sheet itself may be added up wrongly.
5. If a digit is unclear, set "unsure" to true and put the second most likely reading of the whole amount in "alt". Otherwise "unsure" is false and "alt" is null.
6. If a date is written on the sheet, put it in "date" as DD/MM, otherwise null.
Reply with only this JSON:
{"date":string|null,"lines":[{"label":string,"amount":string,"channel":"cb"|"esp"|"uber_eats"|"livraison"|"ticket_restaurant"|"total"|"other","unsure":boolean,"alt":string|null}]}`;


const toBase64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

const num = v => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

export class OcrError extends Error {
  constructor(code, msg) { super(msg || code); this.code = code; }
}

const KEYS = ['cb', 'esp', 'uber_eats', 'livraison', 'ticket_restaurant'];
const r2 = n => Math.round(n * 100) / 100;
const sumOf = a => r2(KEYS.reduce((s, k) => s + a[k], 0));
const same = (a, b) => Math.abs(a - b) < 0.01;

export function parse(r) {
  const amounts = Object.fromEntries(KEYS.map(k => [k, 0])), alts = {};
  let total = null;
  const list = Array.isArray(r.lines) ? r.lines : [];
  for (const l of list) {
    const v = num(l.amount), alt = num(l.alt);
    if (v == null) continue;
    if (l.channel === 'total') { total = v; continue; }
    if (!KEYS.includes(l.channel)) continue;
    amounts[l.channel] = r2(amounts[l.channel] + v);
    if (l.unsure || (alt != null && !same(alt, v))) (alts[l.channel] ||= []).push(alt == null ? 0 : r2(alt - v));   // فرق القراءة البديلة
  }
  for (const k of Object.keys(alts)) alts[k] = alts[k].filter(Boolean).map(d => r2(amounts[k] + d));
  const lines = list.map(l => `${String(l.label ?? '').trim()} ${String(l.amount ?? '').trim()}`.trim()).filter(Boolean).slice(0, 12);
  const m = String(r.date ?? '').match(/(\d{1,2})\D+(\d{1,2})/);
  return { amounts, total, lines, alts, date: m && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12 ? { d: +m[1], m: +m[2] } : null,
    count: KEYS.filter(k => amounts[k] > 0).length };
}

// يجمع عدة قراءات مستقلة في نتيجة واحدة، ويحدّد الخانات التي يجب أن يراجعها الإنسان.
// status: total = مطابق للمجموع المكتوب، agree = قراءتان متطابقتان، unsure = راجع بنفسك
export function combine(reads) {
  const values = k => [...new Set(reads.flatMap(r => [r.amounts[k], ...(r.alts[k] || [])]))];
  const votes = (k, v) => reads.filter(r => same(r.amounts[k], v)).length;
  const done = (base, amounts, status, check) => ({
    ...base, amounts, status, check,
    options: Object.fromEntries(check.map(k => [k, values(k).filter(v => v > 0 && !same(v, amounts[k])).slice(0, 3)])),
    count: KEYS.filter(k => amounts[k] > 0).length,
  });
  // 1) قراءة يطابق جمعُها المجموعَ المكتوب
  const hit = reads.find(r => r.count && r.total != null && same(sumOf(r.amounts), r.total));
  if (hit) return done(hit, hit.amounts, 'total', []);
  // 2) قراءتان متطابقتان تماماً
  for (let i = 0; i < reads.length; i++) for (let j = i + 1; j < reads.length; j++) {
    const a = reads[i], b = reads[j];
    if (a.count && KEYS.every(k => same(a.amounts[k], b.amounts[k]))) {
      const base = { ...a, total: a.total ?? b.total };
      return done(base, a.amounts, 'agree', []);
    }
  }
  // 3) تركيبة وحيدة من القراءات تعطي المجموع المكتوب (الخانات المختلف عليها تبقى للمراجعة)
  const split = KEYS.filter(k => values(k).length > 1);
  const totals = [...new Set(reads.map(r => r.total).filter(v => v != null))];
  if (totals.length === 1 && reads.length > 1) {
    let combos = [{}];
    for (const k of KEYS) combos = combos.flatMap(c => values(k).map(v => ({ ...c, [k]: v }))).slice(0, 5000);
    const fit = combos.filter(c => same(sumOf(c), totals[0]));
    if (fit.length === 1) return done({ ...reads[0], total: totals[0] }, fit[0], 'total', split);
  }
  // 4) الأغلبية في كل خانة
  const amounts = Object.fromEntries(KEYS.map(k => [k, reads.map(r => r.amounts[k]).sort((x, y) => votes(k, y) - votes(k, x))[0]]));
  return done(reads[0], amounts, 'unsure', split.length ? split : KEYS.filter(k => amounts[k] > 0));
}

// نسخة رمادية بلا ظلال وبتباين أقوى (للقراءة الثانية)
async function enhance(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const mk = (a, b) => Object.assign(document.createElement('canvas'), { width: a, height: b });
  const c = mk(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, w, h);
  const sw = Math.max(1, Math.round(w / 40)), sh = Math.max(1, Math.round(h / 40));
  const s = mk(sw, sh), b = mk(w, h), bg = b.getContext('2d', { willReadFrequently: true });
  s.getContext('2d').drawImage(c, 0, 0, sw, sh);
  bg.imageSmoothingQuality = 'high'; bg.drawImage(s, 0, 0, w, h);
  const im = g.getImageData(0, 0, w, h), p = im.data, q = bg.getImageData(0, 0, w, h).data;
  const lum = (a, i) => a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
  for (let i = 0; i < p.length; i += 4) {
    const v = Math.min(1, lum(p, i) / Math.max(1, lum(q, i)));          // الورقة ← أبيض مهما كان الظل
    p[i] = p[i + 1] = p[i + 2] = Math.max(0, Math.min(255, (v - 0.45) / 0.5 * 255));
  }
  g.putImageData(im, 0, 0);
  return new Promise((res, rej) => c.toBlob(x => (x ? res(x) : rej(new Error('blob'))), 'image/jpeg', 0.92));
}

async function ask(model, ms, body, apiKey, read = parse) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
      body, signal: ctl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') return { err: new OcrError('busy', 'timeout ' + model), next: true };
    throw new OcrError('network');
  }
  const j = await res.json().catch(() => ({}));
  clearTimeout(timer);
  if (!res.ok) {
    const m = (j.error && j.error.message) || '';
    if ((res.status === 400 && /API key/i.test(m)) || res.status === 403) throw new OcrError('badkey', m);
    // نموذج مشغول أو غير متاح أو انتهت حصته: جرّب النموذج التالي
    if ([404, 429, 500, 502, 503, 504].includes(res.status)) return { err: new OcrError(res.status === 429 ? 'quota' : 'busy', m), next: true };
    throw new OcrError('fail', m);
  }
  const text = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  try { return { r: read(JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim())) }; }
  catch { return { err: new OcrError('fail', text.slice(0, 200)), next: true }; }
}

const image = async blob => ({ inline_data: { mime_type: blob.type || 'image/jpeg', data: await toBase64(blob) } });
const makeBody = parts => JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } });

// examples: أوراق سابقة راجعها الشريكان وحفظاها [{ blob, amounts }] ليتعوّد القارئ على نفس الخط
export async function readSheet(blob, apiKey, examples = []) {
  if (!apiKey) throw new OcrError('nokey');
  const learned = [];
  for (const [i, e] of examples.entries()) learned.push(
    { text: `Example ${i + 1}: an earlier sheet, same handwriting. Verified amounts: ${JSON.stringify(e.amounts)}` }, await image(e.blob));
  if (learned.length) learned.push({ text: 'The examples only show how this person writes labels and digits. Never copy their amounts. Now read ONLY this last sheet:' });
  const reads = [];
  let lastErr;
  for (const [i, { id, ms }] of PLAN.entries()) {
    const body = i === 1
      ? makeBody([{ text: PROMPT }, await image(await enhance(blob).catch(() => blob))])     // مستقلة: صورة أوضح وبدون أمثلة
      : makeBody([{ text: PROMPT }, ...learned, await image(blob)]);
    let out;
    try { out = await ask(id, ms, body, apiKey); }
    catch (e) { if (!reads.length) throw e; lastErr = e; break; }
    if (out.err) { lastErr = out.err; continue; }
    if (!out.r.count) { lastErr = null; continue; }
    reads.push(out.r);
    const c = combine(reads);
    if (c.status !== 'unsure') return c;
  }
  if (reads.length) return combine(reads);
  if (lastErr) throw lastErr;
  return { count: 0, lines: [], amounts: {}, total: null, check: [], options: {}, status: 'unsure', date: null };
}

// صورة من تطبيق البنك ← قائمة العمليات
export async function readBank(blob, apiKey, day) {
  if (!apiKey) throw new OcrError('nokey');
  const body = makeBody([{ text: bankPrompt(day) }, await image(blob)]);
  let lastErr;
  for (const { id, ms } of PLAN) {
    const out = await ask(id, ms, body, apiKey, r => parseBank(r, day));
    if (!out.err) return out.r;
    lastErr = out.err;
  }
  throw lastErr;
}
