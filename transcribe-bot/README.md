# بوت تفريغ الصوت (تيليجرام)

ترسل له رسالة صوتية أو ملف صوت أو فيديو ← يرجع لك الكلام مكتوباً.
يفهم العربية والدارجة والفرنسية والإنجليزية وأغلب اللغات.

## 1) أنشئ البوت في تيليجرام
1. افتح تيليجرام وابحث عن **@BotFather**
2. أرسل `/newbot` واختر اسماً للبوت
3. سيعطيك **توكن** (رمز طويل) ← احتفظ به

## 2) خذ مفتاح Groq (مجاني)
1. ادخل إلى console.groq.com وسجّل بحساب Google
2. من قائمة **API Keys** اضغط **Create API Key**
3. انسخ المفتاح

## 3) شغّل البوت
على أي حاسوب أو سيرفر فيه Python 3.10 أو أحدث:

```bash
pip install -r requirements.txt
export TELEGRAM_TOKEN="التوكن"
export GROQ_API_KEY="المفتاح"
python bot.py
```

أو بـ Docker:
```bash
docker build -t transcribe-bot .
docker run -d --restart=always -e TELEGRAM_TOKEN="..." -e GROQ_API_KEY="..." transcribe-bot
```

ليعمل البوت 24/24 بدون حاسوبك: ارفعه على خدمة مثل Railway أو Render أو Fly.io وضع المتغيرين في إعداداتها.

## ملاحظات
- أقصى حجم للملف: 20 ميغا (حد تيليجرام).
- لجعل البوت لك وحدك: ضع رقم حسابك في `ALLOWED_USERS` (تعرفه من البوت @userinfobot).
- لا تنشر التوكن ولا المفتاح لأي أحد.
