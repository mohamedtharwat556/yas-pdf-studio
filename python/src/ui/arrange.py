"""Putting the sheets in order: touch the ones that are meant, then say what to do with them."""
import flet as ft

from lesson.pdf import OpenError
from lesson.sheets import BookPage
from ui.floating import NAVY


class Arrange:
    KINDS = ["pdf", "jpg", "jpeg", "png", "webp"]

    def __init__(self, pages):
        self.pages, self.desk, self.lesson, self.app = pages, pages.desk, pages.lesson, pages.desk.app
        self.picked, self.placing = [], False

        def button(icon, text, action, ink=NAVY):
            return ft.FilledButton(ft.Text(text, size=19), icon=icon, height=58, bgcolor="#ffffff", color=ink, on_click=action)

        self.on_picked = [button(ft.Icons.OPEN_WITH, "انقلها", self.place), button(ft.Icons.ROTATE_RIGHT, "لفّها", self.turn),
                          button(ft.Icons.CONTENT_COPY, "كرّرها", self.copy),
                          button(ft.Icons.DELETE_OUTLINE, "شيلها", self.take_out, "#c62828")]
        self.last = button(ft.Icons.LAST_PAGE, "في الآخر خالص", lambda: self.put(None))
        self.join = button(ft.Icons.NOTE_ADD, "ضيف ملف أو صور", self.add)
        self.back = button(ft.Icons.RESTORE_PAGE, "", self.bring_back)
        self.note = ft.Text(size=20, color="#33475b", weight=ft.FontWeight.BOLD, expand=True)
        done = ft.FilledButton(ft.Text("تمام", size=20), height=58, width=120, bgcolor=NAVY, on_click=pages.arrange)
        self.bar = ft.Row([self.note, *self.on_picked, self.last, self.join, self.back, done], spacing=12)
        self.dress()

    def dress(self):
        some, away = bool(self.picked) and not self.placing, len(self.lesson.away)
        for button in self.on_picked:
            button.visible = some
        # The buttons keep their places however many are picked out: a finger may already be on its way to one.
        self.on_picked[1].disabled = not any(isinstance(s, BookPage) for s in self.picked)
        self.last.visible = self.placing
        self.join.visible = not self.placing
        self.back.visible = not self.placing and not self.picked and away > 0
        self.back.content.value = f"رجّع اللي اتشال ({away})"
        self.note.value = ("المس الصفحة اللي هيتحطّوا قبلها" if self.placing else f"اخترت {len(self.picked)}" if self.picked
                           else "المس الصفحات اللي عايز تنقلها أو تشيلها")

    async def shown(self, at=None):
        """After a change. Keeps the place on the screen unless there is a sheet to go to."""
        self.desk.changed()
        self.dress()
        if at:
            await self.pages.start(at)
        else:
            await self.pages.show(self.pages.first)

    def wrote(self, sheets):
        for sheet in sheets:
            self.desk.unsaved[sheet.id] = sheet.ink.strokes

    async def touched(self, sheet):
        if self.placing:
            if sheet not in self.picked:
                await self.put(sheet)
            return
        if sheet in self.picked:
            self.picked.remove(sheet)
        else:
            self.picked.append(sheet)
        self.dress()
        await self.pages.show(self.pages.first)

    async def place(self):
        self.placing = True
        self.dress()
        self.bar.update()

    async def put(self, before):
        """Moves what is picked out, and shows it where it went."""
        self.lesson.move(self.picked, before)
        first = next(s for s in self.lesson.sheets if s in self.picked)
        self.picked, self.placing = [], False
        await self.shown(first)

    async def turn(self):
        changed = await self.app.pdf.run(self.lesson.turn, self.picked)
        for sheet in changed:
            self.pages.pictures.forget(sheet)
            self.desk.pictures.forget(sheet)
        self.wrote(changed)
        await self.shown()  # still picked out, because one turn is often not enough

    async def copy(self):
        twins = self.lesson.copy(self.picked)
        self.wrote(twins)
        self.picked = []
        await self.shown(twins[0])

    async def take_out(self):
        if len(self.picked) == len(self.lesson.sheets):
            self.app.say("لازم تفضل صفحة واحدة على الأقل.")
            return
        self.lesson.take_out(self.picked)
        self.picked = []
        await self.shown()

    async def bring_back(self):
        _, first = self.lesson.away[0]
        self.lesson.bring_back()
        await self.shown(first)

    async def add(self):
        """The pages of other files go after the ones that are picked out, or else after the one that was open."""
        after = next((s for s in reversed(self.lesson.sheets) if s in self.picked), self.lesson.home)
        files = await self.app.picker.pick_files(allowed_extensions=self.KINDS, file_type=ft.FilePickerFileType.CUSTOM,
                                                 allow_multiple=True, with_data=True)
        if not files:
            return

        async def work():
            data = [f.bytes or await self.app.disk.run(self.app.read, f.path) for f in files]
            return await self.app.pdf.run(self.app.library.join, self.lesson, data, after)

        try:
            new = await self.app.wait("بضيف الملف…", work())
        except OpenError:
            self.app.say("فيه ملف مش بيفتح: يا إما بايظ، يا إما عليه باسورد.")
            await self.shown()
            return
        except OSError:
            self.app.say("معرفتش أضيف الملف: مفيش مساحة على الجهاز.")
            return
        self.picked = []
        await self.shown(new[0])
