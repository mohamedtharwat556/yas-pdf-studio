"""YAS PDF Studio: circle a question in the book, and solve it on a board of its own."""
import asyncio
import functools
import os
import time
from pathlib import Path

import flet as ft
from yas_board import Device

import update
from calculator.machine import Machine
from lesson.library import Library
from lesson.pdf import Engine, OpenError
from lesson.read import Reader
from license import Till
from ui.desk import Desk
from ui.film import Film
from ui.gate import Gate
from ui.home import home
from ui.stock import Stock
from ui.floating import NAVY
from ui.tools import Kit
from ui.welcome import welcome

AWAY = {ft.AppLifecycleState.HIDE, ft.AppLifecycleState.PAUSE, ft.AppLifecycleState.INACTIVE}


def once(job):
    """A second tap right behind the first is the same tap: it must not open or leave twice."""
    @functools.wraps(job)
    async def tapped(app, *args):
        now = time.monotonic()
        if now - app.tapped > 0.6:
            app.tapped = now
            await job(app, *args)
    return tapped


class App:
    def __init__(self, page: ft.Page):
        self.page = page
        self.library = Library(os.getenv("FLET_APP_STORAGE_DATA") or Path.home() / ".yas-pdf-studio")
        self.kit = Kit(self.library.settings.get("kit", {}))
        self.students = self.library.settings.get("students", {"names": "", "count": 30})
        self.welcomed = self.library.settings.get("welcomed", False)
        self.newer = None  # a version worth downloading
        self.at_home = False
        self.pdf, self.disk, self.reading, self.reader = Engine(), Engine(), Engine(), Reader()
        self.desk, self.license, self.tapped = None, None, 0
        self.machine = Machine()  # the calculator, which remembers whatever lesson is open
        self.picker, self.sharer, self.awake = ft.FilePicker(), ft.Share(), ft.Wakelock()
        self.browser, self.clipboard = ft.UrlLauncher(), ft.Clipboard()
        self.film, self.stock = Film(self), Stock(self)
        self.device = Device(on_ended=lambda e: self.film.ended(e.data))
        page.services += [self.picker, self.sharer, self.awake, self.browser, self.clipboard, self.device]
        self.till = Till(self.library.root, self.device)

        page.title, page.padding, page.spacing, page.rtl = "YAS PDF Studio", 0, 0, True
        page.horizontal_alignment = ft.CrossAxisAlignment.STRETCH
        page.bgcolor = "#e9eef5"
        page.fonts = {"Cairo": "fonts/Cairo.ttf"}
        page.theme = ft.Theme(color_scheme_seed=NAVY, font_family="Cairo")
        page.theme_mode = ft.ThemeMode.LIGHT
        page.on_resize, page.on_keyboard_event = self.resized, self.key
        page.on_app_lifecycle_state_change = self.life
        # Flet answers any unhandled error by replacing the whole screen. In front of a class the lesson has to stay up.
        page.session.error = lambda _: self.say("الحركة دي ماكملتش. شغلك زي ما هو، جرّبها تاني.")
        page.views[0].on_confirm_pop = self.back

    async def start(self):
        self.page.update()  # the app's own color from the first moment, not a white flash
        await self.check()
        self.front()
        await self.till.mark()
        self.watching = asyncio.create_task(self._watch())

    async def _watch(self):
        """A board left on for days still comes to the end of its trial, and still hears of a newer version."""
        looked = None
        while True:
            if looked is None or time.monotonic() - looked > 12 * 3600:
                known, self.newer = await update.look()
                looked = time.monotonic() if known else looked
                if self.newer and self.at_home:
                    self.front()
            await asyncio.sleep(900)
            was = self.license.open
            await self.check()
            await self.till.mark()
            if self.license.open != was and not self.desk:
                self.front()

    async def check(self, code=None):
        """Reads the trial again, and tries a code if one was typed. A lesson that is open is never interrupted."""
        self.license = await self.till.look(code)

    def front(self):
        """Home, or where the app is activated once the trial is over."""
        self.at_home = self.license.open
        self.put(home(self) if self.license.open else Gate(self).view)

    def activation(self):
        self.at_home = False
        self.put(Gate(self).view)

    def put(self, view):
        self.page.controls = [view]
        self.page.views[0].can_pop = self.desk is None  # the device's own back button leaves the app only from home
        self.page.update()

    # ---- going in and out of a lesson ------------------------------------------------------------------

    @once
    async def pick(self):
        files = await self.picker.pick_files(allowed_extensions=["pdf"], file_type=ft.FilePickerFileType.CUSTOM, with_data=True)
        if files:
            data = files[0].bytes or await self.disk.run(self.read, files[0].path)
            await self.enter(self.library.add_book, data, files[0].name)

    @once
    async def open(self, job, *args):
        await self.enter(job, *args)

    async def enter(self, job, *args):
        try:
            lesson = await self.wait("بفتح…", self.pdf.run(job, *args))
        except OpenError:
            self.say("الملف ده مش بيفتح: يا إما بايظ، يا إما عليه باسورد.")
            return
        except OSError:
            self.say("معرفتش أفتح الدرس: الملف مش موجود أو مفيش مساحة على الجهاز.")
            return
        self.desk, self.at_home = Desk(self, lesson), False
        self.put(self.desk.view)
        await self.desk.show(lesson.at)
        if not self.welcomed:
            self.welcomed = True
            self.save_settings()
            welcome(self)
        await self.awake.enable()

    @once
    async def leave(self):
        desk, self.desk = self.desk, None
        desk.put_away()
        await desk.save()
        await self.check()
        self.front()
        await self.pdf.run(desk.lesson.close)
        await self.awake.disable()

    @once
    async def quit(self):
        """Out of the app for good, once everything is on the disk."""
        if self.film.since:
            await self.film.stop()
        await self.disk.run(lambda: None)  # whatever was still being written before this is done by now
        await self.device.quit()

    async def guide(self):
        """The teacher's guide opens like any book, so it can be written on while trying things out."""
        await self.open(lambda: self.library.add_book((Path(__file__).parent / "guide.pdf").read_bytes(), "دليل المدرس.pdf"))

    async def download(self):
        await self.browser.launch_url(self.newer.link)

    async def back(self):
        await self.page.views[0].confirm_pop(False)
        if self.desk:
            await self.desk.back()

    @once
    async def forget(self, key, name):
        if await self.sure(f"«{name}» هيتشال من البرنامج بكل اللي مكتوب عليه. الملف الأصلي مش هيتلمس.", "شيله"):
            await self.disk.run(self.library.delete, key)
            self.front()

    @staticmethod
    def read(path):
        return Path(path).read_bytes()

    async def words(self, lesson, page):
        """The words of a page of a book, read off it if they are not in the file."""
        if not await self.pdf.run(page.pdf.known, page.number) and self.reader.possible:
            scale = self.reader.LONG / max(page.size)
            image = await self.pdf.run(page.pdf.picture, page.number, page.size[0] * scale)
            await self.pdf.run(self.library.remember, lesson, page, await self.reading.run(self.reader.read, image, scale))
        return await self.pdf.run(page.pdf.text, page.number)

    # ---- the device ------------------------------------------------------------------------------------

    async def resized(self):
        if self.desk:
            await self.desk.resized()

    async def key(self, e):
        # What is typed into a box is meant for the box.
        typing = any(isinstance(d, ft.AlertDialog) and d.open for d in self.page._dialogs.controls)
        if self.desk and not typing:
            await self.desk.key(e)

    async def life(self, e):
        if self.desk and e.state in AWAY:
            await self.desk.save()

    def save_settings(self):
        values = {"kit": self.kit.state(), "spots": self.desk.spots, "students": self.students, "welcomed": self.welcomed}
        asyncio.create_task(self.disk.run(self.library.save_settings, values))

    # ---- talking to the teacher ------------------------------------------------------------------------

    def say(self, text):
        # In the middle, not across the whole bottom: the bar that turns pages stays in reach.
        self.page.show_dialog(ft.SnackBar(ft.Text(text, size=20, text_align=ft.TextAlign.CENTER),
                                          behavior=ft.SnackBarBehavior.FLOATING, width=min(760, self.page.width - 40)))

    @staticmethod
    def shut(box):
        """This one, not whatever opened last: a message may have come up over it."""
        box.open = False
        box.update()

    async def wait(self, text, job):
        """Shows what is being waited for, but only if it takes long enough to notice."""
        job = asyncio.ensure_future(job)
        await asyncio.wait([job], timeout=0.3)
        if job.done():
            return job.result()
        box = ft.AlertDialog(modal=True, rtl=True, content=ft.Row([ft.ProgressRing(), ft.Text(text, size=20)], tight=True, spacing=20))
        self.page.show_dialog(box)
        try:
            return await job
        finally:
            self.shut(box)

    async def sure(self, question, yes):
        answer = asyncio.get_running_loop().create_future()

        def reply(value):
            if not answer.done():
                answer.set_result(value)
                self.shut(box)

        def dismissed():
            if not answer.done():
                answer.set_result(False)

        box = ft.AlertDialog(
            rtl=True, content=ft.Text(question, size=20), on_dismiss=dismissed,
            actions=[ft.TextButton(ft.Text("لأ", size=20), height=54, width=110, on_click=lambda: reply(False)),
                     ft.FilledButton(ft.Text(yes, size=20), height=54, width=110, bgcolor="#c62828", on_click=lambda: reply(True))])
        self.page.show_dialog(box)
        return await answer


async def main(page: ft.Page):
    ft.context.disable_auto_update()
    await App(page).start()


if __name__ == "__main__":
    ft.run(main)
