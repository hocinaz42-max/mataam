// قراءة ورقة المبيعات المكتوبة باليد بالذكاء الاصطناعي (Google Gemini، مفتاح مجاني).
// المفتاح محفوظ في إعدادات Supabase، ولا يراه إلا الشريكان (محمي بكلمة السر).

// الأول أدق، والثاني أسرع ويُستعمل إذا كان الأول مشغولاً (ضغط على خوادم Google) أو بطيئاً
const MODELS = [{ id: 'gemini-flash-latest', ms: 20000 }, { id: 'gemini-flash-lite-latest', ms: 30000 }];

const PROMPT = `This photo shows a daily sales sheet from a fast-food restaurant in France (often handwritten, sometimes a printed Z ticket).
Each line is a payment channel and an amount in euros. Abbreviations (spelling varies):
CB, Carte, Visa = bank card; ESP, Espèces, Cash = cash; Uber, uBer, UBR = Uber Eats;
Liv, LVR, Livr, Livraison, Ciuraison, Deliveroo = delivery; Risto, Resto, Ticket, TR, Swile, Ticket Restaurant = meal vouchers;
TOT, Total, or the last number alone = the written total.
A comma or a dot is the decimal separator. Read each amount carefully, digit by digit.
Reply with only this JSON: {"cb":number|null,"esp":number|null,"uber_eats":number|null,"livraison":number|null,"ticket_restaurant":number|null,"total":number|null}
Use null for a line that is not on the sheet.`;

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

export async function readSheet(blob, apiKey) {
  if (!apiKey) throw new OcrError('nokey');
  const data = await toBase64(blob);
  const body = JSON.stringify({
    contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: blob.type || 'image/jpeg', data } }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0 },
  });
  let lastErr;
  for (const { id: model, ms } of MODELS) {
    let res;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
        body, signal: ctl.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      if (e.name === 'AbortError') { lastErr = new OcrError('busy', 'timeout ' + model); continue; }
      throw new OcrError('network');
    }
    const j = await res.json().catch(() => ({}));
    clearTimeout(timer);
    if (!res.ok) {
      const m = (j.error && j.error.message) || '';
      if ((res.status === 400 && /API key/i.test(m)) || res.status === 403) throw new OcrError('badkey', m);
      // نموذج مشغول أو غير متاح أو انتهت حصته: جرّب النموذج التالي
      if ([404, 429, 500, 502, 503, 504].includes(res.status)) {
        lastErr = new OcrError(res.status === 429 ? 'quota' : 'busy', m);
        continue;
      }
      throw new OcrError('fail', m);
    }
    const text = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    let r;
    try { r = JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()); } catch { throw new OcrError('fail', text); }
    const amounts = {};
    for (const k of ['cb', 'esp', 'uber_eats', 'livraison', 'ticket_restaurant']) amounts[k] = num(r[k]) || 0;
    return { amounts, total: num(r.total), count: Object.values(amounts).filter(v => v > 0).length };
  }
  throw lastErr || new OcrError('fail');
}
