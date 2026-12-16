"""Picks a student at random, and nobody twice until everybody has had a turn."""
import asyncio
import random

import flet as ft

from ui.floating import NAVY, Panel


class Names(Panel):
    def __init__(self, desk, on_close):
        self.app, self.busy = desk.app, False
        self.face = ft.Text("؟", size=64, weight=ft.FontWeight.BOLD, color=NAVY, text_align=ft.TextAlign.CENTER,
                            max_lines=2, overflow=ft.TextOverflow.ELLIPSIS)
        self.note = ft.Text(size=17, color="#5b6b80", text_align=ft.TextAlign.CENTER)
        pick = ft.FilledButton(ft.Text("اختار", size=24, weight=ft.FontWeight.BOLD), height=62, width=220, bgcolor=NAVY, on_click=self.pick)
        edit = ft.IconButton(ft.Icons.EDIT_NOTE, icon_size=34, width=62, height=62, icon_color=NAVY, tooltip="الأسامي", on_click=self.edit)
        content = ft.Column([
            ft.Container(self.face, height=150, alignment=ft.Alignment.CENTER),
            self.note,
            ft.Row([pick, edit], alignment=ft.MainAxisAlignment.CENTER, spacing=12),
        ], horizontal_alignment=ft.CrossAxisAlignment.STRETCH, spacing=8)
        super().__init__("مين هيجاوب؟", content, (460, 330), (0.5, 0.06), on_close)
        self.again()

    def everyone(self):
        """The names typed in, or numbers when there are none."""
        kept = self.app.students
        return [n.strip() for n in kept["names"].splitlines() if n.strip()] or [str(n) for n in range(1, kept["count"] + 1)]

    def again(self):
        self.left = self.everyone()
        self.note.value = f"عددهم {len(self.left)}"

    async def pick(self):
        if self.busy:
            return
        self.busy, everyone = True, self.everyone()
        if not self.left:
            self.again()
        chosen = self.left.pop(random.randrange(len(self.left)))
        for i in range(12):
            self._say(random.choice(everyone), "#8fa6bd")
            await asyncio.sleep(0.04 + i * 0.008)
            if self.closed:
                return
        self.note.value = f"باقي {len(self.left)} من {len(everyone)}" if self.left else "كلهم جاوبوا. المرة الجاية من الأول."
        self._say(chosen, NAVY)
        self.busy = False

    def _say(self, name, color):
        self.face.value, self.face.color, self.face.size = name, color, 64 if len(name) < 12 else 44
        self.control.update()

    def edit(self):
        def done():
            count = number.value.strip()
            self.app.students = {"names": names.value, "count": max(1, min(200, int(count))) if count.isdecimal() else 30}
            self.app.save_settings()
            self.again()
            self.app.shut(box)
            self._say("؟", NAVY)

        kept = self.app.students
        names = ft.TextField(value=kept["names"], label="الأسامي: كل اسم في سطر", multiline=True, min_lines=5, max_lines=7,
                             text_size=20, width=560)
        number = ft.TextField(value=str(kept["count"]), label="أو من غير أسامي: عدد الطلبة", text_size=20, width=560,
                              keyboard_type=ft.KeyboardType.NUMBER)
        box = ft.AlertDialog(
            rtl=True, alignment=ft.Alignment.TOP_CENTER, inset_padding=16, scrollable=True,
            content=ft.Column([names, number], tight=True, spacing=14),
            actions=[ft.FilledButton(ft.Text("تمام", size=20), height=54, width=130, bgcolor=NAVY, on_click=done)])
        self.app.page.show_dialog(box)
