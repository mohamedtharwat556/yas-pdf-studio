import io
import math
import sys
import tempfile
import time
import unicodedata
import unittest
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from lesson import backup  # noqa: E402
from lesson.calc import CalcError, evaluate, fraction, parse, show  # noqa: E402
from lesson.ink import Ink, Stroke, floats, pack, unpack  # noqa: E402
from lesson.library import Library  # noqa: E402
from lesson.order import Letter, read_order  # noqa: E402
from lesson.pdf import OpenError, PdfFile, pdfium, wide  # noqa: E402
from lesson.plot import axes, curve  # noqa: E402
from lesson.read import joined, words  # noqa: E402
from lesson.search import spans  # noqa: E402
from lesson.shapes import angle, arc, recognise  # noqa: E402
from lesson.sheets import BlankSheet, Lesson, QuestionBoard  # noqa: E402
from lesson.things import Thing, Way  # noqa: E402

FILES = ROOT.parent / "test-files"
RED = 0xFFFF0000


def stroke(id_, *points, argb=RED, width=10, sharp=False):
    return Stroke(id_, argb, width, floats(points), sharp)


def pdf(width=400, height=300, rotation=0):
    doc = pdfium.PdfDocument.new()
    doc.new_page(width, height).set_rotation(rotation)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def png(image):
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


