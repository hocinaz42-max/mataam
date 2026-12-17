"""بوت تيليجرام يحوّل الرسائل الصوتية والملفات الصوتية والفيديو إلى نص.

يستعمل خدمة Groq (نموذج Whisper large-v3) لأنها مجانية وسريعة
وتفهم العربية والدارجة والفرنسية والإنجليزية وأغلب اللغات.
"""

import io
import logging
import os

import httpx
from telegram import Update
from telegram.constants import ChatAction
from telegram.ext import Application, CommandHandler, ContextTypes, MessageHandler, filters

TELEGRAM_TOKEN = os.environ["TELEGRAM_TOKEN"]
GROQ_API_KEY = os.environ["GROQ_API_KEY"]
# اختياري: أرقام حسابات تيليجرام المسموح لها فقط، مفصولة بفاصلة. فارغ = الجميع.
ALLOWED_USERS = {int(x) for x in os.environ.get("ALLOWED_USERS", "").split(",") if x.strip()}

GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MODEL = os.environ.get("WHISPER_MODEL", "whisper-large-v3")
TG_MAX_BYTES = 20 * 1024 * 1024  # تيليجرام لا يسمح للبوت بتحميل أكبر من 20 ميغا
MSG_LIMIT = 4000

logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", level=logging.INFO)
log = logging.getLogger("transcribe-bot")


def allowed(update: Update) -> bool:
    return not ALLOWED_USERS or (update.effective_user and update.effective_user.id in ALLOWED_USERS)


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await update.message.reply_text(
        "أهلاً 👋\n"
        "أرسل لي رسالة صوتية أو ملف صوت أو فيديو، وأرجع لك الكلام مكتوباً.\n"
        "أفهم العربية والدارجة والفرنسية والإنجليزية وغيرها.\n"
        "الحد الأقصى لحجم الملف: 20 ميغا."
    )


async def transcribe(data: bytes, filename: str) -> str:
    async with httpx.AsyncClient(timeout=300) as client:
        r = await client.post(
            GROQ_URL,
            headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
            data={"model": MODEL, "response_format": "text"},
            files={"file": (filename, data)},
        )
    r.raise_for_status()
    return r.text.strip()


async def handle_media(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    msg = update.message
    if not allowed(update):
        await msg.reply_text("عذراً، هذا البوت خاص.")
        return

    media = msg.voice or msg.audio or msg.video or msg.video_note or msg.document
    if media is None:
        return
    if media.file_size and media.file_size > TG_MAX_BYTES:
        await msg.reply_text("الملف كبير جداً ❌ الحد الأقصى 20 ميغا. قصّه أو اضغطه وأعد الإرسال.")
        return

    # اسم الملف مهم لأن الخدمة تعرف نوعه من الامتداد
    if msg.voice:
        filename = "voice.ogg"
    elif msg.video_note:
        filename = "video_note.mp4"
    else:
        filename = getattr(media, "file_name", None) or "audio.mp4"

    status = await msg.reply_text("⏳ جاري التفريغ...")
    await context.bot.send_chat_action(msg.chat_id, ChatAction.TYPING)

    try:
        tg_file = await media.get_file()
        data = bytes(await tg_file.download_as_bytearray())
        text = await transcribe(data, filename)
    except httpx.HTTPStatusError as e:
        log.error("Groq error %s: %s", e.response.status_code, e.response.text)
        await status.edit_text("حدث خطأ في خدمة التفريغ ❌ حاول مرة أخرى بعد قليل.")
        return
    except Exception:
        log.exception("transcription failed")
        await status.edit_text("حدث خطأ ❌ تأكد أن الملف صوت أو فيديو وحاول مرة أخرى.")
        return

    if not text:
        await status.edit_text("لم أسمع أي كلام في هذا الملف 🤷")
        return

    if len(text) <= MSG_LIMIT:
        await status.edit_text(text)
    else:
        # النص طويل: نرسله مقسّماً + ملف نصي كامل
        await status.delete()
        for i in range(0, len(text), MSG_LIMIT):
            await msg.reply_text(text[i : i + MSG_LIMIT])
        doc = io.BytesIO(text.encode("utf-8"))
        doc.name = "transcript.txt"
        await msg.reply_document(doc, caption="📄 النص الكامل في ملف")


def main() -> None:
    app = Application.builder().token(TELEGRAM_TOKEN).build()
    app.add_handler(CommandHandler(["start", "help"], start))
    media_filter = (
        filters.VOICE
        | filters.AUDIO
        | filters.VIDEO
        | filters.VIDEO_NOTE
        | filters.Document.AUDIO
        | filters.Document.VIDEO
    )
    app.add_handler(MessageHandler(media_filter, handle_media))
    log.info("bot started")
    app.run_polling()


if __name__ == "__main__":
    main()
