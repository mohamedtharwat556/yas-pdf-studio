"""Reading and writing PDF files. PDFium is not thread-safe, so everything here runs on the Engine's one thread."""
from __future__ import annotations

import asyncio
import contextlib
import ctypes
import io
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor
from itertools import groupby

from PIL import Image, ImageDraw, ImageOps

from lesson.ink import Stroke, floats
from lesson.order import ARABIC, Letter, read_order
from lesson.read import joined, places
from lesson.search import spans


def _load_pdfium():
    """Android keeps libpdfium.so inside the APK, where it opens by name; pypdfium2 looks for a file beside itself."""
    name, exists, cdll = "libpdfium.so", pathlib.Path.exists, ctypes.CDLL
    if sys.platform == "android":
        pathlib.Path.exists = lambda self, **kw: self.name == name or exists(self, **kw)
        ctypes.CDLL = lambda path, *a, **kw: cdll(name if str(path).endswith(name) else path, *a, **kw)
    try:
        import pypdfium2
        import pypdfium2.raw
    finally:
        pathlib.Path.exists, ctypes.CDLL = exists, cdll
    return pypdfium2, pypdfium2.raw


pdfium, raw = _load_pdfium()


class OpenError(Exception):
    """The file is not a PDF this program can read."""


class Engine:
    """One thread for all slow work of a kind, so the screen never waits and jobs never overlap."""

    def __init__(self):
        self._thread = ThreadPoolExecutor(max_workers=1)

    async def run(self, job, *args):
        return await asyncio.get_running_loop().run_in_executor(self._thread, job, *args)


def jpeg(image) -> bytes:
    out = io.BytesIO()
    image.save(out, "JPEG", quality=90)
    return out.getvalue()