def photo(size):
    """Green on the left, yellow on the right."""
    image = Image.new("RGB", size, (0, 255, 0))
    image.paste((255, 255, 0), (size[0] // 2, 0, *size))
    return png(image)


def look(data, page=0):
    return pdfium.PdfDocument(data)[page].render(scale=1).to_pil().convert("RGB")


class InkTest(unittest.TestCase):
    def test_pack_round_trip(self):
        strokes = [stroke(1, (1.5, 2), (3, 4)), stroke(7, (5, 6), argb=0x59F9A825, sharp=True)]
        self.assertEqual(unpack(pack(strokes)), strokes)
        with self.assertRaises(ValueError):
            unpack(pack(strokes)[:-3])

    def test_undo_redo_and_eraser_order(self):
        ink = Ink()
        a, b, c = stroke(1, (0, 0)), stroke(2, (1, 1)), stroke(3, (2, 2))
        for s in (a, b, c):
            ink.add(s)
        left, right = stroke(4, (1, 0)), stroke(5, (1, 2))
        ink.replace({2: [left, right], 3: []})
        self.assertEqual([s.id for s in ink.strokes], [1, 4, 5])
        ink.undo()
        self.assertEqual([s.id for s in ink.strokes], [1, 2, 3])
        ink.redo()
        self.assertEqual([s.id for s in ink.strokes], [1, 4, 5])
        ink.undo()
        ink.add(a)
        self.assertFalse(ink.can_redo)


class ShapesTest(unittest.TestCase):
    def wobble(self, corners, steps=20):
        out = []
        for n, (a, b) in enumerate(zip(corners, corners[1:])):
            for i in range(steps):
                t = i / steps
                off = 1.5 * math.sin(i * 1.7 + n)
                out.append((a[0] + (b[0] - a[0]) * t + off, a[1] + (b[1] - a[1]) * t - off))
        return [*out, corners[-1]]

    def test_line_is_levelled(self):
        points, sharp = recognise(self.wobble([(10, 100), (300, 112)]))
        self.assertTrue(sharp)
        self.assertEqual(points[0][1], points[1][1])

    def test_circle(self):
        points, sharp = recognise([(200 + 80 * math.cos(t / 10), 200 + 76 * math.sin(t / 10)) for t in range(63)])
        self.assertFalse(sharp)
        radii = [math.dist(p, (200, 200)) for p in points]
        self.assertLess(max(radii) - min(radii), 2)

    def test_triangle_and_rectangle(self):
        triangle, _ = recognise(self.wobble([(100, 300), (200, 100), (320, 300), (102, 302)]))
        self.assertEqual(len(triangle), 4)
        box, _ = recognise(self.wobble([(100, 100), (300, 104), (302, 220), (98, 218), (101, 101)]))
        self.assertEqual(len(box), 5)
        self.assertEqual(box[0][1], box[1][1])

    def test_writing_is_left_alone(self):
        self.assertIsNone(recognise([(i * 6, 100 + 30 * math.sin(i / 2)) for i in range(40)]))


    def test_angle_drawn_in_one_go(self):
        def drawn(degrees):
            far = 200 + 150 * math.cos(math.radians(degrees)), 300 - 150 * math.sin(math.radians(degrees))
            return self.wobble([(380, 303), (200, 300), far])

        for degrees in (30, 47, 120, 170):
            ends, found = angle(drawn(degrees))
            self.assertAlmostEqual(found, degrees, delta=2)
            self.assertAlmostEqual(ends[0][1], ends[1][1], delta=0.01)
            mark, place = arc(ends, found)
            self.assertTrue(place[1] < ends[1][1] and len(mark) >= 5)
        ends, found = angle(drawn(88.8))
        self.assertEqual((found, len(arc(ends, found)[0])), (90, 3))
        self.assertAlmostEqual(ends[2][0], ends[1][0], delta=0.01)
        self.assertIsNone(angle([(0, 0), (1, 1), (2, 2)]))


class CalcTest(unittest.TestCase):
    def test_sums(self):
        for text, want in {
            "2+3×4": 14, "(2+3)×4": 20, "2^3^2": 512, "-2^2": -4, "8÷2(2+2)": 16, "√16+∛27": 7, "5!": 120, "50%×80": 40,
            "sin30": 0.5, "sin(30)+cos(60)": 1, "sin⁻¹(0.5)": 30, "tan 45": 1, "2π": 2 * math.pi, "ln(e)": 1, "log 1000": 3,
            "log2(8)": 3, "3²+4²": 25, "sin²(30)": 0.25, "2⁻¹": 0.5, "5C2": 10, "5P2": 20, "17 mod 5": 2, "|-7|": 7, "Ans+1": 8,
            "٣+٤": 7, "1.5E3": 1500, "(-8)^(1÷3)": -2, "√(9": 3, "3−5": -2, "cos 90": 0, "2√9": 6, "10-2-3": 5, "floor(2.7)": 2,
        }.items():
            self.assertAlmostEqual(evaluate(text, ans=7), want, places=10, msg=text)
        self.assertAlmostEqual(evaluate("sin(π÷2)", degrees=False), 1)
        for text in ("", "2+", "1÷0", "√(-4)", "(-3)!", "tan90", "sin⁻¹(2)", "2+)", "سس", "ln 0", "200!", "9^999"):
            with self.assertRaises(CalcError, msg=text):
                evaluate(text)

    def test_functions_of_x(self):
        for text, at, want in (("x^2-4", 3, 5), ("2x+1", 4, 9), ("xsin(x)", 0, 0), ("sin 2x", math.pi / 4, 1), ("1/(x-1)", 3, 0.5),
                               ("X²", 3, 9), ("e^x", 0, 1), ("3x(x+1)", 2, 18)):
            self.assertAlmostEqual(parse(text, degrees=False)(at), want, msg=text)

    def test_answers_are_shown_clean(self):
        for value, want in ((0.1 + 0.2, "0.3"), (1 / 3, "0.333333333"), (120.0, "120"), (2e15, "2×10^15"), (-0.5, "-0.5"), (1234567.891, "1234567.891"),
                            (math.pi, "3.141592654"), (0, "0"), (1e-9, "1×10^-9"), (math.inf, "مش معرّف"), (1e9, "1000000000"), (100, "100")):
            self.assertEqual(show(value), want)
        self.assertEqual([fraction(v) for v in (0.75, 1 / 3, math.pi, 4.0, -2.5)], ["3/4", "1/3", "", "", "-5/2"])

    def test_curves(self):
        box = 0, 0, 400, 400
        (line,), = [curve(parse("x", False), (200, 200), 20, box)]
        self.assertAlmostEqual(line[0][0], 0, delta=1)
        self.assertAlmostEqual(line[-1][1], 0, delta=1)
        self.assertEqual(len(curve(parse("tan(x)", False), (200, 200), 20, box)), 7)
        self.assertEqual(len(curve(parse("1/x", False), (200, 200), 20, box)), 2)
        self.assertEqual(curve(parse("√(-1-x²)", False), (200, 200), 20, box), [])
        root, = curve(parse("√x", False), (200, 200), 20, box)
        self.assertAlmostEqual(root[0][0], 200, delta=1)
        for run in curve(parse("x³", False), (200, 200), 20, box):
            self.assertTrue(all(-0.01 <= y <= 400.01 for _, y in run))
        self.assertGreater(Image.open(io.BytesIO(axes(10))).width, 1000)


class LessonTest(unittest.TestCase):
    def test_bad_files_are_refused(self):
        for name in ("test-garbage.pdf", "test-not-pdf.pdf", "test-encrypted.pdf"):
            with self.assertRaises(OpenError, msg=name):
                PdfFile((FILES / name).read_bytes())

    def test_everything_survives_reopening(self):
        with tempfile.TemporaryDirectory() as root:
            library = Library(root)
            book = library.add_book((FILES / "test-20p.pdf").read_bytes(), "كتاب.pdf")
            question = book.add_question((-10, 50, 300, 80))
            blank = book.add_blank()
            question.ink.add(stroke(1, (1, 2), (3, 4)))
            book.at = question
            library.save(book.key, book.state(), {question.id: question.ink.strokes})

            again = Library(root).open(book.key)
            self.assertIsInstance(again.at, QuestionBoard)
            self.assertEqual(again.at.ink.strokes, question.ink.strokes)
            self.assertEqual(again.sheets[1].id, blank.id)
            self.assertIsInstance(again.sheets[1], BlankSheet)
            self.assertEqual(len(again.sheets), 21)
            # Opening the same file again finds the same lesson instead of starting over.
            self.assertEqual(len(library.add_book(again.files[""].data, "x").sheets), 21)
            time.sleep(0.05)  # file times on Windows are only good to 15 ms; nobody opens two lessons that fast
            board = library.add_board()
            self.assertEqual(library.recent()[0][0], board.key)
            library.delete(board.key)
            self.assertEqual([k for k, _ in library.recent()], [book.key])

    def test_a_copy_of_every_lesson(self):
        with tempfile.TemporaryDirectory() as here, tempfile.TemporaryDirectory() as there:
            library, file = Library(here), Path(there) / "copy.zip"
            book = library.add_book(pdf(), "كتاب.pdf")
            library.join(book, [pdf(200, 500)], book.sheets[0])
            name, *_ = library.add_picture(book, photo((40, 20)))
            book.sheets[1].ink.add(stroke(1, (1, 2), (3, 4)), things=[Thing("a", (1, 2, 3, 4), picture=name)])
            library.save(book.key, book.state(), {book.sheets[1].id: book.sheets[1].ink.strokes})
            board = library.add_board()
            library.date(book.key, 5000)  # a clock that went back to 1970
            (Path(here) / "license.json").write_text("{}")
            self.assertEqual(backup.pack(library, file), 2)
            with zipfile.ZipFile(file, "a") as out:
                out.writestr("../outside.ink", b"x")
                out.writestr("abc/../../outside.ink", b"x")

            other = Library(Path(there) / "lessons")
            self.assertEqual(backup.unpack(other, file), (2, 0))
            self.assertEqual(sorted(f.name for f in Path(there).iterdir()), ["copy.zip", "lessons"])
            self.assertEqual([k for k, _ in other.recent()], [board.key, book.key])
            again = other.open(book.key)
            self.assertEqual((again.sheets[1].size, again.sheets[1].ink.strokes, list(again.pictures)),
                             ((200, 500), book.sheets[1].ink.strokes, [name]))
            self.assertEqual(backup.unpack(other, file), (0, 2))  # opening it changed nothing
            other.save(book.key, again.state(), {again.sheets[1].id: []})
            self.assertEqual(backup.unpack(other, file), (1, 1))
            self.assertEqual(sorted(n for _, n in other.recent())[1:], ["كتاب.pdf", "كتاب.pdf (من النسخة)"])
            self.assertEqual(other.open(book.key).sheets[1].ink.strokes, [])
            for bad in (b"no zip", file.read_bytes()[:300], pdf()):
                (Path(there) / "bad").write_bytes(bad)
                with self.assertRaises(backup.NotOurs):
                    backup.unpack(other, Path(there) / "bad")

    def test_files_of_version_0_1_are_kept(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            (root / "abc.pdf").write_bytes(pdf())
            (root / "abc.name").write_text("قديم.pdf", "utf-8")
            (root / "abc.ink").write_text('{"0":[{"color":"#e53935","width":3,"points":[[1,2],[3,4]],"alpha":1.0}]}')
            library = Library(root)
            self.assertEqual(library.recent(), [("abc", "قديم.pdf")])
            self.assertEqual(library.open("abc").sheets[0].ink.strokes, [stroke(1, (1, 2), (3, 4), argb=0xFFE53935, width=3)])
            self.assertEqual(sorted(f.name for f in root.iterdir()), ["abc"])

    def test_question_fits_its_board(self):
        for box in ((0, 0, 400, 40), (0, 0, 80, 280), (10, 10, 30, 10), (0, 0, 400, 300)):
            lesson = Lesson("k", "n", PdfFile(pdf()))
            x, y, w, h = lesson.add_question(box).place
            self.assertTrue(x >= 23.9 and y >= 23.9 and x + w <= 900.1 and y + h <= 516.1, (box, x, y, w, h))
            self.assertAlmostEqual(w / h, box[2] / box[3])

    def test_a_rough_circle_takes_whole_lines(self):
        """Three lines of print at 100, 130 and 160, each 12 high, from x = 60 to 300 with a letter gap at 150."""
        doc = pdfium.PdfDocument.new()
        page = doc.new_page(400, 300)
        for top in (100, 130, 160):
            for left, right in ((60, 149), (151, 300)):
                bar = pdfium.raw.FPDFPageObj_CreateNewRect(left, 300 - top - 12, right - left, 12)
                pdfium.raw.FPDFPath_SetDrawMode(bar, pdfium.raw.FPDF_FILLMODE_WINDING, False)
                pdfium.raw.FPDFPage_InsertObject(page, bar)
        page.gen_content()
        out = io.BytesIO()
        doc.save(out)
        book = PdfFile(out.getvalue())
        middle, all_three = (54, 124, 252, 24), (54, 94, 252, 84)
        for circle, meant in (
            ((50, 110, 260, 40), middle),  # clips the bottom of the line above
            ((50, 120, 260, 43), middle),  # and the top of the one below
            ((50, 133, 260, 6), middle),  # drawn through the line itself
            ((70, 125, 235, 22), middle),  # starts inside its first word
            ((20, 80, 360, 120), all_three),
        ):
            for got, want in zip(book.tidy(0, circle), meant):
                self.assertAlmostEqual(got, want, delta=1, msg=circle)
        self.assertEqual(book.tidy(0, (50, 200, 100, 60)), (50, 200, 100, 60))

    def test_things_survive_reopening(self):
        with tempfile.TemporaryDirectory() as root:
            library = Library(root)
            lesson = library.add_board()
            sheet = lesson.sheets[0]
            sheet.paper = "axes"
            name, w, h = library.add_picture(lesson, photo((3000, 1500)))
            self.assertEqual((w, h), (2400, 1200))
            unused, *_ = library.add_picture(lesson, photo((10, 10)))
            sheet.ink.add(things=[Thing("t1", (10, 20, 200, 100), picture=name),
                                  Thing("t2", (5, 6, 70, 30), text="مرحبا", argb=RED, size=20)])
            sheet.ink.add(stroke(1, (1, 2), (3, 4)))
            library.save(lesson.key, lesson.state(), {sheet.id: sheet.ink.strokes})

            again = Library(root).open(lesson.key)
            self.assertEqual((again.at.ink.things, again.at.ink.strokes), (sheet.ink.things, sheet.ink.strokes))
            self.assertEqual(again.at.paper, "axes")
            self.assertEqual(again.pictures, {name: lesson.pictures[name]})
            self.assertEqual(len(list((Path(root) / lesson.key).glob("*.picture"))), 1)

    def test_moving_a_selection(self):
        ink = Ink([stroke(1, (10, 10), (20, 10)), stroke(2, (0, 0))], [Thing("t", (10, 20, 30, 40), text="x", size=10)])
        ink.move([1], ["t"], Way(5, 0, 2))
        self.assertEqual(ink.strokes[0].pairs, [(25, 20), (45, 20)])
        self.assertEqual((ink.strokes[0].width, ink.strokes[1].pairs), (20, [(0, 0)]))
        self.assertEqual((ink.things[0].box, ink.things[0].size), ((25, 40, 60, 80), 20))
        ink.undo()
        self.assertEqual((ink.strokes[0].pairs[0], ink.things[0].box), ((10, 10), (10, 20, 30, 40)))

    def test_pictures_and_paper_are_exported(self):
        clear = Image.new("RGBA", (40, 20), (0, 0, 0, 0))
        clear.paste((0, 0, 255, 255), (0, 0, 20, 20))
        for rotation in (0, 90, 270):
            lesson = Lesson("k", "n", PdfFile(pdf(rotation=rotation)))
            lesson.pictures["photo"] = photo((40, 20))
            lesson.sheets[0].ink.add(stroke(1, (100, 10), (100, 90)), things=[
                Thing("a", (50, 40, 80, 40), picture="photo"), Thing("b", (50, 120, 80, 40), text="word")])
            board = lesson.add_blank()
            board.paper = "axes"
            data = lesson.export({"b": png(clear)})
            shown = look(data)
            for spot, color in (((60, 60), (0, 255, 0)), ((120, 60), (255, 255, 0)), ((100, 60), RED_PIXEL),
                                ((60, 140), (0, 0, 255)), ((110, 140), (255, 255, 255)), ((60, 100), (255, 255, 255))):
                for got, want in zip(shown.getpixel(spot), color):
                    self.assertAlmostEqual(got, want, delta=12, msg=(rotation, spot, shown.getpixel(spot)))
            self.assertIn("7", pdfium.PdfDocument(data)[1].get_textpage().get_text_range())
            self.assertLess(look(data, 1).getpixel((480, 100))[0], 120)

    def test_words_are_found_where_they_are_printed(self):
        for rotation in (0, 90):
            doc = pdfium.PdfDocument.new()
            page = doc.new_page(400, 300)
            obj = pdfium.raw.FPDFPageObj_NewTextObj(doc, b"Helvetica", 20)
            pdfium.raw.FPDFText_SetText(obj, wide("solve the equation"))
            pdfium.raw.FPDFPageObj_Transform(obj, 1, 0, 0, 1, 50, 200)
            pdfium.raw.FPDFPage_InsertObject(page, obj)
            page.gen_content()
            page.set_rotation(rotation)
            out = io.BytesIO()
            doc.save(out)
            (x, y, w, h), = PdfFile(out.getvalue()).find(0, "THE  equation")
            if rotation:  # what ran right along the line at 200 now runs down it
                self.assertTrue(194 < x < 202 and 95 < y < 105 and h > 100, (x, y, w, h))
            else:
                self.assertTrue(95 < x < 105 and 84 < y < 90 and w > 100 and 10 < h < 20, (x, y, w, h))

    def test_arabic_is_found_however_it_is_spelled(self):
        for text, query in (("دليل الأسئلة", "الاسئله"), ("دليل األسئلة", "الأسئلة"), ("مُحَمَّـــد", "محمد"),
                            ("صفحة ٧٥", "75"), ("بالالتزام", "التزام"), ("ﺍﻟﻜﺘﺎﺏ", "الكتاب"), ("على", "علي")):
            self.assertTrue(spans(text, query), (text, query))
        self.assertEqual(spans("دليل األسئلة", "الاسئلة"), [(5, 12)])
        self.assertEqual(spans("كلام", "  "), [])
        self.assertEqual(spans("لمبتدئ تما ًما، ويجمع", "تمامًا"), [(7, 14)])

    def test_words_kept_last_letter_first_are_put_right(self):
        guide = PdfFile((ROOT.parent / "دليل المدرس - YAS PDF Studio.pdf").read_bytes())
        self.assertIn("الشاشة الرئيسية", guide.text(1))
        (x, y, w, h), *_ = guide.find(1, "الشاشه الرئيسيه")
        self.assertTrue(w > 60 and 8 < h < 40, (x, y, w, h))
        self.assertEqual(guide.find(1, "ةشاشلا"), [])
        for right in ("يطلّع شريط", "شغّال", "فيها «حذف».", "اللون التاني (دايرة بلون ضهر القلم): دوسة", "ينفع كمان صورة (زي ورقة",
                      "الواتساب)، أو درس"):
            self.assertIn(right, guide.text(1))

    def test_letters_come_in_the_order_they_are_read(self):
        def line(*words):
            """Each word is (its letters as the PDF keeps them, where each is printed from the left, in letter widths)."""
            letters = [(c, x) for text, at in words for c, x in zip(text, at, strict=True)]
            return [Letter(c, 10 * x, 10 * x + (2 if unicodedata.category(c) == "Mn" else 8), 0 if c == " " else 12, i)
                    for i, (c, x) in enumerate(letters)]

        def read(*words):
            return "".join(one.text for one in read_order(line(*words)))

        self.assertEqual(read(("األسئلة", (20, 19, 19, 18, 17, 16, 15))), "الأسئلة")
        self.assertEqual(read(("قانون", (20, 19, 18, 17, 16)), (" ", [15]), ("Law", (8, 9, 10)), (" ", [7]), ("Ohm", (4, 5, 6)), (" ", [3]),
                              ("مهم", (2, 1, 0))), "قانون Ohm Law مهم")
        self.assertEqual(read(("تما", (20, 19, 18)), ("ًم", (17.3, 17)), ("ا", [16])), "تمامًا")
        self.assertEqual(read(("ةقرو", (1, 2, 3, 4))), "ورقة")
        self.assertEqual([one.at for one in read_order(line(("ةقرو", (1, 2, 3, 4))))], [3, 2, 1, 0])
        self.assertEqual(read(("Ohm Law 2", range(9))), "Ohm Law 2")

    def test_words_read_off_a_picture(self):
        head = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
        rows = [(1, 1, 400, 100, 90, 30, 96, "قانون"), (1, 2, 290, 102, 100, 30, 91, "أوم"), (1, 3, 10, 100, 9, 9, 3, "|"),
                (2, 1, 300, 200, 190, 30, 95, "المقاومة"), (2, 2, 200, 200, 90, 30, 95, "الكهربية"),
                (3, 1, 300, 300, 9, 9, 31, "ع"), (3, 2, 280, 300, 9, 9, 48, "7")]
        table = head + "4\t1\t1\t1\t1\t0\t290\t100\t200\t30\t-1\t\n" + "".join(
            f"5\t1\t1\t1\t{line}\t{word}\t{x}\t{y}\t{w}\t{h}\t{sure}\t{text}\n" for line, word, x, y, w, h, sure, text in rows)
        file = PdfFile(pdf())
        self.assertEqual((file.typed(0), file.text(0), file.find(0, "قانون")), (False, "", []))
        file.read[0] = words(table, 2)
        self.assertEqual(file.text(0), "قانون أوم\nالمقاومة الكهربية")
        self.assertEqual(file.find(0, "قانون اوم"), [(145, 50, 100, 16)])
        self.assertEqual(file.find(0, "اوم المقاومه"), [(145, 51, 50, 15), (150, 100, 95, 15)])
        self.assertEqual(words(""), [])

    def test_dots_of_large_letters_are_not_a_line(self):
        # As Tesseract gave them for a heading, in tenths of a point.
        rows = [(1, 3146, 465, 24, 28, "ع"), (1, 2856, 469, 164, 66, "ارا"), (1, 2380, 469, 49, 31, "7"),
                (2, 3336, 486, 248, 158, "دليل"), (2, 2846, 486, 427, 137, "الأسئلة"), (2, 2373, 486, 409, 171, "المهمة"),
                (3, 3423, 616, 45, 35, "0"), (4, 3150, 763, 304, 77, "Jaltest")]
        table = "".join(f"5\t1\t1\t1\t{line}\t1\t{x}\t{y}\t{w}\t{h}\t80\t{text}\n" for line, x, y, w, h, text in rows)
        self.assertEqual(joined(words(table)), "دليل الأسئلة المهمة\nJaltest")

    def test_what_is_on_a_sheet_shows_at_a_glance(self):
        board, pictures = BlankSheet("b"), {"p": photo((40, 40))}
        self.assertEqual(board.glance(240, pictures), board.picture(240))
        board.ink = Ink([stroke(1, (40, 40), (440, 40), width=12), stroke(2, (40, 500), width=24)],
                        [Thing("a", (500, 300, 200, 200), picture="p"), Thing("w", (600, 40, 200, 80), "سطر\nسطر", 0xFF0000FF)])
        small = Image.open(io.BytesIO(board.glance(240, pictures)))
        self.assertEqual(small.size, (240, 135))
        for (x, y), colour in {(60, 10): (255, 0, 0), (10, 125): (255, 0, 0), (130, 100): (0, 255, 0), (170, 100): (255, 255, 0),
                               (175, 15): (0, 0, 255), (175, 25): (0, 0, 255), (60, 60): (255, 255, 255)}.items():
            for got, wanted in zip(small.getpixel((x, y)), colour):
                self.assertAlmostEqual(got, wanted, delta=45, msg=(x, y))

    def test_removing_goes_back(self):
        lesson = Lesson("k", "n", PdfFile(pdf()))
        question = lesson.add_question((0, 0, 100, 50))
        self.assertIs(lesson.remove(question), lesson.sheets[0])
        lesson.at = lesson.add_blank()
        lesson.take_out([lesson.at])
        self.assertIs(lesson.at, lesson.sheets[0])
        lesson.bring_back()
        self.assertIsInstance(lesson.sheets[1], BlankSheet)

    def test_sheets_are_put_in_order(self):
        with tempfile.TemporaryDirectory() as root:
            library = Library(root)
            book = library.add_book((FILES / "test-20p.pdf").read_bytes(), "كتاب.pdf")
            p = book.sheets[:]
            p[3].ink.add(stroke(1, (1, 2), (3, 4)))
            book.move([p[3], p[1]], p[0])
            self.assertEqual(book.sheets[:4], [p[1], p[3], p[0], p[2]])
            self.assertEqual((book.number(p[3]), book.numbered(3), book.numbered(21), book.numbered(0)), (2, p[0], None, None))
            book.move([p[1]])
            self.assertIs(book.sheets[-1], p[1])
            book.at = p[0]
            kept = book.sheets[:]
            book.take_out([p[3], p[0], p[19]])
            self.assertEqual((len(book.sheets), book.at), (17, p[2]))
            twin, = book.copy([p[5]])
            self.assertIs(book.sheets[book.sheets.index(p[5]) + 1], twin)
            library.save(book.key, book.state(), {p[3].id: p[3].ink.strokes})

            again = library.open(book.key)
            self.assertEqual([s.id for s in again.sheets], [s.id for s in book.sheets])
            self.assertEqual((again.find(twin.id).number, again.find(p[3].id).ink.strokes), (5, p[3].ink.strokes))
            again.take_out([again.find(twin.id)])
            again.bring_back()
            self.assertEqual([s.id for s in again.sheets if s.id != twin.id], [s.id for s in kept])
            self.assertEqual(len(again.sheets), 21)

    def test_files_are_joined(self):
        with tempfile.TemporaryDirectory() as root:
            library = Library(root)
            book = library.add_book((FILES / "test-20p.pdf").read_bytes(), "كتاب.pdf")
            new = library.join(book, [pdf(), photo((40, 20)), pdf(200, 500)], book.sheets[1])
            self.assertEqual([s.size for s in new], [(400, 300), (595, 297.5), (200, 500)])
            self.assertEqual(book.sheets[2:5], new)
            self.assertEqual((book.number(new[0]), len(book.counted)), (3, 23))
            new[1].ink.add(stroke(1, (10, 250), (300, 250)))
            with self.assertRaises(OpenError):
                library.join(book, [b"neither"], book.sheets[0])
            twin, = book.copy([new[1]])
            twin.ink.clear()
            library.save(book.key, book.state(), {s.id: s.ink.strokes for s in book.sheets})
            again = library.open(book.key)
            data = again.export()
            out = pdfium.PdfDocument(data)
            self.assertEqual([out.get_page_size(i) for i in range(2, 7)],
                             [(400, 300), (595, 297.5), (595, 297.5), (200, 500), out.get_page_size(0)])
            self.assertEqual((look(data, 3).getpixel((100, 250)), look(data, 4).getpixel((100, 250))[0] < 20), (RED_PIXEL, True))
            for i, number in ((0, 1), (1, 2), (6, 3), (23, 20)):
                self.assertIn(f"Page {number}", out[i].get_textpage().get_text_range())
            self.assertLess(len(data), 3 * len(again.files[""].data) + 20000)
            again.close()

    def test_a_turned_page_takes_its_writing_along(self):
        for rotation in (0, 90):
            with tempfile.TemporaryDirectory() as root:
                library = Library(root)
                book = library.add_book(pdf(rotation=rotation), "x")
                page = book.sheets[0]
                wide_, high = page.size
                page.ink.add(stroke(1, (20, 40), (90, 40)), things=[Thing("a", (100, 100, 60, 20), text="w")])
                question = book.add_question((10, 20, 200, 100))
                before = look(book.export({"a": png(Image.new("RGB", (6, 2), "blue"))}))
                self.assertEqual(book.turn([page]), [page, question])
                self.assertEqual((page.size, question.box), ((high, wide_), (high - 120, 10, 100, 200)))
                after = look(book.export({"a": png(Image.new("RGB", (6, 2), "blue"))}))
                self.assertEqual(after.size, (before.height, before.width))
                self.assertEqual([before.getpixel((60, 40)), after.getpixel((round(high) - 40, 60))], [RED_PIXEL] * 2)
                self.assertGreater(after.getpixel((round(high) - 110, 130))[2] - after.getpixel((round(high) - 110, 130))[0], 240)
                library.save(book.key, book.state(), {page.id: page.ink.strokes})
                again = library.open(book.key)
                self.assertEqual((again.sheets[0].size, again.sheets[0].questions[0].box), ((high, wide_), question.box))
                for _ in range(3):
                    again.turn(again.sheets)
                self.assertEqual(again.sheets[0].size, (wide_, high))
                self.assertEqual(again.sheets[0].ink.strokes, [stroke(1, (20, 40), (90, 40))])
                again.close()
                book.close()

    def test_export(self):
        for rotation in (0, 90):
            lesson = Lesson("k", "n", PdfFile(pdf(rotation=rotation)))
            page = lesson.sheets[0]
            page.ink.add(stroke(1, (50, 40), (100, 40), (150, 40)))
            question = lesson.add_question((40, 20, 120, 60))
            question.ink.add(stroke(1, (100, 400), (300, 400), argb=0xFF0000FF, sharp=True))
            lesson.add_blank().ink.add(stroke(1, (480, 270)))
            data = lesson.export()
            self.assertEqual(len(pdfium.PdfDocument(data)), 3)
            shown = look(data)
            self.assertEqual(shown.size, tuple(round(v) for v in page.size))
            self.assertEqual(shown.getpixel((100, 40)), RED_PIXEL, rotation)
            self.assertEqual(shown.getpixel((100, 80)), (255, 255, 255), rotation)
            self.assertEqual(look(data, 1).size, (960, 540))
            self.assertEqual(look(data, 1).getpixel((200, 400)), (0, 0, 255))
            self.assertEqual(look(data, 2).getpixel((480, 270)), RED_PIXEL)

    def test_exported_question_shows_the_book(self):
        lesson = Lesson("k", "n", PdfFile((FILES / "test-scan-text.pdf").read_bytes()))
        board = lesson.add_question((50, 340, 500, 160))
        on_screen = __import__("PIL.Image", fromlist=["Image"]).open(io.BytesIO(board.picture(960))).convert("L")
        in_file = look(lesson.export(), 1).convert("L")
        dark = [sum(p < 100 for p in im.tobytes()) for im in (on_screen, in_file)]
        self.assertGreater(dark[0], 5000)
        self.assertLess(abs(dark[0] - dark[1]) / dark[0], 0.05)

    def test_big_book_is_quick(self):
        start = time.perf_counter()
        lesson = Lesson("k", "n", PdfFile((FILES / "test-1000p.pdf").read_bytes()))
        opened = time.perf_counter()
        lesson.sheets[999].picture(1800)
        print(f"\n1000 pages: open {1000 * (opened - start):.0f} ms, page {1000 * (time.perf_counter() - opened):.0f} ms")
        self.assertEqual(len(lesson.sheets), 1000)


RED_PIXEL = (255, 0, 0)

if __name__ == "__main__":
    unittest.main()
