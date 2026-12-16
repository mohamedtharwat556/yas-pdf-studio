"""The copy of every lesson that outlives the device."""
import shutil
import time

import flet as ft

from lesson import backup
from ui.film import PLACE
from ui.floating import NAVY
from ui.send import scratch


class Stock:
    def __init__(self, app):
        self.app = app

    async def make(self):
        """The file and how many lessons are in it, or None after saying why there is none."""
        if not self.app.library.recent():
            self.app.say("لسه مفيش دروس على الجهاز.")
            return None
        path = scratch("stock") / time.strftime("نسخة دروس YAS %Y-%m-%d %H.%M.zip")
        try:
            count = await self.app.wait("بجمع الدروس…", self.app.disk.run(backup.pack, self.app.library, path))
        except OSError:
            self.app.say("النسخة متعملتش: مفيش مساحة كفاية على الجهاز.")
            return None
        return path, count

    async def save(self):
        made = await self.make()
        if not made:
            return
        path, count = made

        def button(icon, label, action):
            async def chosen():
                self.app.shut(box)
                await action()

            return ft.FilledButton(ft.Text(label, size=20), icon=icon, height=58, bgcolor=NAVY, on_click=chosen)

        async def keep():
            if await self.app.wait("بحفظ…", self.app.device.keep(path.name, "application/zip", str(path))):
                self.app.say(f"النسخة اتحفظت في {PLACE}. انقلها على فلاشة.")
            elif self.app.page.platform.is_desktop():
                place = await self.app.picker.save_file(file_name=path.name)
                if place:
                    shutil.copyfile(path, place)
                    self.app.say("النسخة اتحفظت.")
            else:
                await share()

        async def share():
            await self.app.sharer.share_files([ft.ShareFile.from_path(str(path), name=path.name)])

        box = ft.AlertDialog(rtl=True, title="النسخة جاهزة", content=ft.Text(
            f"فيها {count} درس بكل اللي مكتوب عليهم، وحجمها {path.stat().st_size / 1e6:.1f} ميجا.\n"
            "سيبها على فلاشة أو على الدرايف بتاعك، عشان لو الجهاز اتمسح.", size=20),
            actions=[button(ft.Icons.SHARE, "ابعتها", share), button(ft.Icons.SAVE_ALT, "احفظها على الجهاز", keep)])
        self.app.page.show_dialog(box)

    async def choose(self):
        path = scratch("stock") / "chosen.zip"
        # A copy that came through a chat is often called a stream of bytes.
        found = await self.app.device.pick(str(path), ["application/zip", "application/x-zip-compressed", "application/octet-stream"])
        if found is None:
            files = await self.app.picker.pick_files(allowed_extensions=["zip"], file_type=ft.FilePickerFileType.CUSTOM)
            return files and files[0].path
        return found and path

    async def restore(self):
        try:
            path = await self.choose()
        except RuntimeError:  # taken away, or still on the internet
            self.app.say("الملف مبيتقراش. انسخه على الجهاز الأول، وجرّب تاني.")
            return
        if not path:
            return
        try:
            came, here = await self.app.wait("برجّع الدروس…", self.app.disk.run(backup.unpack, self.app.library, path))
        except backup.NotOurs:
            self.app.say("الملف ده مش نسخة دروس من البرنامج.")
            return
        except OSError:
            self.app.say("الدروس مرجعتش: مفيش مساحة كفاية على الجهاز.")
            return
        self.app.front()
        self.app.say(f"رجع {came} درس." + (f" و{here} كانوا موجودين زي ما هما." if here else ""))