class PdfFile:
    STRAY, PAD, FINE = 40, 6, 2  # points a circle may miss by, points left around a question, pixels looked at per point

    def __init__(self, data: bytes):
        self.data, self._texts, self._places = data, {}, {}
        self.read = {}  # the words of scanned pages, by page: see lesson/read.py
        try:
            self._pdf = pdfium.PdfDocument(data)
            self.sizes = [self._pdf.get_page_size(i) for i in range(len(self._pdf))]
        except pdfium.PdfiumError as error:
            raise OpenError from error
        if not self.sizes:
            raise OpenError

    def turn(self, index, quarters):
        """Turns a page to the right, in this copy of the file only."""
        page = self._pdf[index]
        try:
            page.set_rotation((page.get_rotation() + 90 * quarters) % 360)
        finally:
            page.close()
        self.sizes[index] = self._pdf.get_page_size(index)

    def close(self):
        """Called on the Engine: left to the garbage collector it could close while another file is being drawn."""
        self._pdf.close()

    def picture(self, index, width_px) -> Image.Image:
        return self.crop(index, (0, 0, *self.sizes[index]), width_px / self.sizes[index][0])

    def crop(self, index, box, scale) -> Image.Image:
        """Part of a page, given as (x, y, width, height) from its top left."""
        w, h = self.sizes[index]
        x, y, bw, bh = box
        page = self._pdf[index]
        try:
            return page.render(scale=scale, crop=(x, h - y - bh, w - x - bw, y)).to_pil().convert("RGB")
        finally:
            page.close()

    def find(self, index, query):
        """The places these words are printed on a page, as (x, y, width, height), one for each line they run over."""
        found = spans(self.text(index), query)
        if not found or not self.typed(index):
            return places(self.read.get(index, ()), found)
        page = self._pdf[index]
        try:
            text = page.get_textpage()
            try:
                boxes = []
                for start, end in found:
                    lines = []
                    for left, top, right, bottom in self._rects(text, self._places[index], start, end):
                        (x1, y1), (x2, y2) = _from_page(page, left, top), _from_page(page, right, bottom)
                        x1, y1, x2, y2 = min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)
                        # Arabic letters often come one by one. Those on one line make one box.
                        if lines and lines[-1][1] < y2 and y1 < lines[-1][3]:
                            a, b, c, d = lines.pop()
                            x1, y1, x2, y2 = min(a, x1), min(b, y1), max(c, x2), max(d, y2)
                        lines.append((x1, y1, x2, y2))
                    boxes += [(x1, y1, x2 - x1, y2 - y1) for x1, y1, x2, y2 in lines]
                return boxes
            finally:
                text.close()
        finally:
            page.close()

    def typed(self, index):
        """Whether the words of a page are in the file, or only a picture of them."""
        if index not in self._texts:
            page = self._pdf[index]
            try:
                text = page.get_textpage()
                try:
                    self._texts[index], self._places[index] = self._letters(text, page.get_rotation())
                finally:
                    text.close()
            finally:
                page.close()
        return bool(self._texts[index].strip())

    def known(self, index):
        """Whether the words of a page can be looked through, if it has any."""
        return self.typed(index) or index in self.read

    def text(self, index):
        """The words of a page, as they are in the file or else as they were read off it. Nothing if it was not read yet."""
        return self._texts[index] if self.typed(index) else joined(self.read.get(index, ()))

    @staticmethod
    def _rects(page, order, start, end):
        """Where this part of the text is printed. In the PDF it may be in more than one piece."""
        at = range(start, end) if order is None else sorted(order[start:end])
        edges = [ctypes.c_double() for _ in range(4)]
        for _, piece in groupby(enumerate(at), lambda pair: pair[1] - pair[0]):
            piece = [i for _, i in piece]
            for i in range(raw.FPDFText_CountRects(page, piece[0], len(piece))):
                raw.FPDFText_GetRect(page, i, *edges)
                yield tuple(e.value for e in edges)

    @staticmethod
    def _letters(page, rotation):
        """The text of a page as it is read, and the place of each of its letters in the PDF: None when they are in order."""
        text = page.get_text_range()
        if not ARABIC.search(text):
            return text, None
        edges = [ctypes.c_double() for _ in range(4)]
        letters = []
        for i in range(raw.FPDFText_CountChars(page)):
            code = raw.FPDFText_GetUnicode(page, i)
            if 0 < code < 0xD800 or 0xE000 <= code < 0xFFFE:
                raw.FPDFText_GetCharBox(page, i, *edges)
                l, r, b, t = (e.value for e in edges)
                left, right, high = {0: (l, r, t - b), 90: (b, t, r - l), 180: (-r, -l, t - b), 270: (-t, -b, r - l)}[rotation]
                letters.append(Letter(chr(code), left, right, high, i))
        letters = read_order(letters)
        return "".join(one.text for one in letters), [one.at for one in letters]

    def tidy(self, index, box):
        """The question a rough circle meant: no line or word cut in half, and no empty edges."""
        x, y, w, h = box
        pw, ph = self.sizes[index]
        left, top = max(0, x - self.STRAY), max(0, y - self.STRAY)
        area = left, top, min(pw, x + w + self.STRAY) - left, min(ph, y + h + self.STRAY) - top
        grey = self.crop(index, area, self.FINE).convert("L")
        paper = max(range(256), key=grey.histogram().__getitem__)
        print_ = grey.point(lambda v: 255 if abs(v - paper) > 40 else 0)
        wide, high = print_.size

        def px(points):
            return round(points * self.FINE)

        def marks(x1, y1, x2, y2):
            """Which columns and which rows of this part have print in them."""
            return print_.crop((x1, y1, x2, y2)).getprojection()

        before, after = px(x - left), min(wide, px(x + w - left))
        rows = marks(before, 0, after, high)[1]
        up, down = (_blank(rows, min(high, px(v - top)), (-1, 1), 1, px(12)) for v in (y, y + h))
        if up >= down:
            return box
        # A circle that runs through a word meant the whole word. Letters have gaps too, so only a wide one ends it.
        columns = marks(0, up, wide, down)[0]
        before = _blank(columns, before, (-1,), px(4), px(self.STRAY))
        after = _blank(columns, after, (1,), px(4), px(self.STRAY))
        found = print_.crop((before, up, after, down)).getbbox()
        if not found:
            return box
        rows = marks(before, 0, after, high)[1]
        x1, x2 = _ease(columns, before + found[0], -1, px(self.PAD)), _ease(columns, before + found[2], 1, px(self.PAD))
        y1, y2 = _ease(rows, up + found[1], -1, px(self.PAD)), _ease(rows, up + found[3], 1, px(self.PAD))
        return left + x1 / self.FINE, top + y1 / self.FINE, (x2 - x1) / self.FINE, (y2 - y1) / self.FINE


