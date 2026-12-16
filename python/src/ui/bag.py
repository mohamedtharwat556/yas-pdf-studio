"""The bag: everything that is put on the board rather than held in the hand."""
from dataclasses import replace

import flet as ft

from lesson import paper
from lesson.pdf import jpeg
from lesson.sheets import BookPage, new_id
from lesson.things import Thing
from ui.calculator import Calculator
from ui.clock import Clock
from ui.floating import NAVY
from ui.names import Names


class Bag:
    def __init__(self, desk):
        self.desk, self.app = desk, desk.app

    def open(self):
        desk, board = self.desk, self.desk.board

        def tile(icon, label, action, on=False):
            async def chosen():
                self.app.shut(box)
                done = action()
                if done:
                    await done

            ink = "#ffffff" if on else NAVY
            return ft.Container(
                ft.Column([ft.Icon(icon, size=42, color=ink), ft.Text(label, size=18, weight=ft.FontWeight.BOLD, color=ink)],
                          alignment=ft.MainAxisAlignment.CENTER, horizontal_alignment=ft.CrossAxisAlignment.CENTER, spacing=6),
                width=148, height=116, border_radius=18, bgcolor=NAVY if on else "#eef3f9", ink=True, on_click=chosen)

        tiles = [
            tile(ft.Icons.KEYBOARD, "كتابة", self.write),
            tile(ft.Icons.IMAGE, "صورة", self.picture),
            tile(ft.Icons.GRID_ON, "ورق السبورة", self.papers),
            tile(ft.Icons.DOCUMENT_SCANNER, "كلام الصفحة", self.words),
            tile(ft.Icons.STRAIGHTEN, "مسطرة", lambda: self.aid("ruler"), "ruler" in board.aids),
            tile(ft.Icons.ARCHITECTURE, "منقلة", lambda: self.aid("protractor"), "protractor" in board.aids),
            tile(ft.Icons.CALCULATE, "حاسبة ودوال", lambda: desk.panel(Calculator), desk.has(Calculator)),
            tile(ft.Icons.TIMER, "مؤقّت", lambda: desk.panel(Clock), desk.has(Clock)),
            tile(ft.Icons.GROUPS, "اختار طالب", lambda: desk.panel(Names), desk.has(Names)),
            tile(ft.Icons.CURTAINS_CLOSED, "ستارة", lambda: self.veil("curtain"), board.veil == "curtain"),
            tile(ft.Icons.FLASHLIGHT_ON, "بؤرة ضوء", lambda: self.veil("spotlight"), board.veil == "spotlight"),
        ]
        film = self.app.film
        if film.possible:
            tiles.append(tile(ft.Icons.VIDEOCAM, "وقّف التسجيل" if film.since else "سجّل الحصة", film.toggle, bool(film.since)))
        box = ft.AlertDialog(rtl=True, content=ft.Container(
            ft.Row(tiles, wrap=True, spacing=12, run_spacing=12, alignment=ft.MainAxisAlignment.CENTER), width=950))
        self.app.page.show_dialog(box)

    # ---- words and pictures ----------------------------------------------------------------------------

    def write(self, thing: Thing | None = None):
        """Typed words, new or changed. The box is at the top, because the keyboard comes up from below."""
        async def done():
            self.app.shut(box)
            words = field.value.strip()
            if words:
                await self.place(words, thing)

        field = ft.TextField(value=thing.text if thing else "", multiline=True, min_lines=2, max_lines=5, autofocus=True,
                             text_size=26, width=680, hint_text="اكتب هنا…")
        box = ft.AlertDialog(
            rtl=True, alignment=ft.Alignment.TOP_CENTER, inset_padding=20, content=field,
            actions=[ft.FilledButton(ft.Text("حطّه على السبورة", size=20), height=54, bgcolor=NAVY, on_click=done)])
        self.app.page.show_dialog(box)

    async def place(self, words, old=None):
        desk = self.desk
        x, y, w, h = await desk.board.seen()
        if old:
            wide, high = await desk.board.measure_text(words, old.size, max(old.box[2], desk.lesson.at.size[0] * 0.7))
            desk.lesson.at.ink.replace({}, {old.id: [replace(old, text=words, box=(*old.box[:2], wide, high))]})
            desk.redraw()
            return
        size = h / 24
        wide, high = await desk.board.measure_text(words, size, w * 0.6)
        await desk.put(things=[Thing(new_id("t"), (x + (w - wide) / 2, y + (h - high) / 3, wide, high), words,
                                     desk.kit.pen.color, size)])

    async def words(self):
        """The printed words of the page, to be copied or sent."""
        page, app = self.desk.lesson.home, self.app
        if not isinstance(page, BookPage):
            app.say("دي سبورة. الكلام بيتقرا من صفحات الكتاب.")
            return
        text = await app.wait("بقرا الصفحة…", app.words(self.desk.lesson, page))
        if not text:
            app.say("ملقتش كلام في الصفحة دي." if page.pdf.known(page.number) else "الصفحة دي متصوّرة، والقراءة مش متاحة على الجهاز ده.")
            return

        def button(icon, label, action):
            async def chosen():
                app.shut(box)
                await action(field.value)

            return ft.FilledButton(ft.Text(label, size=20), icon=icon, height=56, bgcolor=NAVY, on_click=chosen)

        async def copy(words):
            await app.clipboard.set(words)
            app.say("الكلام اتنسخ.")

        # It can be cut down to the part that is wanted first.
        field = ft.TextField(value=text, multiline=True, min_lines=6, max_lines=14, text_size=22, width=900)
        box = ft.AlertDialog(rtl=True, title=f"كلام صفحة {self.desk.lesson.number(page)}", content=field,
                             actions=[button(ft.Icons.SHARE, "ابعته", app.sharer.share_text),
                                      button(ft.Icons.CONTENT_COPY, "انسخه", copy)])
        app.page.show_dialog(box)

    async def picture(self):
        files = await self.app.picker.pick_files(file_type=ft.FilePickerFileType.IMAGE, with_data=True)
        if not files:
            return
        try:
            data = files[0].bytes or await self.app.disk.run(self.app.read, files[0].path)
            name, wide, high = await self.app.disk.run(self.app.library.add_picture, self.desk.lesson, data)
        except OSError:
            self.app.say("الصورة دي مش بتفتح.")
            return
        x, y, w, h = await self.desk.board.seen()
        scale = min(w * 0.45 / wide, h * 0.6 / high)
        wide, high = wide * scale, high * scale
        await self.desk.put(things=[Thing(new_id("t"), (x + (w - wide) / 2, y + (h - high) / 2, wide, high), picture=name)])

    # ---- paper -----------------------------------------------------------------------------------------

    def papers(self):
        """On a board it changes its paper. In the book, where paper is already printed, it adds a board after the page."""
        desk, at = self.desk, self.desk.lesson.at
        new = isinstance(at, BookPage)

        def sample(kind, name):
            async def chosen():
                self.app.shut(box)
                sheet = desk.lesson.add_blank() if new else at
                sheet.paper = kind
                desk.pictures.forget(sheet)
                await desk.show(sheet)

            on = not new and at.paper == kind
            return ft.Container(
                ft.Column([ft.Image(src=jpeg(paper.picture(kind, (480, 270), 448)), width=224, height=126, border_radius=10),
                           ft.Text(name, size=18, weight=ft.FontWeight.BOLD, color=NAVY)],
                          spacing=6, horizontal_alignment=ft.CrossAxisAlignment.CENTER),
                width=244, height=180, padding=8, border_radius=16, on_click=chosen,
                border=ft.Border.all(4 if on else 1, "#1a73e8" if on else "#c3ccd8"))

        box = ft.AlertDialog(
            rtl=True, title="سبورة جديدة بعد الصفحة دي" if new else "ورق السبورة دي",
            content=ft.Container(ft.Row([sample(*p) for p in paper.PAPERS.items()], wrap=True, spacing=12, run_spacing=12), width=760))
        self.app.page.show_dialog(box)

    # ---- over the sheet --------------------------------------------------------------------------------

    def aid(self, kind):
        board = self.desk.board
        board.aids = [a for a in board.aids if a != kind] if kind in board.aids else [*board.aids, kind]
        board.update()

    def veil(self, kind):
        self.desk.board.veil = "" if self.desk.board.veil == kind else kind
        self.desk.refresh()
