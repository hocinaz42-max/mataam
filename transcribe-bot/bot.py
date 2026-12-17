"""بوت تيليجرام: يفرّغ الصوت/الفيديو إلى نص، يدقّقه ويصحّحه، ثم يكتب ملخصاً في الأخير.

- يقبل ملفات حتى 2 غيغا (ساعة ونصف وأكثر) لأنه يتصل بتيليجرام عبر Telethon
  وليس عبر Bot API المحدود بـ 20 ميغا.
- يقطع الصوت بـ ffmpeg إلى أجزاء من 10 دقائق ويفرّغ كل جزء بـ Google Gemini.
- يصحّح النص ويلخّصه بـ Gemini أيضاً، بمفتاح واحد.
"""

import asyncio
import base64
import io
import logging
import os
import re
import tempfile
from pathlib import Path

import httpx
from telethon import TelegramClient, events

# ---------- الإعدادات ----------
def env(name: str, default: str | None = None) -> str:
    """يقرأ المتغير ويحذف أي مسافة أو سطر جديد دخل بالخطأ عند اللصق."""
    value = os.environ.get(name, default)
    if value is None:
        raise SystemExit(f"Missing variable: {name}")
    return re.sub(r"\s+", "", value)


API_ID = int(env("TELEGRAM_API_ID"))
API_HASH = env("TELEGRAM_API_HASH")
BOT_TOKEN = env("TELEGRAM_TOKEN")
GEMINI_API_KEY = env("GEMINI_API_KEY")

ALLOWED_USERS = {int(x) for x in env("ALLOWED_USERS", "").split(",") if x}

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"
# اتركه فارغاً ليختار البوت وحده أحدث نموذج Flash متاح لمفتاحك
GEMINI_MODEL = env("GEMINI_MODEL", "")

SEGMENT_SECONDS = 600       # طول كل جزء صوتي: 10 دقائق
CORRECT_CHUNK_CHARS = 12000 # حجم القطعة التي تُصحَّح في كل طلب
SUMMARY_CHUNK_CHARS = 300000 # النص الأطول من هذا يُلخَّص على مراحل
MAX_FILE_BYTES = 2000 * 1024 * 1024
MSG_LIMIT = 4000

logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", level=logging.INFO)
log = logging.getLogger("transcribe-bot")

bot = TelegramClient("bot_session", API_ID, API_HASH)
# ملف واحد في كل مرة حتى لا نتجاوز حدود الخدمة المجانية
job_lock = asyncio.Lock()

TRANSCRIBE_PROMPT = (
    "فرّغ هذا التسجيل الصوتي إلى نص مكتوب حرفياً وبدقة، بنفس لغة المتكلم كما قيلت "
    "(عربية فصحى أو دارجة أو فرنسية أو غيرها). لا تترجم ولا تلخّص ولا تعلّق ولا تضف عناوين. "
    "إذا لم يكن في التسجيل كلام فأعد سطراً فارغاً. أعد النص فقط."
)

CORRECT_PROMPT = (
    "أنت مدقق لغوي عربي محترف. أمامك نص مفرَّغ آلياً من تسجيل صوتي، وفيه أخطاء تفريغ.\n"
    "المطلوب:\n"
    "- صحّح الأخطاء الإملائية والنحوية والكلمات التي أخطأ فيها التفريغ الآلي حسب السياق.\n"
    "- أضف علامات الترقيم وقسّم النص إلى فقرات واضحة.\n"
    "- لا تحذف أي معلومة ولا تضف شيئاً من عندك ولا تلخّص ولا تشرح.\n"
    "- احتفظ بالكلمات العامية والأجنبية كما قيلت إذا كانت مفهومة، وصحّح كتابتها فقط.\n"
    "- الآيات والأحاديث والأسماء: صحّح كتابتها إن كنت متأكداً.\n"
    "أعد النص المصحَّح فقط، بدون أي مقدمة أو تعليق."
)

NOTES_PROMPT = (
    "لخّص هذا الجزء من تسجيل صوتي في نقاط قصيرة باللغة العربية، "
    "واذكر كل فكرة أو معلومة أو رقم أو قرار مهم. أعد النقاط فقط."
)

SUMMARY_PROMPT = (
    "أمامك محتوى تسجيل صوتي كامل (أو ملاحظات مرتبة عنه). اكتب ملخصاً بالعربية البسيطة بهذا الشكل:\n"
    "1) الموضوع: جملة أو جملتان.\n"
    "2) أهم النقاط: قائمة نقاط مرتبة.\n"
    "3) الخلاصة: فقرة قصيرة.\n"
    "إذا وُجدت قرارات أو مهام أو مواعيد فاذكرها في قسم «مهام وقرارات». لا تخترع شيئاً غير موجود."
)


