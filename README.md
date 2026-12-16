# YAS PDF Studio

برنامج للمدرس على السبورة التفاعلية: يفتح كتاب PDF، يحوّط أي سؤال بالقلم، والسؤال يتفتح على سبورة لوحده يتحل عليها.
شغال كله من غير إنترنت، والملف الأصلي مش بيتلمس.

دليل المدرس: [python/src/guide.pdf](python/src/guide.pdf)، وبيتفتح كمان من جوه البرنامج.

مكتوب ببايثون ([Flet](https://flet.dev))، وسطح الكتابة نفسه قطعة Flutter صغيرة في [python/board](python/board).

## فيه إيه

- **بار أدوات على الجنب:** قلم، ضهر القلم، فسفوري، ممحاة، تحديد، أشكال، «حوّط سؤال»، ليزر. الضغط على أداة بيفتح
  اختياراتها هي بس، والبار بيتسحب لأي ناحية.
- **ضهر القلم وضهر الإيد:** من القايمة، السبورة بتتعلم الفرق بين سنّ القلم وضهره، وتتعلم إيد المدرس عشان يمسح بيها.
  من غير التعريف مفيش مسح بالإيد.
- **هندسة:** 12 شكل، منهم الموازي والعمودي ومنصّف الزاوية ونص الخط، ومسطرة ومنقلة.
- **أدوات الحصة:** مؤقّت، اختيار طالب، آلة حاسبة علمية كاملة ورسم دوال، ستارة، كشّاف، وتسجيل الحصة فيديو.
- **الصفحات:** بحث في الكتاب، قراءة الصفحات المصوّرة (عربي وإنجليزي)، ترتيب الصفحات وإضافة ملفات وصور.
- **الحفظ:** PDF أو صور، مشاركة، طباعة، ونسخة احتياطية من كل الدروس.

## المجلدات

| المكان | فيه إيه |
| --- | --- |
| `python/src` | البرنامج: `lesson` للدرس والملفات، `calculator` للآلة الحاسبة، `ui` للشاشات، `license.py` للتجربة والتفعيل |
| `python/board` | سطح الكتابة (Dart)، وشغل الجهاز نفسه (Java) |
| `python/body` | `make.py` بيرسم جسم الآلة الحاسبة وزرايرها |
| `python/tests` | اختبارات بايثون |
| `python/guide` | دليل المدرس: `guide.html` وصوره، و`make.py` بيطبعه PDF |
| `scripts` | أداة البائع لأكواد التفعيل |

## التشغيل والاختبار

```powershell
cd python
python -m venv .venv
.venv\Scripts\pip install -e board "flet[all]==1.1.4" pypdfium2==5.15.2 pillow==13.0.0
.venv\Scripts\python tests\test_lesson.py
.venv\Scripts\python tests\test_screen.py
.venv\Scripts\python tests\test_calculator.py
.venv\Scripts\python tests\test_license.py
```

اختبارات سطح الكتابة: `flutter test` من جوه `python/board/src/flutter/yas_board`.

## بناء نسخة السبورة

```powershell
python\.venv\Scripts\python python\build_apk.py
```

بيطلّع `YAS-PDF-Studio-<الإصدار>.apk` في المجلد الرئيسي. البناء محتاج مفتاح التوقيع وسر الأكواد القصيرة، ودول مش في المستودع.

### إصدار جديد

1. غيّر الرقم في `python/src/version.py` و`python/pyproject.toml`، وابني.
2. على جيت هاب: Releases، وبعدين Draft a new release، والعلامة `v` وبعدها الرقم (زي `v0.6.0`)، وارفع ملف الـ APK.

البرنامج بيسأل جيت هاب عن آخر إصدار لما يكون فيه نت، ولو لقى رقم أعلى منه بيظهر زرار «فيه نسخة أحدث» في الصفحة الرئيسية.

## التفعيل

تجربة 3 أيام، وبعدها كود لكل جهاز. البائع بيطلّع الكود من رقم الجهاز:

```powershell
node scripts/license-keygen.mjs ABCD-EFGH-JKLM-NPQR
```

## ملفات سرية، ما تترفعش أبدًا

`YAS-LICENSE-PRIVATE-KEY.json`، `license-short-secret.txt`، `yas-release.keystore`، `keystore.properties`،
`activation-log.csv`. كلها متسجلة في `.gitignore`. لو ضاعت، مش هينفع تتعمل أكواد أو تحديثات للأجهزة المتفعّلة.

## الحقوق

جميع الحقوق محفوظة: [LICENSE](LICENSE). المكوّنات الخارجية: [python/THIRD-PARTY.md](python/THIRD-PARTY.md).

النسخة الأولى من البرنامج (ويب وWindows) موجودة في تاريخ المستودع لحد الإصدار `f1c5378`.
