# -*- coding: utf-8 -*-
"""
استوديو الصوت المجاني
- تحويل الكتابة إلى صوت (عربي وغيره)
- استنساخ الصوت من مقطع قصير (5 إلى 15 ثانية)

يعمل على جهازك بدون اشتراك، باستعمال النموذج المفتوح Chatterbox (رخصة MIT).
التشغيل:  python app.py          (على الجهاز)
          python app.py --share  (على Google Colab، يعطيك رابطاً)
"""
import argparse
import os
import re
import shutil
import time

import numpy as np
import soundfile as sf
import gradio as gr

import tempfile

# مكان حفظ الأصوات والنتائج (في Colab نجعله داخل Google Drive حتى لا تضيع)
BASE = os.environ.get("VOICE_STUDIO_DIR") or os.path.dirname(os.path.abspath(__file__))
VOICES_DIR = os.path.join(BASE, "voices")    # الأصوات المحفوظة
OUTPUT_DIR = os.path.join(BASE, "outputs")   # الملفات الصوتية الناتجة
os.makedirs(VOICES_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)

LANGS = {
    "العربية": "ar",
    "الفرنسية": "fr",
    "الإنجليزية": "en",
    "التركية": "tr",
    "الإسبانية": "es",
    "الألمانية": "de",
}
DEFAULT_VOICE = "الصوت الافتراضي (بدون استنساخ)"
MAX_SAMPLE_SECONDS = 180  # أطول مقطع استنساخ مقبول (3 دقائق)
MAX_CHARS = 220          # طول كل جزء يُرسل للنموذج دفعة واحدة
PAUSE_SECONDS = 0.30     # سكتة قصيرة بين الجمل

_model = None
FAKE = os.environ.get("VOICE_STUDIO_FAKE") == "1"   # للتجربة فقط بدون نموذج


def get_model():
    """تحميل النموذج مرة واحدة فقط (أول مرة تأخذ وقتاً لأنه يُنزّل من الإنترنت)."""
    global _model
    if _model is None:
        import torch
        from chatterbox.mtl_tts import ChatterboxMultilingualTTS

        device = "cuda" if torch.cuda.is_available() else "cpu"
        print(f"[استوديو الصوت] تحميل النموذج على: {device}")
        _model = ChatterboxMultilingualTTS.from_pretrained(device=device)
    return _model


def split_text(text):
    """تقسيم النص الطويل إلى جمل قصيرة حتى يبقى النطق واضحاً."""
    text = re.sub(r"[ \t]+", " ", text.strip())
    parts = re.split(r"(?<=[\.\!\?؟!،,؛;:\n])\s*", text)
    chunks, cur = [], ""
    for p in parts:
        p = p.strip()
        if not p:
            continue
        while len(p) > MAX_CHARS:                     # جملة طويلة جداً: نقطعها عند مسافة
            cut = p.rfind(" ", 0, MAX_CHARS)
            cut = cut if cut > 0 else MAX_CHARS
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(p[:cut].strip())
            p = p[cut:].strip()
        if len(cur) + len(p) + 1 <= MAX_CHARS:
            cur = (cur + " " + p).strip()
        else:
            if cur:
                chunks.append(cur)
            cur = p
    if cur:
        chunks.append(cur)
    return chunks


