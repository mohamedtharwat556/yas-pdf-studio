"""Walks through the lesson screen the way a teacher does, with the glass itself stood in for. Run: python tests/test_screen.py"""
import asyncio
import inspect
import io
import sys
import tempfile
import unittest
from array import array
from pathlib import Path
from types import SimpleNamespace as Bag_
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
import flet as ft  # noqa: E402
from flet.controls.base_control import BaseControl  # noqa: E402
from PIL import Image  # noqa: E402

import main  # noqa: E402
import update  # noqa: E402
import version  # noqa: E402
from calculator.body import place  # noqa: E402
from lesson.ink import Stroke, pack  # noqa: E402
from lesson.pdf import pdfium, raw, wide  # noqa: E402
from lesson.sheets import BookPage, QuestionBoard  # noqa: E402
from license import License  # noqa: E402
from ui.calculator import KEYS_FROM, Calculator  # noqa: E402
from ui.clock import Clock  # noqa: E402
from ui.hand import told_apart  # noqa: E402
from ui.names import Names  # noqa: E402
from test_calculator import rows  # noqa: E402


def book(count):
    """A book whose pages each say their number."""
    doc = pdfium.PdfDocument.new()
    for n in range(count):
        page = doc.new_page(595, 842)
        font = raw.FPDFText_LoadStandardFont(doc, b"Helvetica")
        text = raw.FPDFPageObj_CreateTextObj(doc, font, 24)
        raw.FPDFText_SetText(text, wide(f"This is page {n + 1} of the book"))
        raw.FPDFPageObj_Transform(text, 1, 0, 0, 1, 80, 700)
        raw.FPDFPage_InsertObject(page, text)
        page.gen_content()
        page.close()
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


class Page(Bag_):
    def __init__(self):
        super().__init__(width=1920.0, height=1080.0, media=Bag_(device_pixel_ratio=1.0), platform=ft.PagePlatform.ANDROID,
                         services=[], views=[Bag_()], session=Bag_(), dialogs=[], controls=[])
        self._dialogs = Bag_(controls=self.dialogs)

    def update(self):
        pass

    def show_dialog(self, box):
        box.open = True
        self.dialogs.append(box)


def inside(control):
    """The control and everything in it."""
    yield control
    for name in ("content", "controls", "actions", "title", "items"):
        held = getattr(control, name, None)
        for item in held if isinstance(held, list) else [held]:
            if isinstance(item, BaseControl):
                yield from inside(item)


class ScreenTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls = []

        async def invoke(control, name, args=None, timeout=None):
            self.calls.append((name, args))
            return {"seen": [0, 0, 960, 540], "measure_text": [120.0, 40.0], "text_picture": self.png(), "keep": "Documents",
                    "record": "voice", "identity": "android:1", "first_day": -1, "stop": "film.mp4", "beep": None}.get(name)

        self.temp = tempfile.TemporaryDirectory()
        for patch in (mock.patch.object(BaseControl, "update", lambda self: None), mock.patch.object(BaseControl, "_invoke_method", invoke),
                      mock.patch.dict("os.environ", FLET_APP_STORAGE_DATA=self.temp.name)):
            patch.start()
            self.addCleanup(patch.stop)
        self.page = Page()
        with mock.patch.object(ft.Service, "_auto_register", False):
            self.app = main.App(self.page)
        await self.app.check()
        self.app.welcomed = True
        await self.app.enter(self.app.library.add_book, book(30), "كتاب.pdf")
        self.desk = self.app.desk

    async def asyncTearDown(self):
        if self.app.desk:
            self.app.tapped = 0
            await self.app.leave()
        await asyncio.sleep(0.05)
        self.temp.cleanup()

    @staticmethod
    def png():
        out = io.BytesIO()
        Image.new("RGBA", (40, 20), "red").save(out, "PNG")
        return out.getvalue()

    async def fire(self, handler, data=None, control=None):
        e = Bag_(data=data, control=control)
        done = handler(e) if inspect.signature(handler).parameters else handler()
        if inspect.isawaitable(done):
            await done

    async def tap(self, place, text):
        """Touches the button that says this."""
        for control in inside(place):
            if getattr(control, "on_click", None) and any(getattr(c, "value", c if isinstance(c, str) else None) == text for c in inside(control)):
                await self.fire(control.on_click, control=control)
                return
        self.fail(f"no «{text}»")

    async def bag(self, text):
        self.desk.bag.open()
        await self.tap(self.page.dialogs[-1], text)

    def ink(self, *points):
        return array("f", [v for p in points for v in p]).tobytes()

    async def test_every_button_of_the_bag(self):
        desk, at = self.desk, self.desk.lesson.at
        await self.bag("كتابة")
        box = self.page.dialogs[-1]
        box.content.value = "القانون"
        await self.tap(box, "حطّه على السبورة")
        self.assertEqual([t.text for t in at.ink.things], ["القانون"])
        self.assertIs(desk.kit.now, desk.kit.select)
        self.assertEqual(self.calls[-1], ("select", {"strokes": [], "things": [at.ink.things[0].id]}))
        desk.select(Bag_(data=[[], [at.ink.things[0].id], 500, 400, 100, 40]))
        self.assertTrue(desk.chosen.bar.visible and desk.chosen.edit.visible)
        desk.chosen.paint(0xFFE53935)
        self.assertEqual(at.ink.things[0].argb, 0xFFE53935)
        await desk.chosen.copy()
        self.assertEqual(len(at.ink.things), 2)
        desk.chosen.rewrite()
        box = self.page.dialogs[-1]
        box.content.value = "النظرية"
        await self.tap(box, "حطّه على السبورة")
        self.assertEqual([t.text for t in at.ink.things], ["النظرية", "القانون"])
        desk.chosen.delete()
        self.assertEqual(len(at.ink.things), 1)

        self.app.picker = Bag_(pick_files=mock.AsyncMock(return_value=[Bag_(bytes=self.png(), path="")]))
        await self.bag("صورة")
        self.assertEqual(len(desk.board.pictures), 1)
        self.app.picker.pick_files.return_value = [Bag_(bytes=b"not a picture", path="")]
        await self.bag("صورة")
        self.assertEqual(len(at.ink.things), 2)

        for name in ("مسطرة", "منقلة"):
            await self.bag(name)
        self.assertEqual(desk.board.aids, ["ruler", "protractor"])
        await self.bag("مسطرة")
        self.assertEqual(desk.board.aids, ["protractor"])
        await self.bag("ستارة")
        self.assertEqual(desk.board.veil, "curtain")
        await self.tap(desk.bar, "ارفع الستارة")
        self.assertEqual(desk.board.veil, "")

    async def test_out_of_the_app(self):
        desk, kept = self.desk, []

        async def keep(name, mime, path, folder=""):
            kept.append((name, mime, folder, Path(path).read_bytes()))
            return "Documents"

        async def say(*choices):
            desk.sending.open()
            for choice in choices:
                await self.tap(self.page.dialogs[-1], choice)

        self.app.device.keep, self.app.device.print = keep, mock.AsyncMock(return_value=True)
        self.app.sharer = Bag_(share_files=mock.AsyncMock())
        await say("احفظ")
        (name, mime, folder, data), = kept
        self.assertEqual((name, mime, folder, len(pdfium.PdfDocument(data))), ("كتاب (بالشرح).pdf", "application/pdf", "", 30))
        await desk.step(1)
        await desk.bag.place("شرح")
        await desk.ask(Bag_(data=[70, 100, 300, 60]))
        desk.stroke(Bag_(data=[desk.board.sheet, 1, pack([Stroke(1, 0xFF000000, 2, array("f", [10, 20, 30, 20]))]), 5]))
        del kept[:]
        await say("اللي عليها شرح (2)", "صور", "احفظ")
        self.assertEqual([k[:3] for k in kept], [("01 صفحة 2.jpg", "image/jpeg", "كتاب (بالشرح)"),
                                                ("02 صفحة 2 سؤال 1.jpg", "image/jpeg", "كتاب (بالشرح)")])
        self.assertEqual([max(Image.open(io.BytesIO(k[3])).size) // 10 for k in kept], [200, 200])
        await say("الصفحة دي بس", "ملف PDF", "ابعت")
        (file,), = self.app.sharer.share_files.call_args.args
        self.assertEqual(len(pdfium.PdfDocument(file.path)), 1)
        await say("الدرس كله (31)", "اطبع")
        self.assertEqual(self.app.device.print.call_args.args[2:], (31, False))
        await say("الصفحة دي بس", "اطبع")
        self.assertEqual(self.app.device.print.call_args.args[2:], (1, True))
        desk.sending.MOST = 5
        await say("الدرس كله (31)", "صور", "ابعت")
        self.assertIn("بحد أقصى", self.page.dialogs[-1].content.value)

    async def test_keys_typed_into_a_box_stay_there(self):
        desk = self.desk
        await desk.bag.place("كلام")
        desk.select(Bag_(data=[[], [desk.lesson.at.ink.things[0].id], 500, 400, 100, 40]))
        desk.bag.write()
        for key in ("Delete", "Page Down"):
            await self.app.key(Bag_(ctrl=False, key=key))
        self.assertEqual((len(desk.lesson.at.ink.things), desk.lesson.index), (1, 0))
        self.page.dialogs[-1].open = False
        await self.app.key(Bag_(ctrl=False, key="Delete"))
        self.assertEqual(desk.lesson.at.ink.things, [])
        await self.app.key(Bag_(ctrl=False, key="Page Down"))
        self.assertEqual(desk.lesson.index, 1)

    async def test_paper(self):
        desk = self.desk
        await self.bag("ورق السبورة")
        await self.tap(self.page.dialogs[-1], "مربعات")
        self.assertEqual((desk.lesson.index, desk.lesson.at.paper), (1, "squared"))
        before = desk.board.picture
        await self.bag("ورق السبورة")
        await self.tap(self.page.dialogs[-1], "مسطّر")
        self.assertEqual(desk.lesson.at.paper, "lined")
        self.assertNotEqual(desk.board.picture, before)

    async def test_angle_and_moving(self):
        desk = self.desk
        id_ = desk.board.sheet
        await desk.angle(Bag_(data=[id_, self.ink(*[(400 - i * 10, 300) for i in range(20)], *[(200, 300 - i * 10) for i in range(20)])]))
        ink = desk.lesson.at.ink
        self.assertEqual((len(ink.strokes), ink.things[0].text), (2, "90°"))
        desk.moved(Bag_(data=[id_, 1, [ink.strokes[0].id], [ink.things[0].id], 10, 5, 1]))
        self.assertEqual(desk.board.ink_seq, 1)
        desk.history("undo")
        desk.history("undo")
        self.assertEqual((ink.strokes, ink.things), ([], []))

    async def test_calculator(self):
        desk = self.desk
        await self.bag("حاسبة ودوال")
        panel, shown = desk.panels[0], lambda: rows(desk.app.machine.view())

        async def touch(flow):
            for key in flow.split():
                left, top, wide, high = place(key)
                at = Bag_(x=(left + wide / 2) * panel.scale, y=(top + high / 2 - KEYS_FROM) * panel.scale)
                await panel.touch(Bag_(local_position=at))

        before = panel.glass.src
        await touch("sin 3 0 ) + 1 =")
        self.assertEqual(shown(), ["3/2"])
        self.assertNotEqual(panel.glass.src, before)
        ink = desk.lesson.at.ink
        await self.tap(panel.control, "على السبورة")  # with a fraction in it, a picture
        self.assertTrue(ink.things[0].picture)
        await touch("× 2 =")
        self.assertEqual(shown(), ["3"])
        await touch("2 + 5 =")
        await self.tap(panel.control, "على السبورة")
        self.assertEqual(ink.things[1].text, "2+5 = 7")
        one, other = (t.box for t in ink.things)
        self.assertTrue(one[1] + one[3] <= other[1] or other[1] + other[3] <= one[1])  # not over what is there
        await touch("1 ÷ 0 =")
        self.assertIn("صفر", panel.strip.controls[0].value)
        await touch("ac alpha ) square")
        await self.tap(panel.control, "ارسمها")
        self.assertEqual((len(ink.strokes), ink.things[-1].text, [bool(t.picture) for t in ink.things]), (1, "y = x²", [True, False, True, False]))
        await touch("ac alpha )")
        await self.tap(panel.control, "ارسمها")
        self.assertEqual((len(ink.strokes), len(desk.board.pictures)), (2, 2))
        await asyncio.gather(*(panel.press(k) for k in "ac 1 2 3 + 4 =".split()))  # faster than it draws
        self.assertEqual(shown(), ["127"])
        await self.bag("حاسبة ودوال")
        self.assertFalse(desk.has(Calculator))
        await self.bag("حاسبة ودوال")
        self.assertEqual(shown(), ["127"])  # still there

    async def test_clock_and_names(self):
        desk = self.desk
        await self.bag("مؤقّت")
        clock = desk.panels[0]
        clock.start(0.3)
        self.assertEqual(clock.face.value, "00:01")
        await asyncio.sleep(0.8)
        self.assertTrue(clock.over)
        self.assertIn(("beep", None), self.calls)
        clock.longer()
        self.assertEqual(clock.face.value, "01:00")
        clock.toggle()
        clock.start(None)
        self.assertEqual(clock.face.value, "00:00")

        await self.bag("اختار طالب")
        names = next(p for p in desk.panels if isinstance(p, Names))
        names.edit()
        box = self.page.dialogs[-1]
        box.content.controls[0].value = "منى\nعلي\n\n هدى "
        await self.tap(box, "تمام")
        seen = []
        for _ in range(3):
            await names.pick()
            seen.append(names.face.value)
        self.assertEqual(sorted(seen), sorted(["منى", "علي", "هدى"]))
        await names.pick()
        await asyncio.sleep(0.05)
        self.assertEqual(self.app.library.settings["students"]["names"].split("\n")[0], "منى")
        await self.bag("مؤقّت")
        self.assertFalse(desk.has(Clock))

    async def test_pages_and_search(self):
        desk = self.desk
        await desk.look_over()
        pages = desk.pages
        self.assertEqual(len(pages.grid.controls), pages.per)
        self.assertTrue(all(len(c.data[1].src) > 100 for c in pages.grid.controls))
        self.assertTrue(pages._cell(desk.lesson.sheets[-1], ()).data[1].src)  # Flet shows a red box where there is none yet
        await pages.move(1)
        self.assertGreater(pages.first, 0)
        pages.field.value = "page 17"
        await pages.look()
        self.assertEqual([s.number for s, _ in pages.found], [16])
        await self.fire(pages.grid.controls[0].on_click)
        self.assertIsNone(desk.pages)
        self.assertEqual((desk.lesson.index, len(desk.board.found)), (16, 1))
        await desk.look_over()
        desk.pages.field.value = "5"
        await desk.pages.look()
        self.assertEqual((desk.lesson.index, desk.board.found), (4, []))
        desk.lesson.add_blank()  # the pages after it keep their numbers
        await desk.look_over()
        desk.pages.field.value = "7"
        await desk.pages.look()
        self.assertEqual((desk.lesson.index, desk.lesson.at.number), (7, 6))
        await desk.look_over()
        desk.pages.field.value = "zebra"
        await desk.pages.look()
        self.assertIn("مش موجودة", desk.pages.note.value)
        await desk.back()
        self.assertIsNone(desk.pages)

    async def test_putting_pages_in_order(self):
        desk, run = self.desk, self.desk.lesson.sheets[:]

        def cell(sheet):
            return next(c for c in desk.pages.grid.controls if c.data[0] is sheet)

        async def touch(*sheets):
            for sheet in sheets:
                await self.fire(cell(sheet).on_click)

        desk.stroke(Bag_(data=[desk.board.sheet, 1, pack([Stroke(1, 0xFF000000, 2, array("f", [10, 20, 30, 20]))]), 5]))
        await desk.look_over()
        await self.tap(desk.pages.view, "رتّب الصفحات")
        order = desk.pages.arranging
        self.assertFalse(any(b.visible for b in (*order.on_picked, order.last, order.back)))
        await touch(run[4], run[2])
        await self.tap(desk.pages.view, "انقلها")
        self.assertTrue(order.last.visible)
        await touch(run[4])  # not a place for itself
        await touch(run[0])
        self.assertEqual(desk.lesson.sheets[:4], [run[2], run[4], run[0], run[1]])
        await touch(run[0])
        await self.tap(desk.pages.view, "لفّها")
        self.assertEqual((run[0].size, run[0].ink.strokes[0].pairs), ((842, 595), [(822, 10), (822, 30)]))
        await self.tap(desk.pages.view, "شيلها")
        self.assertNotIn(run[0], desk.lesson.sheets)
        self.assertIs(desk.lesson.at, run[4])
        await self.tap(desk.pages.view, "رجّع اللي اتشال (1)")
        self.assertIs(desk.lesson.sheets[2], run[0])
        await touch(run[0])
        await self.tap(desk.pages.view, "كرّرها")
        twin = desk.lesson.sheets[3]
        self.assertEqual(twin.ink.strokes, run[0].ink.strokes)
        self.app.picker = Bag_(pick_files=mock.AsyncMock(return_value=[Bag_(bytes=book(2), path=""), Bag_(bytes=self.png(), path="")]))
        await self.tap(desk.pages.view, "ضيف ملف أو صور")
        self.assertEqual(len(desk.lesson.sheets), 34)
        self.app.picker.pick_files.return_value = [Bag_(bytes=b"neither", path="")]
        await self.tap(desk.pages.view, "ضيف ملف أو صور")
        self.assertIn("مش بيفتح", self.page.dialogs[-1].content.value)
        await desk.back()  # out of the order, and then out of the pages
        self.assertTrue(desk.pages and not desk.pages.arranging)
        await desk.back()
        self.assertIsNone(desk.pages)
        await desk.save()
        again = self.app.library.open(desk.lesson.key)
        self.assertEqual([s.id for s in again.sheets], [s.id for s in desk.lesson.sheets])
        self.assertEqual(again.find(twin.id).ink.strokes, run[0].ink.strokes)
        again.close()

    async def test_a_copy_of_every_lesson(self):
        self.app.tapped = 0
        await self.app.leave()
        kept = []

        async def keep(name, mime, path, folder=""):
            kept.append(Path(path).read_bytes())
            return "Documents"

        self.app.device.keep = keep
        await self.app.stock.save()
        self.assertIn("1 درس", self.page.dialogs[-1].content.value)
        await self.tap(self.page.dialogs[-1], "احفظها على الجهاز")
        file = Path(self.temp.name) / "copy.zip"
        file.write_bytes(kept[0])
        self.app.library.delete(self.app.library.recent()[0][0])
        self.app.picker = Bag_(pick_files=mock.AsyncMock(return_value=[Bag_(path=str(file))]))
        self.app.device.pick = mock.AsyncMock(return_value=False)
        await self.app.stock.restore()
        self.assertEqual(self.app.library.recent(), [])

        async def pick(path, mimes):
            Path(path).write_bytes(kept[0])
            return True

        self.app.device.pick = pick
        await self.app.stock.restore()
        self.assertIn("رجع 1 درس", self.page.dialogs[-1].content.value)
        self.app.library.delete(self.app.library.recent()[0][0])
        self.app.device.pick = mock.AsyncMock(side_effect=RuntimeError)
        await self.app.stock.restore()
        self.assertIn("مبيتقراش", self.page.dialogs[-1].content.value)
        self.app.device.pick = mock.AsyncMock(return_value=None)
        await self.app.stock.restore()
        self.assertIn("رجع 1 درس", self.page.dialogs[-1].content.value)
        self.assertEqual([n for _, n in self.app.library.recent()], ["كتاب.pdf"])
        file.write_bytes(b"something else")
        await self.app.stock.restore()
        self.assertIn("مش نسخة", self.page.dialogs[-1].content.value)

    async def test_scanned_pages_are_read(self):
        desk, lesson, seen = self.desk, self.desk.lesson, []

        def read(image, scale):
            seen.append(max(image.size))
            return [["Ohm", 10.0, 20.0, 30.0, 10.0, " "], ["law", 50.0, 20.0, 30.0, 10.0, "\n"]] if len(seen) == 2 else []

        self.app.reader = Bag_(LONG=2200, possible=True, read=read)
        self.app.clipboard = Bag_(set=mock.AsyncMock())
        await self.bag("كلام الصفحة")
        box = self.page.dialogs[-1]
        self.assertEqual(box.content.value, "This is page 1 of the book")
        box.content.value = "page 1"
        await self.tap(box, "انسخه")
        self.app.clipboard.set.assert_awaited_once_with("page 1")
        new = self.app.library.join(lesson, [self.png(), self.png()], lesson.sheets[0])
        await desk.look_over()
        pages = desk.pages
        pages.field.value = "ohm law"
        await pages.look()
        self.assertEqual((pages.found, pages.more.visible, pages.note.value), ([], True, "2 صفحة متصوّرة لسه متقرتش"))
        await self.tap(pages.view, "اقراها ودوّر فيها")
        self.assertEqual((pages.found, pages.more.visible), ([(new[1], [(10, 20, 70, 10)])], False))
        self.assertEqual(seen, [2200, 2200])
        await self.fire(pages.grid.controls[0].on_click)
        self.assertEqual((lesson.at, desk.board.found), (new[1], [[10, 20, 70, 10]]))
        await self.bag("كلام الصفحة")
        self.assertEqual(self.page.dialogs[-1].content.value, "Ohm law")
        await desk.save()
        again = self.app.library.open(lesson.key)
        self.assertEqual(again.sheets[2].pdf.text(0), "Ohm law")
        self.assertTrue(again.sheets[1].pdf.known(0))
        again.turn([again.sheets[2]])
        self.assertFalse(again.sheets[2].pdf.known(0))
        again.close()
        self.assertEqual(len(seen), 2)

    async def test_trial_and_activation(self):
        self.app.tapped = 0
        await self.app.leave()
        with mock.patch.object(main.Till, "look", mock.AsyncMock(return_value=License("ABCD-EFGH-JKLM-NPQR", False, 0))):
            await self.app.check()
        self.app.front()
        await self.tap(self.page.controls[0], "فعّل")
        self.assertIsNotNone(self.app.license.days)
        with mock.patch.object(main.Till, "look", mock.AsyncMock(return_value=License("ABCD-EFGH-JKLM-NPQR", True, 0))):
            await self.tap(self.page.controls[0], "فعّل")
        self.assertIn("افتح كتاب PDF", [getattr(c, "value", "") for c in inside(self.page.controls[0])])

    async def test_question_and_film(self):
        desk = self.desk
        await desk.ask(Bag_(data=[60, 60, 200, 80]))
        self.assertIsInstance(desk.lesson.at, QuestionBoard)
        await self.bag("سجّل الحصة")
        await asyncio.sleep(0.05)
        self.assertTrue(self.app.film.button.visible)
        await self.bag("وقّف التسجيل")
        self.assertFalse(self.app.film.button.visible)
        await desk.back()
        self.assertIsInstance(desk.lesson.at, BookPage)

    def said(self):
        return next(d.content.value for d in reversed(self.page.dialogs) if isinstance(d, ft.SnackBar))

    def menu(self):
        menu = next(c for c in inside(self.desk.bar) if isinstance(c, ft.PopupMenuButton))
        return {next(c.value for c in inside(i) if isinstance(c, ft.Text)): i.on_click for i in menu.items}

    async def test_the_hand_wipes_once_the_board_knows_it(self):
        desk, kit, board = self.desk, self.desk.kit, self.desk.board
        teach, stop = "عرّف السبورة على ضهر إيدك", "وقّف المسح بضهر الإيد"
        self.assertNotIn(stop, self.menu())
        self.assertEqual((board.hand_size, board.hand_touches, board.learning), (0, 0, False))

        await self.fire(self.menu()[teach])
        self.assertTrue(board.learning)
        self.assertIn("سنّ القلم (١ من ٣)", desk.hint_text.value)
        for sample in ([6, 6, 1], [7, 7, 1], [6, 60, 2]):  # once with the hand resting beside the pen
            await self.fire(board.on_sample, sample)
        self.assertIn("ضهر إيدك", desk.hint_text.value)
        for sample in ([50, 80, 2], [70, 70, 1], [20, 90, 2]):
            await self.fire(board.on_sample, sample)
        self.assertEqual((board.hand_size, board.hand_touches, board.learning, desk.trial), (43.5, 0, False, None))
        self.assertFalse(desk.hint.visible)
        self.assertIn("تمام", self.said())
        await self.fire(board.on_sample, [5, 5, 1])  # too late to count
        self.assertEqual(board.hand_size, 43.5)
        self.assertEqual(type(kit)(kit.state()).hand_size, 43.5)

        # With a wide back of the pen known, that is measured too.
        kit.back_size = 15
        await self.fire(self.menu()[teach])
        for sample in [[6, 6, 1]] * 3 + [[30, 30, 1]] * 3:
            self.assertTrue(board.learning)
            await self.fire(board.on_sample, sample)
        for sample in [[80, 80, 1]] * 3:
            await self.fire(board.on_sample, sample)
        self.assertEqual(board.hand_size, 55)

        # The pen measured again, with a back nearly as wide as the hand that was learned.
        desk.measure()
        self.assertEqual((board.back_size, board.hand_size), (0, 0))
        for width in (6, 6, 6, 50, 50, 50):
            desk.measured(width)
        self.assertEqual((kit.back_size, kit.hand), (28, False))
        self.assertIn("من تاني", self.said())

        # Taking a tool ends it. So does a board that feels no hand.
        kit.back_size = 0
        await self.fire(self.menu()[teach])
        tool = desk.side.tools[3]
        await self.fire(tool.on_click, control=tool)
        self.assertEqual((board.learning, desk.trial), (False, None))
        desk.hand.PATIENCE = 0.01
        await self.fire(self.menu()[teach])
        for sample in [[6, 6, 1]] * 3:
            await self.fire(board.on_sample, sample)
        await asyncio.sleep(0.05)
        self.assertFalse(board.learning or kit.hand)
        self.assertIn("مش حاسّة", self.said())

        kit.hand_size = 50
        desk.tools_changed()
        await self.fire(self.menu()[stop])
        self.assertEqual((board.hand_size, stop in self.menu()), (0, False))

    def test_telling_the_hand_from_the_pen(self):
        pens = [[6, 6, 1], [8, 8, 2], [7, 7, 1]]
        for hands, found in (([[60, 60, 1], [50, 52, 1], [9, 9, 1]], (30, 0)),  # one that landed badly
                             ([[8, 8, 4], [7, 7, 5], [8, 8, 3]], (0, 3)),  # many thin touches
                             ([[60, 60, 4], [60, 60, 4], [60, 60, 4]], (34, 3)),
                             ([[8, 8, 1], [9, 9, 2], [7, 7, 1]], (0, 0)),  # nothing to go by
                             ([[900, 900, 1]] * 3, (454, 0))):  # a board that names the hand
            self.assertEqual(told_apart(pens, hands), found, hands)
        self.assertEqual(told_apart([[0, 0, 1]] * 3, [[50, 50, 1]] * 3), (30, 0))  # a pen that says it is one
        self.assertEqual(told_apart([[0, 0, 1]] * 3, [[0, 0, 1]] * 3), (0, 0))  # a board that measures nothing

    async def test_a_newer_version(self):
        def release(tag, name="YAS-PDF-Studio.apk", host=update.FILES):
            return {"tag_name": tag, "assets": [{"name": "app.exe", "browser_download_url": "x"},
                                                {"name": name, "browser_download_url": f"{host}{tag}/{name}"}]}

        self.assertIn(f'version = "{version.VERSION}"', (Path(main.__file__).parents[1] / "pyproject.toml").read_text("utf-8"))
        self.assertEqual(update.newer(release("v0.10.0"), "0.6.0").link, update.FILES + "v0.10.0/YAS-PDF-Studio.apk")
        for nothing in (release("v0.6.0"), release("v0.3.0"), release("v0.7.0", "notes.txt"), release("v0.7.0", host="https://elsewhere/")):
            self.assertIsNone(update.newer(nothing, "0.6.0"))

        app, found = self.app, update.Newer("9.0.0", update.FILES + "v9.0.0/a.apk")
        app.tapped = 0
        await app.leave()
        words = lambda: [getattr(c, "value", "") for c in inside(self.page.controls[0]) if getattr(c, "visible", True)]
        with mock.patch.object(update, "look", mock.AsyncMock(return_value=(True, found))):
            app.activation()
            watch = asyncio.create_task(app._watch())
            await asyncio.sleep(0.02)
            self.assertIn("فعّل", words())  # a code that is being typed stays
            watch.cancel()
            app.front()
            await self.tap(self.page.controls[0], "فيه نسخة أحدث")
        about = self.page.dialogs[-1]
        self.assertIn(version.VERSION, [getattr(c, "value", "") for c in inside(about)])
        with mock.patch.object(app.browser, "launch_url", mock.AsyncMock()) as went:
            await self.tap(about, "نزّل النسخة الجديدة")
        went.assert_awaited_with(found.link)
        for known, said in ((True, "معاك أحدث نسخة."), (False, "معرفتش أوصل للإنترنت. جرّب لما يكون فيه نت.")):
            with mock.patch.object(update, "look", mock.AsyncMock(return_value=(known, None))):
                await self.tap(about, "شوف لو فيه أحدث")
            self.assertIn(said, [getattr(c, "value", "") for c in inside(about)])

    async def test_no_internet_is_no_trouble(self):
        for trouble in (update.httpx.ConnectError("none"), OSError("no certificates")):
            with mock.patch.object(update.httpx.AsyncClient, "get", mock.AsyncMock(side_effect=trouble)):
                self.assertEqual(await update.look(), (False, None))

    async def test_the_first_lesson_is_explained_once(self):
        app = self.app
        app.tapped, app.welcomed = 0, False
        await app.leave()
        before = len(self.page.dialogs)
        for _ in range(2):
            await app.enter(app.library.add_book, book(2), "تاني.pdf")
            app.tapped = 0
            await app.leave()
        self.assertEqual(len(self.page.dialogs), before + 1)
        await self.tap(self.page.dialogs[-1], "يلا نبدأ")
        self.assertFalse(self.page.dialogs[-1].open)
        self.assertTrue(app.library.settings["welcomed"])
        app.tapped = 0
        await app.guide()
        self.assertEqual(app.desk.lesson.name, "دليل المدرس.pdf")

    async def test_the_way_out(self):
        self.app.tapped = 0
        await self.desk.put([Stroke(1, 0xFF000000, 3, array("f", [10, 10, 50, 50]))])
        await self.app.leave()
        self.app.film.since, self.app.film.ticking = 1.0, mock.Mock()
        self.app.tapped = 0
        await self.tap(self.page.controls[0], "خروج")
        self.assertEqual([name for name, _ in self.calls if name in ("stop", "quit")], ["stop", "quit"])
        self.calls.clear()
        self.app.license, self.app.tapped = License("ABCD-EFGH-JKLM-NPQR", False, 0), 0
        self.app.front()
        await self.tap(self.page.controls[0], "خروج")
        self.assertIn("quit", [name for name, _ in self.calls])

    async def test_tools_at_the_side(self):
        desk = self.desk
        side, kit = desk.side, desk.kit
        tools = dict(zip(("pen", "back", "marker", "eraser", "select", "shapes", "question", "laser"), side.tools))

        def choices():
            return [c for c in inside(side.choices) if isinstance(c.data, tuple)]

        for name, count in {"pen": 10, "marker": 7, "eraser": 3, "shapes": 12, "select": 0, "question": 0, "laser": 0}.items():
            await self.fire(tools[name].on_click, control=tools[name])
            self.assertIs(kit.now, tools[name].data)
            self.assertEqual((side.open, side.choices.opacity, side.choices.ignore_interactions), (count > 0, int(count > 0), count == 0))
            self.assertEqual(len(choices()), count)
        pen = tools["pen"]
        await self.fire(pen.on_click, control=pen)
        red, thick = choices()[1], choices()[9]
        await self.fire(red.on_click, control=red)
        self.assertTrue(side.open)  # the thickness may be wanted too
        await self.fire(thick.on_click, control=thick)
        self.assertEqual((desk.board.argb, desk.board.stroke_width), (0xFFE53935, 9))
        desk.touched()  # writing puts the choices away
        self.assertFalse(side.open)
        await self.fire(pen.on_click, control=pen)
        await self.fire(pen.on_click, control=pen)
        self.assertFalse(side.open)
        await self.fire(tools["eraser"].on_click, control=tools["eraser"])
        big = choices()[2]
        await self.fire(big.on_click, control=big)
        self.assertEqual((desk.board.eraser, side.open), (30, False))
        await self.fire(tools["shapes"].on_click, control=tools["shapes"])
        await desk.back()
        self.assertFalse(side.open)

        # Whole on every screen, at either side, and clear of the bar that turns pages.
        for width, height in ((1920, 1080), (1200, 675), (960, 540), (800, 360)):
            self.page.width, self.page.height = float(width), float(height)
            for spot in ((1, 0.5), (0, 0.5), (1, 0), (0, 1)):
                side.handle.spot = list(spot)
                desk.fit()
                at, (w, h) = side.handle.control, side.handle.size
                self.assertTrue(0 <= at.left <= width - w + 1e-6 and 0 <= at.top <= height - h + 1e-6, (width, height, spot))
                self.assertEqual(side.left, spot[0] == 0)
                bar = desk.bar_at.control.left
                self.assertTrue(bar >= w if side.left else bar + 520 <= width - w or width < 1000, (width, spot, bar))
                for name in ("pen", "shapes"):
                    side.open = False
                    await self.fire(tools[name].on_click, control=tools[name])
                    box = side.choices
                    self.assertTrue(box.left >= w if side.left else box.left + box.width <= width - w)
                    self.assertGreaterEqual(box.top, 8)
                desk.touched()
        self.page.width, self.page.height = 1200.0, 675.0
        side.handle.spot = [1, 0.5]
        desk.fit()
        self.assertGreaterEqual(tools["pen"].height, side.SHORT)
        side.handle._start(None)
        side.handle._drag(Bag_(local_delta=Bag_(x=-900, y=30)))
        side.handle._end(None)
        self.assertEqual((side.left, side.handle.control.left), (True, 0))
        self.assertGreaterEqual(desk.bar_at.control.left, side.handle.size[0])
        self.assertEqual(desk.spots["side"][0], 0)
        side.handle._start(None)
        self.assertIsNotNone(side.handle.control.animate_position)  # or the second drag is lost half way
        side.handle._drag(Bag_(local_delta=Bag_(x=900, y=0)))
        side.handle._end(None)
        self.assertFalse(side.left)


if __name__ == "__main__":
    unittest.main()
