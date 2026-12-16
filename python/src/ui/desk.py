"""The lesson screen: one sheet filling the glass, the bar of tools at its side, and the small one that turns pages."""
import asyncio
import math
import statistics
from array import array

import flet as ft
from yas_board import Board

from lesson.ink import Stroke, floats, pack, unpack
from lesson.shapes import angle, arc, recognise
from lesson.sheets import BlankSheet, BookPage, QuestionBoard, new_id
from lesson.things import Thing, Way
from ui.bag import Bag
from ui.chosen import Chosen
from ui.floating import NAVY, SHADOW, Movable
from ui.hand import Hand
from ui.pages import Pages
from ui.pictures import Pictures
from ui.send import Send
from ui.side import Side

FLIGHT = 0.28  # how long the board takes to fly to a circled question
PIXELS, EDGE = 12e6, 4096  # the largest picture an older board can be asked to show


def pairs(points):
    """The points of a line as the board sends them."""
    line = array("f")
    line.frombytes(points)
    return list(zip(line[::2], line[1::2]))


class Desk:
    def __init__(self, app, lesson):
        self.app, self.page, self.lesson, self.kit = app, app.page, lesson, app.kit
        self.pictures = Pictures(app.pdf)
        self.turn = 0  # counts sheets shown, so a slow picture of an earlier one is dropped
        self.unsaved, self.stale, self.saver = {}, False, None
        self.trial = None  # contact widths, while the pen or the hand is being measured
        self.busy = False
        self.zoom, self.whole = 1, True
        spots = app.library.settings.get("spots", {})
        self.side = Side(self.kit, spots.get("side", (1, 0.5)), self.tools_changed,
                         lambda: self.history("undo"), lambda: self.history("redo"), self.side_moved)
        self.bar = ft.Container(bgcolor="#ffffff", border_radius=34, padding=6, shadow=SHADOW, height=68)
        self.bar_at = Movable(self.bar, (520, 68), spots.get("bar", (0.015, 0.98)), app.save_settings)
        self.hint_text = ft.Text(size=20, weight=ft.FontWeight.BOLD, color="#ffffff")
        self.hint = ft.Container(ft.Container(self.hint_text, bgcolor="#e60f4c81", border_radius=24, padding=14),
                                 left=0, right=0, top=18, alignment=ft.Alignment.CENTER, ignore_interactions=True,
                                 visible=False)
        self.board = Board(
            left=0, top=0, right=0, bottom=0,
            on_stroke=self.stroke, on_erase=self.erase, on_moved=self.moved, on_angle=self.angle, on_miss=self.missed,
            on_question=self.ask, on_mark=self.open_mark, on_select=self.select, on_aid=self.put_aside,
            on_hold=self.held, on_zoom=self.zoomed, on_swipe=self.swiped, on_touch=self.touched,
            on_sample=lambda e: self.hand.sample(e))
        self.bag, self.chosen, self.sending, self.pages = Bag(self), Chosen(self), Send(self), None
        self.hand = Hand(self)
        self.panels = []
        self.view = ft.Stack(expand=True)
        self.pile()
        self.fit()
        self.kit.hold(self.board)

    @property
    def spots(self):
        return {"side": self.side.handle.spot, "bar": self.bar_at.spot}

    def fit(self):
        room = self.page.width, self.page.height
        self.side.fit(room)
        self.bar_at.fit(room, *self.side.taken)
        for panel in self.panels:
            panel.fit(room)

    def side_moved(self):
        """The bar that turns pages makes room for it."""
        self.bar_at.fit(self.side.room, *self.side.taken)
        self.chosen.hide()
        self.app.save_settings()
        self.page.update()

    async def resized(self):
        self.fit()
        if self.pages:
            await self.look_over()
        await self.show(self.lesson.at)

    def pile(self):
        """Everything on the screen, the sheet at the bottom."""
        self.view.controls = [self.board, self.hint, self.chosen.bar, self.bar_at.control, *self.side.controls,
                              *(p.control for p in self.panels), *([self.pages.view] if self.pages else [])]

    # ---- sheets ----------------------------------------------------------------------------------------

    def pixels(self, sheet, zoom=1):
        """How wide to draw this sheet so that it is sharp when it fills the screen, or is zoomed into."""
        w, h = sheet.size
        scale = min(self.page.width / w, self.page.height / h) * min(2, self.page.media.device_pixel_ratio or 1)
        most = min(math.sqrt(PIXELS / (w * h)), EDGE / max(w, h))
        return round(w * min(scale * zoom, most))

    async def show(self, sheet, found=()):
        """`found` are the places on it of words that were searched for."""
        self.turn += 1
        turn, self.lesson.at = self.turn, sheet
        book = isinstance(sheet, BookPage)
        self.side.askable = book
        if self.kit.now is self.kit.question and not book:
            self.kit.now = self.kit.pen
        self.kit.hold(self.board)
        b, width = self.board, self.pixels(sheet)
        b.sheet, (b.sheet_width, b.sheet_height), b.askable = f"{self.lesson.key}/{sheet.id}", sheet.size, book
        b.marks = [[q.id, *q.box] for q in sheet.questions]
        b.found = [list(box) for box in found]
        self.chosen.bar.visible = False
        b.picture = self.pictures.ready(sheet, width) or b""
        self.zoom, self.whole, self.trial = 1, True, None
        self.send_ink()
        self.refresh()
        self.changed()
        if not b.picture:
            picture = await self.pictures.get(sheet, width)
            if turn != self.turn:
                return
            if self.zoom == 1 and picture:
                b.picture = picture
                b.update()
        run = self.lesson.sheets
        for near in (self.lesson.index + 1, self.lesson.index - 1):
            if turn == self.turn and 0 <= near < len(run):
                await self.pictures.get(run[near], self.pixels(run[near]))

    async def step(self, by):
        if isinstance(self.lesson.at, QuestionBoard):
            await self.show(self.lesson.home)
            return
        to = self.lesson.index + by
        if 0 <= to < len(self.lesson.sheets):
            await self.show(self.lesson.sheets[to])

    async def back(self):
        if self.pages and self.pages.arranging:
            await self.pages.arrange()
        elif self.pages:
            self.close_pages()
        elif self.side.open:
            self.side.close()
        elif isinstance(self.lesson.at, QuestionBoard):
            await self.step(-1)
        else:
            await self.app.leave()

    async def swiped(self, e):
        await self.step(e.data)

    async def zoomed(self, e):
        turn, sheet, zoom = self.turn, self.lesson.at, max(1, math.ceil(e.data - 0.3))
        self.zoom = zoom
        if self.whole != (e.data < 1.05):
            self.whole = not self.whole
            self.refresh()
        picture = await self.pictures.get(sheet, self.pixels(sheet, zoom))
        if turn == self.turn and zoom == self.zoom:
            self.board.picture = picture
            self.board.update()

    # ---- ink -------------------------------------------------------------------------------------------

    def send_ink(self):
        """Puts this side's ink on the board: after undo, or on a new sheet. Writing itself never waits for it."""
        ink, b = self.lesson.at.ink, self.board
        b.ink, b.things = pack(ink.strokes), [t.state() for t in ink.things]
        b.pictures = {t.picture: self.lesson.pictures[t.picture] for t in ink.things if t.picture}
        b.ink_version += 1

    def redraw(self):
        """After a change made here rather than on the glass."""
        self.send_ink()
        self.wrote(self.lesson.at)
        self.board.update()

    async def put(self, strokes=(), things=(), choose=True):
        """Adds what was made rather than written, and leaves it picked out, ready to be dragged into place."""
        self.lesson.at.ink.add(*strokes, things=things)
        self.trial = None
        if choose:
            self.kit.now = self.kit.select
            self.kit.hold(self.board)
        self.redraw()
        self.refresh()
        if choose:
            await self.board.select([s.id for s in strokes], [t.id for t in things])

    def clear_spot(self, wide, high, seen):
        """Where something this large goes: a little over the middle of what is on the glass, or the nearest place to it with nothing
        written."""
        x, y, w, h = seen
        ink, edge = self.lesson.at.ink, h / 60
        held = [t.box for t in ink.things]
        for s in ink.strokes:
            across, down = s.points[::2], s.points[1::2]
            held.append((min(across), min(down), max(across) - min(across), max(down) - min(down)))
        first = x + (w - wide) / 2, y + (h - high) / 3
        spots = [(x + (w - wide) * i / 12, y + (h - high) * (j + 0.5) / 18) for i in range(1, 12) for j in range(1, 17)]
        spots.sort(key=lambda s: 2 * abs(s[0] - first[0]) + abs(s[1] - first[1]))
        return next((s for s in (first, *spots) if not any(
            s[0] < a + c + edge and a < s[0] + wide + edge and s[1] < b + d + edge and b < s[1] + high + edge for a, b, c, d in held)), first)

    def stroke(self, e):
        id_, self.board.ink_seq, ink, width = e.data
        if self.trial is not None:
            self.measured(width)
            return
        sheet = self.sheet_of(id_)
        if sheet:
            sheet.ink.add(unpack(ink)[0])
            self.wrote(sheet)

    def erase(self, e):
        id_, self.board.ink_seq, cut, left = e.data
        sheet = self.sheet_of(id_)
        if sheet:
            sheet.ink.replace({stroke: unpack(pieces) for stroke, pieces in zip(cut, left)})
            self.wrote(sheet)

    def moved(self, e):
        id_, self.board.ink_seq, strokes, things, *way = e.data
        sheet = self.sheet_of(id_)
        if sheet:
            sheet.ink.move(strokes, things, Way(*way))
            self.wrote(sheet)

    async def angle(self, e):
        """An angle drawn in one go comes back clean, with its arc and its degrees."""
        id_, points = e.data
        sheet, found = self.sheet_of(id_), angle(pairs(points))
        if not found or sheet is not self.lesson.at:
            self.app.say("ارسم الزاوية بخط واحد: ضلع لحد الركن، وبعدين الضلع التاني.")
            return
        ends, degrees = found
        mark, place = arc(ends, degrees)
        pen, first, text, size = self.kit.pen, sheet.ink.next_id, f"{degrees}°", 20
        wide, high = await self.board.measure_text(text, size, 100)
        await self.put([Stroke(first, pen.color, pen.size, floats(ends), True),
                        Stroke(first + 1, pen.color, max(1, pen.size * 0.6), floats(mark), degrees == 90)],
                       [Thing(new_id("t"), (place[0] - wide / 2, place[1] - high / 2, wide, high), text, pen.color, size)],
                       choose=False)

    def missed(self):
        self.app.say("مفيش خط مرسوم هنا. ارسم الخط الأول، وبعدين انزل بالقلم عليه.")

    def sheet_of(self, id_):
        key, _, id_ = id_.partition("/")
        return self.lesson.find(id_) if key == self.lesson.key else None

    def wrote(self, sheet):
        self.unsaved[sheet.id] = sheet.ink.strokes
        self.changed()
        ink = self.lesson.at.ink
        self.side.steps(ink.can_undo, ink.can_redo)
        self.side.handle.control.update()

    def history(self, step):
        ink = self.lesson.at.ink
        getattr(ink, step)()
        self.redraw()

    def clear(self):
        self.lesson.at.ink.clear()
        self.redraw()

    async def held(self, e):
        pointer, points = e.data
        shape = recognise(pairs(points))
        if shape:
            corners, sharp = shape
            await self.board.snap(pointer, floats(corners).tobytes(), sharp)

    # ---- questions -------------------------------------------------------------------------------------

    async def ask(self, e):
        if not isinstance(self.lesson.at, BookPage) or self.busy:
            return
        self.busy = True
        self.kit.now = self.kit.pen

        async def prepare():
            board = await self.app.pdf.run(self.lesson.add_question, e.data)
            await self.pictures.get(board, self.pixels(board))
            return board

        # The picture is drawn while the board is still flying to the question.
        try:
            board, _ = await asyncio.gather(prepare(), asyncio.sleep(FLIGHT))
        finally:
            self.busy = False
        await self.show(board)

    async def open_mark(self, e):
        await self.show(self.lesson.find(e.data))

    async def add_blank(self):
        await self.show(self.lesson.add_blank())

    async def remove(self):
        at = self.lesson.at
        if isinstance(at, QuestionBoard):
            if await self.app.sure("سبورة السؤال هتتشال باللي مكتوب عليها.", "شيلها"):
                await self.show(self.lesson.remove(at))
        else:
            self.lesson.take_out([at])
            await self.show(self.lesson.at)
            self.app.say("السبورة اتشالت. ترجّعها من رقم الصفحة، وبعدين «رتّب الصفحات».")

    # ---- what floats over the sheet --------------------------------------------------------------------

    def touched(self):
        self.side.close()
        self.chosen.hide()

    def select(self, e):
        self.chosen.placed(e)

    def put_aside(self, e):
        self.board.aids = e.data

    def has(self, kind):
        return any(isinstance(p, kind) for p in self.panels)

    def panel(self, kind):
        """Opens a panel, or closes it if it is open."""
        def close():
            panel.close()
            self.panels.remove(panel)
            self.pile()
            self.view.update()

        panel = next((p for p in self.panels if isinstance(p, kind)), None)
        if panel:
            close()
            return
        panel = kind(self, close)
        panel.fit((self.page.width, self.page.height))
        self.panels.append(panel)
        self.pile()
        self.view.update()

    def put_away(self):
        """The lesson is being left."""
        self.board.learning = False
        for panel in self.panels:
            panel.close()

    async def look_over(self):
        """Every sheet of the lesson, small, with a field for a page number or a word."""
        self.pages = self.pages or Pages(self, self.close_pages)
        self.pages.fit((self.page.width, self.page.height))
        self.side.close()
        self.pile()
        self.view.update()
        await self.pages.start()

    def drop_pages(self):
        self.pages.turn += 1  # drops what it was still drawing or looking for
        self.pages = None
        self.pile()

    def close_pages(self):
        self.drop_pages()
        self.view.update()

    def tools_changed(self):
        self.trial = None
        self.kit.hold(self.board)
        self.app.save_settings()
        self.refresh()

    def dress(self):
        ink = self.lesson.at.ink
        self.side.dress(ink.can_undo, ink.can_redo)

    def refresh(self):
        self.dress()
        self.dress_bar()
        self.chosen.bar.visible &= self.kit.now is self.kit.select
        if self.trial is None:
            self.say_above(self.kit.now.hint)
        self.page.update()

    def say_above(self, text):
        self.hint_text.value, self.hint.visible = text, bool(text)

    def dress_bar(self):
        def button(icon, tip, action, off=False):
            return ft.IconButton(icon, tooltip=tip, on_click=action, disabled=off, icon_size=30, width=54, height=54,
                                 icon_color="#c3ccd8" if off else NAVY)

        def label(text, action=None):
            return ft.Container(ft.Text(text, size=20, weight=ft.FontWeight.BOLD, color=NAVY), padding=8, on_click=action)

        lesson, at = self.lesson, self.lesson.at
        if isinstance(at, QuestionBoard):
            row = [ft.FilledButton("رجوع للصفحة", icon=ft.Icons.KEYBOARD_RETURN, height=54, bgcolor=NAVY,
                                   on_click=lambda: self.step(-1)),
                   label(f"سؤال {at.page.questions.index(at) + 1}")]
        else:
            i, last, number, count = lesson.index, len(lesson.sheets) - 1, lesson.number(at), len(lesson.counted)
            row = [button(ft.Icons.HOME_ROUNDED, "الرئيسية", self.app.leave),
                   button(ft.Icons.KEYBOARD_ARROW_UP, "اللي قبلها", lambda: self.step(-1), i == 0),
                   label(f"{number} من {count}" if number else "سبورة", self.look_over),
                   button(ft.Icons.KEYBOARD_ARROW_DOWN, "اللي بعدها", lambda: self.step(1), i == last)]
        row.append(self.app.film.button)
        if self.board.veil:
            row.append(ft.FilledButton(ft.Text("ارفع الستارة" if self.board.veil == "curtain" else "نوّر الصفحة", size=18), height=54,
                                       bgcolor="#c2410c", on_click=lambda: self.bag.veil(self.board.veil)))
        if not self.whole:
            row.append(button(ft.Icons.FIT_SCREEN, "الصفحة كلها", self.see_all))
        row += [ft.FilledButton(ft.Text("أدوات", size=18), icon=ft.Icons.HOME_REPAIR_SERVICE, height=54, bgcolor="#e3ebf4", color=NAVY,
                                on_click=self.bag.open), self.menu(at)]
        self.bar.content = ft.Row(row, spacing=2, tight=True)

    def menu(self, at):
        def item(icon, text, action):
            row = ft.Row([ft.Icon(icon, color=NAVY), ft.Text(text, size=18)], spacing=14, rtl=True)
            return ft.PopupMenuItem(row, height=54, on_click=action)

        items = [item(ft.Icons.CLEANING_SERVICES, "امسح كل الكتابة هنا", self.clear)]
        if not isinstance(at, QuestionBoard):
            items.insert(0, item(ft.Icons.NOTE_ADD, "صفحة بيضا بعد دي", self.add_blank))
        if isinstance(at, QuestionBoard) or isinstance(at, BlankSheet) and len(self.lesson.sheets) > 1:
            items.append(item(ft.Icons.DELETE_OUTLINE, "شيل السبورة دي", self.remove))
        items += [item(ft.Icons.IOS_SHARE, "احفظ أو ابعت أو اطبع", self.sending.open),
                  item(ft.Icons.DRAW, "عرّف السبورة على ضهر القلم", self.measure),
                  item(ft.Icons.BACK_HAND, "عرّف السبورة على ضهر إيدك", self.hand.begin)]
        if self.kit.hand:
            items.append(item(ft.Icons.DO_NOT_TOUCH, "وقّف المسح بضهر الإيد", self.hand.forget))
        return ft.PopupMenuButton(icon=ft.Icons.MORE_VERT, icon_size=30, icon_color=NAVY, tooltip="المزيد", items=items)

    async def see_all(self):
        self.whole, self.zoom = True, 1
        self.refresh()
        await self.board.fit()

    async def key(self, e):
        if self.pages:
            return
        if e.ctrl and e.key.upper() in ("Z", "Y"):
            self.history("undo" if e.key.upper() == "Z" else "redo")
        elif e.key == "Delete" and self.chosen.bar.visible:
            self.chosen.delete()
        elif e.key in ("Page Down", "Arrow Down", "Page Up", "Arrow Up"):
            await self.step(1 if "Down" in e.key else -1)

    # ---- which end of the pen --------------------------------------------------------------------------

    def measure(self):
        """Infrared boards report both ends as plain touches. The back is wider, so three lines of each tell them apart."""
        self.trial, self.kit.now = [], self.kit.pen
        self.kit.hold(self.board)
        self.board.back_size = self.board.hand_size = self.board.hand_touches = 0
        self.say_above("ارسم ٣ خطوط بسنّ القلم")
        self.refresh()

    def measured(self, width):
        self.trial.append(width)
        self.send_ink()
        if len(self.trial) == 3:
            self.say_above("دلوقتي ٣ خطوط بضهر القلم")
        elif len(self.trial) == 6:
            tip, back = statistics.median(self.trial[:3]), statistics.median(self.trial[3:])
            told_apart = back > tip * 1.25
            self.kit.back_size = (tip + back) / 2 if told_apart else 0
            if told_apart and 0 < self.kit.hand_size < back * 1.2:
                self.kit.hand_size = self.kit.hand_touches = 0  # it was taught with a thinner pen
                self.app.say("تمام. ضهر القلم بقى بيكتب باللون التاني. عرّف السبورة على ضهر إيدك من تاني.")
            elif told_apart:
                self.app.say("تمام. ضهر القلم بقى بيكتب باللون التاني لوحده.")
            else:
                self.app.say("السبورة دي مش بتفرّق بين الطرفين. اختار «ضهر القلم» من البار.")
            self.tools_changed()
            return
        self.page.update()

    # ---- keeping and sending ---------------------------------------------------------------------------

    def changed(self):
        self.stale = True
        if self.saver is None or self.saver.done():
            self.saver = asyncio.create_task(self._save_soon())

    async def _save_soon(self):
        while self.stale:
            await asyncio.sleep(0.5)
            if self.stale:  # else the lesson was saved and left meanwhile
                await self.save()

    async def save(self):
        self.stale, inks, self.unsaved = False, self.unsaved, {}
        try:
            await self.app.disk.run(self.app.library.save, self.lesson.key, self.lesson.state(), inks)
        except OSError:
            self.unsaved = inks | self.unsaved
            self.app.say("الكتابة متحفظتش: مفيش مساحة على الجهاز.")