def clean_sample(src):
    """تنظيف مقطع الاستنساخ مهما كان طوله:
    - يحذف السكتات والفراغات بين الكلام
    - يوحّد مستوى الصوت
    - يقبل حتى 3 دقائق: كل المقطع يُستعمل لبصمة الصوت، وأوله لنبرة الكلام
    """
    import librosa

    wav, sr = librosa.load(src, sr=24000, mono=True)
    if wav.size == 0:
        raise gr.Error("المقطع الصوتي فارغ.")
    pieces = [wav[a:b] for a, b in librosa.effects.split(wav, top_db=35)
              if (b - a) > sr * 0.15]                  # تجاهل الأصوات القصيرة جداً (نقرات)
    if not pieces:
        raise gr.Error("لم أجد كلاماً واضحاً في المقطع.")
    gap = np.zeros(int(sr * 0.12), dtype=np.float32)
    out = []
    for p in pieces:
        out += [p, gap]
    wav = np.concatenate(out)[: sr * MAX_SAMPLE_SECONDS]
    seconds = len(wav) / sr
    if seconds < 4:
        raise gr.Error(f"الكلام في المقطع {seconds:.0f} ثوانٍ فقط. سجّل 10 ثوانٍ على الأقل.")
    wav = wav / (np.max(np.abs(wav)) + 1e-9) * 0.9
    dst = os.path.join(tempfile.gettempdir(), "sample_%d.wav" % int(time.time() * 1000))
    sf.write(dst, wav.astype(np.float32), sr)
    return dst, seconds


def list_voices():
    names = sorted(
        os.path.splitext(f)[0]
        for f in os.listdir(VOICES_DIR)
        if f.lower().endswith((".wav", ".mp3", ".m4a", ".ogg", ".flac"))
    )
    return [DEFAULT_VOICE] + names


def voice_path(name):
    if not name or name == DEFAULT_VOICE:
        return None
    for f in os.listdir(VOICES_DIR):
        if os.path.splitext(f)[0] == name:
            return os.path.join(VOICES_DIR, f)
    return None


def save_voice(sample, name):
    name = (name or "").strip()
    if not sample:
        raise gr.Error("ارفع مقطعاً صوتياً أو سجّل صوتك أولاً.")
    if not name:
        raise gr.Error("اكتب اسماً للصوت.")
    name = re.sub(r'[\\/:*?"<>|]', "", name)
    cleaned, seconds = clean_sample(sample)
    for f in os.listdir(VOICES_DIR):                  # استبدال صوت بنفس الاسم
        if os.path.splitext(f)[0] == name:
            os.remove(os.path.join(VOICES_DIR, f))
    shutil.move(cleaned, os.path.join(VOICES_DIR, name + ".wav"))
    gr.Info(f"تم حفظ الصوت «{name}» ✅ ({seconds:.0f} ثانية من الكلام الصافي)")
    return gr.update(choices=list_voices(), value=name)


def delete_voice(name):
    path = voice_path(name)
    if path:
        os.remove(path)
        gr.Info(f"تم حذف الصوت «{name}»")
    return gr.update(choices=list_voices(), value=DEFAULT_VOICE)


def generate(text, lang_name, voice_name, sample, emotion, pace, progress=gr.Progress()):
    text = (text or "").strip()
    if not text:
        raise gr.Error("اكتب النص الذي تريد تحويله إلى صوت.")

    # الأولوية: المقطع المرفوع الآن، ثم الصوت المحفوظ، ثم الصوت الافتراضي
    ref = clean_sample(sample)[0] if sample else voice_path(voice_name)
    lang = LANGS.get(lang_name, "ar")
    chunks = split_text(text)

    if FAKE:
        sr = 24000
        pieces = [np.zeros(int(sr * 0.5), dtype=np.float32) for _ in chunks]
    else:
        model = get_model()
        sr = model.sr
        pieces = []
        for i, chunk in enumerate(chunks):
            progress((i, len(chunks)), desc=f"جاري توليد الجزء {i + 1} من {len(chunks)}")
            wav = model.generate(
                chunk,
                language_id=lang,
                audio_prompt_path=ref if i == 0 else None,   # نجهّز الصوت مرة واحدة
                exaggeration=emotion,
                cfg_weight=pace,
            )
            pieces.append(wav.squeeze(0).cpu().numpy().astype(np.float32))

    pause = np.zeros(int(sr * PAUSE_SECONDS), dtype=np.float32)
    out = []
    for i, p in enumerate(pieces):
        out.append(p)
        if i < len(pieces) - 1:
            out.append(pause)
    audio = np.concatenate(out)

    peak = float(np.max(np.abs(audio))) if audio.size else 0
    if peak > 0.99:                                     # منع التشويش
        audio = audio / peak * 0.95

    path = os.path.join(OUTPUT_DIR, time.strftime("voice_%Y%m%d_%H%M%S.wav"))
    sf.write(path, audio, sr)
    return path, path


