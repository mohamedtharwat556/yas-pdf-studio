"""A timer for a task in class, and a stopwatch."""
import asyncio
import math
import time

import flet as ft

from ui.floating import NAVY, Panel


class Clock(Panel):
    MINUTES = (1, 2, 3, 5, 10, 15)

    def __init__(self, desk, on_close):
        self.desk = desk
        self.total, self.kept, self.since = None, 0, None  # seconds to count down, or None to count up
        self.face = ft.Text(size=84, weight=ft.FontWeight.BOLD, text_align=ft.TextAlign.CENTER, height=122)
        self.go = ft.IconButton(icon_size=40, width=72, height=60, icon_color="#ffffff", bgcolor=NAVY, on_click=self.toggle)
        more = ft.OutlinedButton(ft.Text("+ دقيقة", size=18), height=54, on_click=self.longer)
        again = ft.IconButton(ft.Icons.REPLAY, icon_size=32, width=60, height=60, icon_color=NAVY,
                              on_click=lambda: self.start(self.total))
        chips = [self._chip(str(m), m * 60) for m in self.MINUTES] + [self._chip("عدّاد", None)]
        content = ft.Column([
            self.face,
            ft.Row([again, self.go, more], alignment=ft.MainAxisAlignment.CENTER, spacing=14),
            ft.Row(chips, alignment=ft.MainAxisAlignment.CENTER, spacing=6),
        ], horizontal_alignment=ft.CrossAxisAlignment.STRETCH, spacing=8)
        super().__init__("مؤقّت: اختار كام دقيقة", content, (450, 322), (0.5, 0.06), on_close)
        self.dress()
        self.ticking = asyncio.create_task(self._tick())

    def _chip(self, text, seconds):
        return ft.Container(ft.Text(text, size=20, weight=ft.FontWeight.BOLD, color=NAVY), height=50, bgcolor="#eef3f9",
                            width=78 if seconds is None else 50, border_radius=25, alignment=ft.Alignment.CENTER,
                            on_click=lambda: self.start(seconds))

    @property
    def spent(self):
        return self.kept + (time.monotonic() - self.since if self.since else 0)

    @property
    def over(self):
        return self.total is not None and self.spent >= self.total

    def dress(self):
        seconds = int(self.spent) if self.total is None else max(0, math.ceil(self.total - self.spent))
        hours, minutes = seconds // 3600, seconds // 60 % 60
        self.face.value = (f"{hours}:" if hours else "") + f"{minutes:02}:{seconds % 60:02}"
        self.face.color = "#c62828" if self.over else NAVY
        self.go.icon = ft.Icons.PAUSE if self.since else ft.Icons.PLAY_ARROW

    def _show(self):
        self.dress()
        self.control.update()

    def start(self, seconds):
        self.total, self.kept, self.since = seconds, 0, time.monotonic()
        self._show()

    def toggle(self):
        if self.over:
            self.start(self.total)
            return
        self.kept, self.since = self.spent, None if self.since else time.monotonic()
        self._show()

    def longer(self):
        if self.total is not None:
            self.total, self.kept, self.since = max(0, self.total - self.spent) + 60, 0, time.monotonic()
            self._show()

    async def _tick(self):
        while True:
            await asyncio.sleep(0.2)
            if self.since and self.over:
                self.kept, self.since = self.total, None
                self._show()
                await self._call()
            elif self.since:
                before = self.face.value
                self.dress()
                if self.face.value != before:
                    self.face.update()

    async def _call(self):
        """Three calls, with the panel flashing for a class too loud to hear them."""
        box = self.control.content
        for _ in range(3):
            await self.desk.app.device.beep()
            for box.bgcolor in ("#ffd9d9", "#ffffff"):
                box.update()
                await asyncio.sleep(0.35)

    def close(self):
        super().close()
        self.ticking.cancel()
