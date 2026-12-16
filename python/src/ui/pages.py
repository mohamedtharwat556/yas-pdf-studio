"""Every sheet of the lesson at a glance: touch one to open it, look for a number or a word, or put the sheets in order."""
import math

import flet as ft

from lesson.sheets import BookPage, QuestionBoard
from ui.arrange import Arrange
from ui.floating import NAVY
from ui.pictures import BLANK, Pictures


class Pages:
    WIDTH, HEIGHT, PIXELS = 190, 236, 260  # of each small sheet on the screen, and how wide it is drawn

    def __init__(self, desk, on_close):
        self.desk, self.lesson = desk, desk.lesson
        self.pictures = Pictures(desk.app.pdf, 160, lambda sheet, width: sheet.glance(width, self.lesson.pictures))
        self.turn, self.first, self.found = 0, 0, None  # `found`: [(sheet, boxes)] of a search, or None for every sheet
        self.field = ft.TextField(hint_text="رقم الصفحة، أو كلمة تدوّر عليها في الكتاب", text_size=22, expand=True, filled=True,
                                  fill_color="#ffffff", content_padding=16, prefix_icon=ft.Icons.SEARCH, on_submit=self.look,
                                  text_input_action=ft.TextInputAction.SEARCH)
        self.note = ft.Text(size=18, color="#5b6b80", weight=ft.FontWeight.BOLD)
        self.grid = ft.Row(wrap=True, spacing=16, run_spacing=14, alignment=ft.MainAxisAlignment.CENTER)
        self.slider = ft.Slider(min=0, max=1, expand=True, active_color=NAVY, on_change=self.slid)

        def button(icon, action):
            return ft.IconButton(icon, icon_size=36, width=60, height=60, icon_color=NAVY, on_click=action)

        self.before = button(ft.Icons.KEYBOARD_ARROW_UP, lambda: self.move(-1))
        self.after = button(ft.Icons.KEYBOARD_ARROW_DOWN, lambda: self.move(1))
        self.foot = ft.Row([self.before, self.slider, self.after])
        go = ft.FilledButton(ft.Text("دوّر", size=20), height=58, width=110, bgcolor=NAVY, on_click=self.look)
        order = ft.FilledButton(ft.Text("رتّب الصفحات", size=20), icon=ft.Icons.LOW_PRIORITY, height=58, bgcolor="#d5e1ee", color=NAVY,
                                on_click=self.arrange)
        self.more = ft.FilledButton(ft.Text("اقراها ودوّر فيها", size=20), icon=ft.Icons.DOCUMENT_SCANNER, height=58,
                                    bgcolor="#c2410c", on_click=self.read_on, visible=False)
        self.looking = ft.Row([button(ft.Icons.CLOSE, on_close), self.field, go, self.note, self.more, order], spacing=14)
        self.arranging = None  # the buttons for putting sheets in order, while that is being done
        self.head = ft.Container(self.looking)
        self.view = ft.Container(ft.Column([self.head, ft.Container(self.grid, expand=True), self.foot], spacing=14),
                                 left=0, top=0, right=0, bottom=0, bgcolor="#e9eef5", padding=20)

    # ---- which sheets are on the screen ----------------------------------------------------------------

    @property
    def items(self):
        if self.arranging:
            return [(sheet, ()) for sheet in self.lesson.sheets]
        return [(sheet, ()) for sheet in self.lesson.everything()] if self.found is None else self.found

    def fit(self, room):
        columns = max(2, int((room[0] - 24) // (self.WIDTH + 16)))
        self.per = columns * max(1, int((room[1] - 190) // (self.HEIGHT + 14)))

    async def start(self, at=None):
        at = at or (self.lesson.home if self.arranging else self.lesson.at)
        await self.show(next((i for i, (sheet, _) in enumerate(self.items) if sheet is at), 0))

    async def arrange(self):
        """Into putting the sheets in order, and out of it again."""
        self.arranging = None if self.arranging else Arrange(self)
        self.head.content = self.arranging.bar if self.arranging else self.looking
        self.found, self.field.value, self.note.value = None, "", ""
        await self.start()

    async def move(self, by):
        await self.show(self.first + by * self.per)

    async def slid(self, e):
        first = round(e.control.value) * self.per
        if first != self.first:
            await self.show(first)

    async def show(self, at):
        """The screenful that has this item in it. The pictures come in one by one behind it."""
        self.turn += 1
        turn, items = self.turn, self.items
        last = max(0, math.ceil(len(items) / self.per) - 1)
        screen = max(0, min(last, at // self.per))
        self.first = screen * self.per
        cells = [self._cell(*item) for item in items[self.first:self.first + self.per]]
        self.grid.controls = cells
        self.slider.max, self.slider.value = max(1, last), screen
        self.foot.visible = last > 0
        self.before.disabled, self.after.disabled = screen == 0, screen == last
        self.view.update()
        for cell in cells:
            sheet, image = cell.data
            if image.src == BLANK:
                picture = await self.pictures.get(sheet, self.PIXELS)
                if turn != self.turn:
                    return
                image.src = picture or BLANK
                image.update()

    def _cell(self, sheet, boxes):
        picked = self.arranging and sheet in self.arranging.picked
        here = picked or not self.arranging and sheet is self.lesson.at
        if isinstance(sheet, QuestionBoard):
            name = f"سؤال {sheet.page.questions.index(sheet) + 1}"
        else:
            name = f"{'صفحة' if isinstance(sheet, BookPage) else 'سبورة'} {self.lesson.number(sheet) or ''}"
        if boxes:
            name += f" ({len(boxes)})"
        image = ft.Image(src=self.pictures.ready(sheet, self.PIXELS) or BLANK, fit=ft.BoxFit.CONTAIN, gapless_playback=True)
        frame = ft.Container(image, height=self.HEIGHT - 42, width=self.WIDTH - 12, alignment=ft.Alignment.CENTER)
        label = ft.Text(name, size=16, weight=ft.FontWeight.BOLD, color="#ffffff" if here else NAVY)
        return ft.Container(ft.Column([frame, label], spacing=2, horizontal_alignment=ft.CrossAxisAlignment.CENTER),
                            data=(sheet, image), width=self.WIDTH, height=self.HEIGHT, padding=6, border_radius=14,
                            bgcolor=NAVY if here else "#ffffff", on_click=lambda: self.choose(sheet, boxes))

    async def choose(self, sheet, boxes=()):
        if self.arranging:
            await self.arranging.touched(sheet)
            return
        self.desk.drop_pages()  # goes from the screen in the same frame that the sheet comes, so the old one is not seen
        await self.desk.show(sheet, boxes)

    # ---- looking for words -----------------------------------------------------------------------------

    async def look(self):
        await self._look(False)

    async def read_on(self):
        """The same search, reading the words off the scanned pages on the way. It can be left, and goes on from there the next time."""
        await self._look(True)

    async def _look(self, read):
        self.more.visible = False
        wanted = self.field.value.strip()
        if not wanted:
            self.found, self.note.value = None, ""
            await self.start()
            return
        sheet = self.lesson.numbered(int(wanted)) if wanted.isdecimal() else None
        if sheet:
            await self.choose(sheet)
            return
        pages = self.lesson.pages
        self.turn += 1
        turn, self.found, unread, app = self.turn, [], 0, self.desk.app
        self.grid.controls, self.foot.visible = [], False
        for i, page in enumerate(pages):
            if i % 20 == 0:
                self.say(f"بدوّر… {i} من {len(pages)}")
            boxes = await app.pdf.run(page.pdf.find, page.number, wanted)
            if not page.pdf.known(page.number):
                if read and turn == self.turn:
                    self.say(f"بقرا… {i + 1} من {len(pages)}")
                    await app.words(self.lesson, page)
                    boxes = await app.pdf.run(page.pdf.find, page.number, wanted)
                else:
                    unread += 1
            if turn != self.turn:
                return
            if boxes:
                self.found.append((page, boxes))
                if len(self.found) <= self.per:
                    self.grid.controls.append(self._cell(page, boxes))
        self.more.visible = unread > 0 and app.reader.possible
        self.note.value = " · ".join([*([f"في {len(self.found)} صفحة"] if self.found else []),
                                      *([f"{unread} صفحة متصوّرة لسه متقرتش"] if unread else [])]) or "مش موجودة في الكتاب"
        await self.show(0)

    def say(self, text):
        self.note.value = text
        self.view.update()