def _blank(marks, at, ways, gap, reach):
    """The nearest place to `at`, going these ways, with `gap` blank steps beside it; `at` itself if there is none."""
    for d in range(reach + 1):
        for way in ways:
            spot = at + d * way
            beside = marks[max(0, spot - gap):max(0, spot)] if way > 0 else marks[max(0, spot):max(0, spot + gap)]
            if len(beside) == gap and not any(beside):
                return spot
    return at


def _ease(marks, at, way, pad):
    """Moves an edge outwards by up to `pad` blank steps, stopping short of other print."""
    for _ in range(pad):
        step = at if way > 0 else at - 1
        if not 0 <= step < len(marks) or marks[step]:
            break
        at += way
    return at


class PdfWriter:
    """The lesson as a PDF: the book's pages untouched, with the ink added as real lines rather than a picture."""

    def __init__(self, source: bytes | None = None):
        self._pdf = pdfium.PdfDocument(source) if source else pdfium.PdfDocument.new()

    def gather(self, pages):
        """Pages of one or more files in this order: (PdfFile, number) each."""
        taken, rest, first = [], [], pages[0][0] if pages else None
        for at, page in enumerate(pages):
            # Pages taken together keep one copy of their fonts and pictures, so as many as can be are. A page that comes
            # twice is taken again by itself, or what is drawn on one would show on the other.
            if page[0] is first and page not in taken:
                taken.append(page)
            elif rest and rest[-1][0] + len(rest[-1][1]) == at and rest[-1][1][0][0] is page[0] and page not in rest[-1][1]:
                rest[-1][1].append(page)
            else:
                rest.append((at, [page]))
        for at, some in [(0, taken), *rest] if pages else ():
            self._pdf.import_pages(some[0][0]._pdf, [number for _, number in some], at)

    def add_page(self, index, size):
        self._pdf.new_page(*size, index=index).close()

    def draw(self, index, strokes, pictures=()):
        with self._page(index) as page:
            to_page = _mapper(page)
            for image, (x, y, w, h) in pictures:
                # The corners say how it lies, which on a turned page is not how it is stored.
                (ex, ey), (bx, by), (dx, dy) = to_page(x, y + h), to_page(x + w, y + h), to_page(x, y)
                obj = pdfium.PdfImage.new(self._pdf)
                if image.has_transparency_data:
                    obj.set_bitmap(pdfium.PdfBitmap.from_pil(image.convert("RGBA")))
                else:
                    obj.load_jpeg(io.BytesIO(jpeg(image.convert("RGB"))), inline=True)
                obj.set_matrix(pdfium.PdfMatrix(bx - ex, by - ey, dx - ex, dy - ey, ex, ey))
                page.insert_obj(obj)
            for stroke in strokes:
                raw.FPDFPage_InsertObject(page, _path(stroke, to_page))

    def print(self, index, lines, labels, height):
        """The lines of the paper, and the numbers on them in a font every PDF reader has."""
        with self._page(index) as page:
            to_page = _mapper(page)
            for x1, y1, x2, y2, argb, width in lines:
                stroke = Stroke(0, argb, width, floats([(x1, y1), (x2, y2)]), True)
                raw.FPDFPage_InsertObject(page, _path(stroke, to_page))
            for x, y, text in labels:
                obj = raw.FPDFPageObj_NewTextObj(self._pdf, b"Helvetica", height)
                raw.FPDFText_SetText(obj, wide(text))
                left, bottom = to_page(x - len(text) * height * 0.27, y + height * 0.36)
                raw.FPDFPageObj_Transform(obj, 1, 0, 0, 1, left, bottom)
                raw.FPDFPageObj_SetFillColor(obj, 0x5B, 0x6F, 0x86, 255)
                raw.FPDFPage_InsertObject(page, obj)

    @contextlib.contextmanager
    def _page(self, index):
        page = self._pdf[index]
        try:
            yield page
            raw.FPDFPage_GenerateContent(page)
        finally:
            page.close()

    def finish(self) -> bytes:
        out = io.BytesIO()
        self._pdf.save(out)
        self._pdf.close()
        return out.getvalue()


