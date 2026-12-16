"""Reading the words of a page that is only a picture of them: a scanned book, or a photo. Tesseract does it, on the device."""
import ctypes
import os
import sys
from itertools import groupby
from pathlib import Path

# A word read off a page is (letters, x, y, width, height, what comes after it: a space, or the end of the line).
DATA = Path(__file__).resolve().parents[1] / "ocr"


def _load():
    """Tesseract itself, or None where the app was made without it."""
    name = "libtesseract.so" if sys.platform == "android" else os.getenv("YAS_TESSERACT")
    if not name:
        return None
    try:
        lib = ctypes.CDLL(name)
    except OSError:
        return None
    handle, text, number = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int
    for function, result, *given in (
            ("Create", handle), ("Init2", number, handle, text, text, number), ("Delete", None, handle),
            ("SetImage", None, handle, text, number, number, number, number), ("SetSourceResolution", None, handle, number),
            ("GetTsvText", handle, handle, number), ("Clear", None, handle)):
        call = getattr(lib, "TessBaseAPI" + function)
        call.restype, call.argtypes = result, given
    lib.TessDeleteText.restype, lib.TessDeleteText.argtypes = None, [handle]
    return lib


class Reader:
    """Everything here runs on a thread of its own: a page takes seconds."""

    LONG = 2200  # pixels along the longer side of a page: about what small print needs
    NEURAL = 1

    def __init__(self):
        self._lib, self._api = _load(), None

    @property
    def possible(self):
        return self._lib is not None

    def read(self, image, scale):
        """The words on a picture, with their boxes divided by `scale`."""
        if self._api is None:
            api = self._lib.TessBaseAPICreate()
            if self._lib.TessBaseAPIInit2(api, os.fsencode(DATA), b"ara+eng", self.NEURAL):
                self._lib.TessBaseAPIDelete(api)
                raise OSError(f"no languages in {DATA}")
            self._api = api
        grey = image.convert("L")
        self._lib.TessBaseAPISetImage(self._api, grey.tobytes(), *grey.size, 1, grey.width)
        self._lib.TessBaseAPISetSourceResolution(self._api, max(70, round(72 * scale)))
        found = self._lib.TessBaseAPIGetTsvText(self._api, 0)
        try:
            return words(ctypes.string_at(found).decode("utf-8", "replace") if found else "", scale)
        finally:
            if found:
                self._lib.TessDeleteText(found)
            self._lib.TessBaseAPIClear(self._api)


def words(table, scale=1):
    """From Tesseract's table: level, page, block, paragraph, line, word, left, top, width, height, how sure, letters."""
    rows = [row.split("\t") for row in table.splitlines()]
    lines = []
    for _, line in groupby((r for r in rows if len(r) > 11 and r[0] == "5" and r[11].strip()), lambda r: r[2:5]):
        line = list(line)
        if sum(float(r[10]) for r in line) < 50 * len(line):
            continue  # specks and parts of drawings, not a line of words
        some = [[r[11].strip(), *(round(int(v) / scale, 1) for v in r[6:10]), " "] for r in line if float(r[10]) >= 20]
        some[-1][5] = "\n"
        lines.append((_around([word[1:5] for word in some]), some))
    return [word for box, line in lines if not any(_dots(box, other) for other, _ in lines) for word in line]


def _around(boxes):
    """(left, top, right, bottom) of them all."""
    return (min(x for x, _, _, _ in boxes), min(y for _, y, _, _ in boxes),
            max(x + w for x, _, w, _ in boxes), max(y + h for _, y, _, h in boxes))


def _dots(line, other):
    """Whether a line is only the dots and hamzas of large letters, read a second time: small, and mostly inside a line of them."""
    (l, t, r, b), (ol, ot, or_, ob) = line, other
    inside = max(0, min(r, or_) - max(l, ol)) * max(0, min(b, ob) - max(t, ot))
    return ob - ot > 2 * (b - t) and inside > (r - l) * (b - t) / 2


def joined(some):
    """The words as one text."""
    return "".join(word[0] + word[5] for word in some).strip()


def places(some, spans):
    """The boxes of these parts of the text, one for each line they run over."""
    boxes, at, starts = [], 0, []
    for word in some:
        starts.append(at)
        at += len(word[0]) + 1
    for start, end in spans:
        fresh = True
        for word, begins in zip(some, starts):
            if begins < end and start < begins + len(word[0]):
                x, y, w, h, after = word[1:]
                if not fresh:
                    a, b, c, d = boxes.pop()
                    x, y, w, h = min(a, x), min(b, y), max(a + c, x + w) - min(a, x), max(b + d, y + h) - min(b, y)
                boxes.append((x, y, w, h))
                fresh = after == "\n"
    return boxes