CSS = """
.gradio-container { direction: rtl; font-family: 'Tajawal', 'Cairo', Tahoma, sans-serif; }
textarea, input { direction: rtl; text-align: right; }
#title { text-align: center; }
"""


def build_ui():
    with gr.Blocks(title="استوديو الصوت المجاني") as demo:
        gr.Markdown(
            "# 🎙️ استوديو الصوت المجاني\n"
            "اكتب النص ← اختر الصوت ← اضغط **توليد الصوت**. "
            "لاستنساخ صوت: ارفع أو سجّل مقطعاً واضحاً بدون موسيقى، **من 10 ثوانٍ إلى 3 دقائق** "
            "(كلما كان أطول وأوضح كان الاستنساخ أفضل). طول الصوت الناتج غير محدود.",
            elem_id="title",
        )
        with gr.Row():
            with gr.Column(scale=3):
                text = gr.Textbox(
                    label="النص",
                    lines=10,
                    placeholder="اكتب هنا الكلام الذي تريده بصوت... (يُفضّل كتابة التشكيل للكلمات الصعبة)",
                )
                lang = gr.Dropdown(list(LANGS.keys()), value="العربية", label="لغة النص")
                with gr.Accordion("إعدادات النطق", open=False):
                    emotion = gr.Slider(0.25, 1.5, value=0.5, step=0.05,
                                        label="الحماس والتعبير (أعلى = أكثر حيوية)")
                    pace = gr.Slider(0.0, 1.0, value=0.5, step=0.05,
                                     label="الهدوء والوضوح (أقل = أسرع وأكثر حرية)")
                btn = gr.Button("🔊 توليد الصوت", variant="primary", size="lg")
                result = gr.Audio(label="النتيجة", type="filepath")
                download = gr.File(label="تحميل الملف")

            with gr.Column(scale=2):
                gr.Markdown("### 🧬 الصوت المستعمل")
                voice = gr.Dropdown(list_voices(), value=DEFAULT_VOICE, label="الأصوات المحفوظة")
                del_btn = gr.Button("🗑️ حذف الصوت المختار", size="sm")
                gr.Markdown("### ➕ صوت جديد (استنساخ)")
                sample = gr.Audio(
                    label="ارفع مقطعاً أو سجّل صوتك (من 10 ثوانٍ إلى 3 دقائق)",
                    sources=["upload", "microphone"],
                    type="filepath",
                )
                name = gr.Textbox(label="اسم الصوت للحفظ", placeholder="مثال: صوتي")
                save_btn = gr.Button("💾 حفظ هذا الصوت")
                gr.Markdown(
                    "💡 البرنامج يحذف السكتات تلقائياً. ابدأ المقطع بأوضح كلامك، "
                    "لأن أول 10 ثوانٍ تحدد طريقة النطق.\n\n"
                    "⚠️ استنسخ صوتك أنت فقط، أو صوت شخص أذن لك بذلك."
                )

        btn.click(generate, [text, lang, voice, sample, emotion, pace], [result, download])
        save_btn.click(save_voice, [sample, name], voice)
        del_btn.click(delete_voice, voice, voice)
    return demo


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--share", action="store_true", help="رابط عام (لـ Google Colab)")
    ap.add_argument("--port", type=int, default=7860)
    args = ap.parse_args()
    build_ui().queue().launch(
        share=args.share,
        server_port=args.port,
        inbrowser=not args.share,
        css=CSS,
    )