def wide(text):
    """A string as PDFium takes it."""
    return ctypes.cast(ctypes.create_string_buffer((text + "\0").encode("utf-16-le")), raw.FPDF_WIDESTRING)


def _mapper(page):
    """From sheet points to the page's own space, which rotated and cropped pages keep differently."""
    grid = 100
    size = round(page.get_width() * grid), round(page.get_height() * grid)

    def to_page(x, y):
        px, py = ctypes.c_double(), ctypes.c_double()
        raw.FPDF_DeviceToPage(page, 0, 0, *size, 0, round(x * grid), round(y * grid), px, py)
        return px.value, py.value

    return to_page


def _from_page(page, x, y):
    """The other way round: from the page's own space to sheet points."""
    grid = 100
    size = round(page.get_width() * grid), round(page.get_height() * grid)
    px, py = ctypes.c_int(), ctypes.c_int()
    raw.FPDF_PageToDevice(page, 0, 0, *size, 0, x, y, px, py)
    return px.value / grid, py.value / grid


def _path(stroke, to_page):
    """The same curve the writing surface paints: see strokePath in the yas_board package."""
    points = [to_page(*p) for p in stroke.pairs]
    path = raw.FPDFPageObj_CreateNewPath(*points[0])
    at = points[0]
    if not stroke.sharp:
        for (cx, cy), (nx, ny) in zip(points[1:], points[2:]):
            ex, ey = (cx + nx) / 2, (cy + ny) / 2
            third = lambda a, c: a + (c - a) * 2 / 3
            raw.FPDFPath_BezierTo(path, third(at[0], cx), third(at[1], cy), third(ex, cx), third(ey, cy), ex, ey)
            at = ex, ey
    for x, y in points[1:] if stroke.sharp else [points[-1] if len(points) > 1 else (at[0] + 0.05, at[1])]:
        raw.FPDFPath_LineTo(path, x, y)
    argb = stroke.argb
    raw.FPDFPageObj_SetStrokeColor(path, argb >> 16 & 255, argb >> 8 & 255, argb & 255, argb >> 24)
    raw.FPDFPageObj_SetStrokeWidth(path, stroke.width)
    raw.FPDFPageObj_SetLineCap(path, raw.FPDF_LINECAP_ROUND)
    raw.FPDFPageObj_SetLineJoin(path, raw.FPDF_LINEJOIN_ROUND)
    raw.FPDFPath_SetDrawMode(path, raw.FPDF_FILLMODE_NONE, True)
    return path


def bound(photo: bytes) -> bytes:
    """A photo as a PDF of one page, as wide as paper. Raises OSError if it is not a photo."""
    image = upright(photo)
    size = 595, 595 * image.height / image.width
    writer = PdfWriter()
    writer.add_page(0, size)
    writer.draw(0, (), [(image, (0, 0, *size))])
    return writer.finish()


def upright(photo: bytes) -> Image.Image:
    """A photo the way it was held, and no larger than a board can show."""
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(photo)))
    image.thumbnail((2400, 2400))
    return image


def framed(image) -> Image.Image:
    ImageDraw.Draw(image).rectangle((0, 0, image.width - 1, image.height - 1), outline="#c9d4e0", width=2)
    return image
