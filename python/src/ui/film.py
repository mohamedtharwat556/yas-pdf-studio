"""Films the lesson: the board and the teacher's voice, for students who were away."""
import asyncio
import time

import flet as ft

PLACE = "Documents ← YAS PDF Studio"


class Film:
    def __init__(self, app):
        self.app, self.since, self.ticking = app, None, None
        self.time = ft.Text(size=18, weight=ft.FontWeight.BOLD)
        # One button, shown by whichever screen is up, because a lesson may move from one book to another.
        self.button = ft.FilledButton(ft.Row([ft.Icon(ft.Icons.STOP_CIRCLE, size=26), self.time], spacing=8, tight=True),
                                      height=54, bgcolor="#c62828", on_click=self.stop, visible=False)

    @property
    def possible(self):
        return self.app.page.platform == ft.PagePlatform.ANDROID

    async def start(self):
        name = time.strftime("حصة %Y-%m-%d %H.%M.mp4")
        answer = await self.app.device.record(name)
        if not answer:
            self.app.say("التسجيل مابدأش. لو طلب إذن، وافق عليه وجرّب تاني.")
            return
        if answer == "silent":
            self.app.say("بيسجّل من غير صوت: المايك مش مسموح بيه.")
        self.since = time.monotonic()
        self.ticking = asyncio.create_task(self._tick())

    async def toggle(self):
        await (self.stop() if self.since else self.start())

    async def stop(self):
        self.ended(await self.app.device.stop())

    def ended(self, name):
        if not self.since:
            return
        self.ticking.cancel()
        self.since, self.button.visible = None, False
        self.app.page.update()
        self.app.say(f"الفيديو اتحفظ في {PLACE}" if name else "الفيديو متحفظش.")

    async def _tick(self):
        while True:
            seconds = int(time.monotonic() - self.since)
            self.time.value = f"{seconds // 60:02}:{seconds % 60:02}"
            if self.button.visible:
                self.time.update()
            else:
                self.button.visible = True
                self.app.page.update()
            await asyncio.sleep(1)
