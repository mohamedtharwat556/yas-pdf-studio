# Parts made by others

Reading scanned pages uses these libraries, as built by [Tesseract4Android](https://github.com/adaptech-cz/Tesseract4Android) 4.9.0
(`cz.adaptech.tesseract4android:tesseract4android:4.9.0`, SHA-256 of the AAR below). They are in
`board/src/flutter/yas_board/android/src/main/jniLibs`.

| Part | License |
| --- | --- |
| Tesseract OCR 5, Tesseract4Android | Apache License 2.0 |
| Leptonica | BSD 2-Clause |
| libjpeg | Independent JPEG Group |
| libpng | PNG Reference Library License |
| `src/ocr/*.traineddata` (tessdata 4.0.0, integer) | Apache License 2.0 |

`libjpeg.so` is renamed to `libjpgt.so`, and the two libraries that ask for it ask for that name, because Pillow brings another
`libjpeg.so` into the same app. Nothing else in them is changed.

AAR SHA-256: `bce5d6413a1a5ae3d7240033fbbc851ba3217d0a08d9769400e17a077f42cb2a`
