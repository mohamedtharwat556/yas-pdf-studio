"""What this app is: its version, its device, and the way to the seller."""
from urllib.parse import quote

import flet as ft

import update
from ui.floating import NAVY
from ui.gate import SELLER, left
from version import VERSION


class About:
    def __init__(self, app):
        self.app, found = app, app.license
        self.news = ft.Text(size=18, color="#33475b")
        self.get = ft.FilledButton(ft.Text("نزّل النسخة الجديدة", size=19), icon=ft.Icons.DOWNLOAD, height=54, bgcolor="#2e7d32",
                                   on_click=app.download, visible=False)
        if app.newer:
            self._tell(True, app.newer)

        def line(name, value):
            return ft.Row([ft.Text(name, size=19, color="#5b6b80", width=130), ft.Text(value, size=20, weight=ft.FontWeight.BOLD,
                                                                                      color=NAVY, selectable=True)])

        box = ft.AlertDialog(
            rtl=True, title=ft.Text("YAS PDF Studio", size=26, weight=ft.FontWeight.BOLD, color=NAVY),
            content=ft.Container(ft.Column([
                line("الإصدار", VERSION), line("رقم الجهاز", f"⁦{found.device}⁩"),
                line("التفعيل", "متفعّل" if found.active else f"تجربة: {left(found)}"), self.news, self.get,
            ], tight=True, spacing=14), width=560),
            actions=[ft.TextButton(ft.Text("كلّمنا على واتساب", size=19), icon=ft.Icons.CHAT, height=54, on_click=self.write),
                     ft.TextButton(ft.Text("شوف لو فيه أحدث", size=19), icon=ft.Icons.UPDATE, height=54, on_click=self.look),
                     ft.FilledButton(ft.Text("تمام", size=20), height=54, width=110, bgcolor=NAVY, on_click=lambda: app.shut(box))])
        app.page.show_dialog(box)

    def _tell(self, known, newer):
        self.news.value = (f"فيه نسخة أحدث: {newer.version}. بتتسطّب فوق دي، ودروسك بتفضل زي ما هي." if newer else
                           "معاك أحدث نسخة." if known else "معرفتش أوصل للإنترنت. جرّب لما يكون فيه نت.")
        self.get.visible = bool(newer)

    async def look(self):
        self.news.value = "بشوف…"
        self.news.update()
        known, self.app.newer = await update.look()
        self._tell(known, self.app.newer)
        self.app.page.update()

    async def write(self):
        text = f"السلام عليكم، عندي سؤال عن YAS PDF Studio. الإصدار: {VERSION}. رقم الجهاز: {self.app.license.device}"
        await self.app.browser.launch_url(f"https://wa.me/{SELLER}?text={quote(text)}")