# ---------- أدوات مساعدة ----------
def allowed(user_id: int) -> bool:
    return not ALLOWED_USERS or user_id in ALLOWED_USERS


def split_text(text: str, limit: int) -> list[str]:
    """يقسم النص إلى قطع لا تتجاوز limit حرفاً، مع القطع عند نهاية جملة أو مسافة."""
    parts, text = [], text.strip()
    while len(text) > limit:
        cut = max(text.rfind(c, 0, limit) for c in (".", "؟", "!", "\n", "،"))
        if cut < limit // 2:
            cut = text.rfind(" ", 0, limit)
        if cut <= 0:
            cut = limit
        parts.append(text[: cut + 1].strip())
        text = text[cut + 1 :].strip()
    if text:
        parts.append(text)
    return parts


def fmt_duration(seconds: float) -> str:
    m, s = divmod(int(seconds), 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


async def run(*cmd: str) -> str:
    p = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    out, err = await p.communicate()
    if p.returncode != 0:
        raise RuntimeError(f"{cmd[0]} failed: {err.decode(errors='ignore')[-500:]}")
    return out.decode()


async def audio_duration(path: Path) -> float:
    out = await run("ffprobe", "-v", "error", "-show_entries", "format=duration",
                    "-of", "default=nw=1:nk=1", str(path))
    try:
        return float(out.strip())
    except ValueError:
        return 0.0


async def split_audio(src: Path, out_dir: Path) -> list[Path]:
    """يحوّل الملف إلى صوت أحادي خفيف ويقطعه إلى أجزاء من 10 دقائق."""
    await run(
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(src),
        "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "32k",
        "-f", "segment", "-segment_time", str(SEGMENT_SECONDS),
        str(out_dir / "part_%03d.mp3"),
    )
    return sorted(out_dir.glob("part_*.mp3"))


def retry_delay(r: httpx.Response, attempt: int) -> float:
    """كم ننتظر قبل إعادة المحاولة (Gemini يكتب المدة داخل رسالة الخطأ)."""
    if r.headers.get("retry-after"):
        try:
            return float(r.headers["retry-after"])
        except ValueError:
            pass
    m = re.search(r'"retryDelay":\s*"(\d+(?:\.\d+)?)s"', r.text)
    if m:
        return float(m.group(1))
    return min(120, 5 * 2**attempt)


async def post_retry(client: httpx.AsyncClient, url: str, on_wait=None, **kw) -> httpx.Response:
    """يرسل الطلب ويعيد المحاولة تلقائياً عند الوصول لحدود الخدمة."""
    for attempt in range(10):
        r = await client.post(url, **kw)
        if r.status_code == 429 or r.status_code >= 500:
            wait = min(retry_delay(r, attempt), 900) + 1
            log.warning("limit/server error %s, waiting %ss: %s", r.status_code, wait, r.text[:300])
            if on_wait:
                await on_wait(wait)
            await asyncio.sleep(wait)
            continue
        if r.status_code >= 400:
            log.error("API error %s: %s", r.status_code, r.text[:1000])
        r.raise_for_status()
        return r
    r.raise_for_status()
    return r


def _version(name: str) -> tuple:
    return tuple(int(x) for x in re.findall(r"\d+", name.split("flash")[0])) or (0,)


async def pick_model(client: httpx.AsyncClient) -> str:
    """يختار أحدث نموذج Gemini Flash متاح لهذا المفتاح."""
    if GEMINI_MODEL:
        return GEMINI_MODEL
    r = await client.get(f"{GEMINI_BASE}/models", params={"pageSize": 1000},
                         headers={"x-goog-api-key": GEMINI_API_KEY})
    r.raise_for_status()
    names = [
        m["name"].removeprefix("models/")
        for m in r.json().get("models", [])
        if "generateContent" in m.get("supportedGenerationMethods", [])
    ]
    bad = ("lite", "image", "tts", "live", "audio", "embedding", "thinking", "exp", "8b", "robotics", "computer")
    flash = [n for n in names if n.startswith("gemini-") and "flash" in n and not any(b in n for b in bad)]
    stable = [n for n in flash if "preview" not in n and "latest" not in n]
    for group in (stable, flash):
        if group:
            return max(group, key=lambda n: (_version(n), -len(n)))
    if "gemini-flash-latest" in names:
        return "gemini-flash-latest"
    raise RuntimeError(f"no Gemini Flash model available: {names[:30]}")


MODEL = {"name": ""}


async def gemini(client, parts: list, on_wait) -> str:
    if not MODEL["name"]:
        MODEL["name"] = await pick_model(client)
        log.info("using model %s", MODEL["name"])
    r = await post_retry(
        client, f"{GEMINI_BASE}/models/{MODEL['name']}:generateContent", on_wait,
        headers={"x-goog-api-key": GEMINI_API_KEY},
        json={"contents": [{"role": "user", "parts": parts}],
              "generationConfig": {"temperature": 0.2}},
    )
    cands = r.json().get("candidates") or []
    if not cands:
        raise RuntimeError(f"empty response: {r.text[:500]}")
    return "".join(p.get("text", "") for p in cands[0].get("content", {}).get("parts", [])
                   if not p.get("thought")).strip()


async def transcribe_part(client, path: Path, on_wait) -> str:
    audio = base64.b64encode(path.read_bytes()).decode()
    return await gemini(client, [
        {"inline_data": {"mime_type": "audio/mp3", "data": audio}},
        {"text": TRANSCRIBE_PROMPT},
    ], on_wait)


async def chat(client, system: str, user: str, on_wait, max_tokens: int = 0) -> str:
    return await gemini(client, [{"text": system + "\n\n---\n\n" + user}], on_wait)


def explain_error(e: Exception) -> str:
    """رسالة مفهومة للمستخدم + تفاصيل قصيرة تساعد على معرفة السبب."""
    if isinstance(e, httpx.HTTPStatusError):
        code, body = e.response.status_code, e.response.text
        if "API_KEY_INVALID" in body or "API key not valid" in body:
            hint = "مفتاح Gemini غير صحيح. أعد نسخه في Railway (GEMINI_API_KEY)."
        elif code == 403:
            hint = "Gemini رفض الطلب (صلاحية أو بلد غير مدعوم)."
        elif code == 404:
            hint = "نموذج Gemini غير موجود."
        elif code == 400 and "location" in body.lower():
            hint = "Gemini غير متاح من موقع السيرفر."
        else:
            hint = "خطأ من خدمة Gemini."
        return f"{hint}\n\nالتفاصيل: {code} {body[:300]}"
    if isinstance(e, RuntimeError) and "ffmpeg" in str(e):
        return f"لم أستطع قراءة الملف. تأكد أنه صوت أو فيديو.\n\nالتفاصيل: {str(e)[:300]}"
    return f"حاول مرة أخرى.\n\nالتفاصيل: {type(e).__name__}: {str(e)[:300]}"


class Status:
    """رسالة واحدة تتحدّث لتُري المستخدم التقدّم."""

    def __init__(self, msg):
        self.msg, self.last = msg, ""

    async def set(self, text: str):
        if text != self.last:
            self.last = text
            try:
                await self.msg.edit(text)
            except Exception:
                pass

    async def waiting(self, seconds: float):
        await self.set(self.last.split("\n⏸")[0] + f"\n⏸ انتظار حد الخدمة المجانية ({int(seconds)} ثانية)...")


# ---------- معالجة الرسائل ----------
def is_media(msg) -> bool:
    if msg.voice or msg.audio or msg.video or msg.video_note:
        return True
    mime = (msg.file.mime_type or "") if msg.file else ""
    return mime.startswith(("audio/", "video/"))


@bot.on(events.NewMessage(pattern=r"^/(start|help)", incoming=True))
async def start(event):
    await event.reply(
        "أهلاً 👋\n"
        "أرسل لي رسالة صوتية أو ملف صوت أو فيديو (حتى 2 غيغا، ولو كان ساعتين أو أكثر).\n\n"
        "سأقوم بـ:\n"
        "1️⃣ تفريغ الكلام إلى نص\n"
        "2️⃣ تدقيقه وتصحيحه وترتيبه في فقرات\n"
        "3️⃣ كتابة ملخص في الأخير\n\n"
        "⏱ التسجيل الطويل (ساعة ونصف) قد يأخذ من 10 إلى 30 دقيقة."
    )
    raise events.StopPropagation


@bot.on(events.NewMessage(incoming=True))
async def on_message(event):
    msg = event.message
    if not is_media(msg):
        if not (msg.text or "").startswith("/"):
            await event.reply("أرسل لي رسالة صوتية أو ملف صوت أو فيديو 🎙")
        return
    if not allowed(event.sender_id):
        await event.reply("عذراً، هذا البوت خاص.")
        return
    if msg.file and msg.file.size and msg.file.size > MAX_FILE_BYTES:
        await event.reply("الملف أكبر من 2 غيغا ❌")
        return

    if job_lock.locked():
        await event.reply("📥 وصل الملف. هناك ملف آخر قيد المعالجة، سأبدأ بملفك بعده مباشرة.")

    async with job_lock:
        status = Status(await event.reply("⏳ جاري تحميل الملف..."))
        try:
            await process(event, status)
        except Exception as e:
            log.exception("job failed")
            await status.set("حدث خطأ ❌\n" + explain_error(e))


async def process(event, status: Status):
    msg = event.message
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        ext = (msg.file.ext if msg.file else None) or ".ogg"
        src = tmp / f"input{ext}"

        async def dl_progress(done, total):
            if total:
                pct = int(done * 100 / total)
                if pct % 10 == 0:
                    await status.set(f"⏳ جاري تحميل الملف... {pct}%")

        await bot.download_media(msg, file=str(src), progress_callback=dl_progress)

        await status.set("✂️ جاري تجهيز الصوت...")
        duration = await audio_duration(src)
        parts = await split_audio(src, tmp)
        if not parts:
            await status.set("لم أجد صوتاً في هذا الملف 🤷")
            return

        async with httpx.AsyncClient(timeout=600) as client:
            # 1) التفريغ
            raw_parts = []
            for i, p in enumerate(parts, 1):
                await status.set(f"🎧 التفريغ: الجزء {i} من {len(parts)}  (المدة الكلية {fmt_duration(duration)})")
                raw_parts.append(await transcribe_part(client, p, status.waiting))
            raw = "\n\n".join(t for t in raw_parts if t)
            if not raw.strip():
                await status.set("لم أسمع أي كلام في هذا الملف 🤷")
                return

            # 2) التدقيق والتصحيح
            pieces = split_text(raw, CORRECT_CHUNK_CHARS)
            corrected = []
            for i, piece in enumerate(pieces, 1):
                await status.set(f"✍️ التدقيق والتصحيح: {i} من {len(pieces)}")
                try:
                    corrected.append(await chat(client, CORRECT_PROMPT, piece, status.waiting))
                except Exception:
                    log.exception("correction failed, keeping raw piece")
                    corrected.append(piece)
            clean = "\n\n".join(corrected)

            # 3) الملخص
            await status.set("📝 جاري كتابة الملخص...")
            if len(clean) <= SUMMARY_CHUNK_CHARS:
                summary = await chat(client, SUMMARY_PROMPT, clean, status.waiting, 2048)
            else:
                notes = []
                chunks = split_text(clean, SUMMARY_CHUNK_CHARS)
                for i, ch in enumerate(chunks, 1):
                    await status.set(f"📝 جاري كتابة الملخص: {i} من {len(chunks)}")
                    notes.append(await chat(client, NOTES_PROMPT, ch, status.waiting, 1500))
                summary = await chat(client, SUMMARY_PROMPT, "\n\n".join(notes), status.waiting, 2048)

    # 4) الإرسال
    header = f"المدة: {fmt_duration(duration)}\n\n"
    full = header + clean + "\n\n" + "═" * 20 + "\n📝 الملخص\n" + "═" * 20 + "\n\n" + summary

    await status.set(f"✅ انتهى! المدة: {fmt_duration(duration)}")
    for i, part in enumerate(split_text("📝 الملخص\n\n" + summary, MSG_LIMIT)):
        await event.reply(part)

    def as_file(text: str, name: str):
        f = io.BytesIO(text.encode("utf-8-sig"))  # utf-8-sig ليظهر العربي صحيحاً في الحاسوب
        f.name = name
        return f

    await bot.send_file(event.chat_id, as_file(full, "النص_المصحح_والملخص.txt"),
                        caption="📄 النص الكامل بعد التصحيح + الملخص في الأخير", reply_to=msg.id)
    await bot.send_file(event.chat_id, as_file(raw, "النص_الخام.txt"),
                        caption="🗂 النص الخام قبل التصحيح (للمراجعة)", reply_to=msg.id)


def main():
    log.info("api_id=%s api_hash length=%s (should be 32) token has ':' = %s gemini key length=%s (about 39)",
             API_ID, len(API_HASH), ":" in BOT_TOKEN, len(GEMINI_API_KEY))
    bot.start(bot_token=BOT_TOKEN)
    log.info("bot started")
    bot.run_until_disconnected()


if __name__ == "__main__":
    main()
