// قراءة ورقة المبيعات المكتوبة باليد بالذكاء الاصطناعي (Google Gemini، مفتاح مجاني).
// المفتاح محفوظ في إعدادات Supabase، ولا يراه إلا الشريكان (محمي بكلمة السر).

// الأول أدق، والثاني أسرع ويُستعمل إذا كان الأول مشغولاً (ضغط على خوادم Google) أو بطيئاً
const MODELS = [{ id: 'gemini-flash-latest', ms: 45000 }, { id: 'gemini-flash-lite-latest', ms: 30000 }];

const PROMPT = `This photo shows a daily sales sheet from a fast-food restaurant in France (often handwritten, sometimes a printed Z ticket).
Each line is a payment channel and an amount in euros. Labels are often abbreviated or misspelled: match each label to the closest channel by meaning and shape, never skip a line because its label is unusual.
- "cb" = bank card: CB, C.B, C.A, CA, Carte, Carte bleue, Visa, TPE
- "esp" = cash: ESP, Esp, Espèces, Espece, Cash, Liquide
- "uber_eats" = Uber Eats: Uber, uBer, UBR, UAER, UBEr, Uber Eats, any word starting with U
- "livraison" = delivery: Liv, Livr, LVR, Livraison, Ciuraison, Deliveroo, Delivero, Just Eat
- "ticket_restaurant" = meal vouchers: Risto, Resto, Ticket, TR, T.R, Swile, Ticket Restaurant, Edenred
- "total" = TOT, Total, or a last number alone under the others
Ignore the date line and the € sign.

How to read:
1. First copy every line exactly as written into "lines" (label and amount as you see them, digit by digit), with the channel you matched.
2. Handwriting is French style: a 1 often has a long upstroke and looks like a 7 without a bar; a crossed 7 is a 7; a 9 can be written with an open or curly loop and look like a 2, a d or a σ. Check 4/9, 5/6, 3/8, 0/6 carefully.
3. A comma or a dot is the decimal separator. Never drop or add a digit.
4. If a total is written, add up your amounts. If the sum differs from the total, look at each digit again and correct the misread one. If exactly one amount is hard to read, the total minus the other amounts tells you what it must be: use it if it fits the handwriting.
Reply with only this JSON:
{"lines":[{"label":string,"amount":string,"channel":string}],"cb":number|null,"esp":number|null,"uber_eats":number|null,"livraison":number|null,"ticket_restaurant":number|null,"total":number|null}
Use null for a channel that is not on the sheet.`;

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
const parse = r => {
  const amounts = {};
  for (const k of KEYS) amounts[k] = num(r[k]) || 0;
  const total = num(r.total);
  const sum = KEYS.reduce((a, k) => a + amounts[k], 0);
  const lines = (Array.isArray(r.lines) ? r.lines : []).map(l => `${String(l.label ?? '').trim()} ${String(l.amount ?? '').trim()}`.trim()).filter(Boolean).slice(0, 12);
  return { amounts, total, lines, count: Object.values(amounts).filter(v => v > 0).length,
    ok: total == null || Math.abs(total - sum) < 0.01 };
};

async function ask(model, ms, body, apiKey) {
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
  try { return { r: parse(JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim())) }; }
  catch { return { err: new OcrError('fail', text.slice(0, 200)), next: true }; }
}

export async function readSheet(blob, apiKey) {
  if (!apiKey) throw new OcrError('nokey');
  const data = await toBase64(blob);
  const body = JSON.stringify({
    contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: blob.type || 'image/jpeg', data } }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0 },
  });
  let lastErr, first = null;
  // نجرّب النموذج الأدق مرتين إذا لم يطابق المجموعُ الإجمالي المكتوب، ثم النموذج الأسرع
  const plan = [MODELS[0], MODELS[0], MODELS[1]];
  for (const { id, ms } of plan) {
    const out = await ask(id, ms, body, apiKey);
    if (out.err) { lastErr = out.err; continue; }
    if (out.r.ok && out.r.count) return out.r;
    first ||= out.r;
  }
  if (first) return first;
  throw lastErr || new OcrError('fail');
}
