"""Where the app is activated: opened from home during the trial, and instead of home once it is over."""
from urllib.parse import quote

import flet as ft

from ui.floating import NAVY

SELLER = "201101267185"  # the seller's WhatsApp


class Gate:
    def __init__(self, app):
        self.app, found = app, app.license
        self.code = ft.TextField(label="كود التفعيل", hint_text="YAS-…", text_size=24, text_align=ft.TextAlign.CENTER, width=520,
                                 label_style=ft.TextStyle(size=20), error_style=ft.TextStyle(size=18), on_submit=self.activate,
                                 capitalization=ft.TextCapitalization.CHARACTERS, autocorrect=False, enable_suggestions=False)
        over = not found.open
        rows = [
            ft.Text("الفترة التجريبية خلصت" if over else f"نسخة تجريبية: {left(found)}", size=28, weight=ft.FontWeight.BOLD, color=NAVY),
            ft.Text("ملفاتك وكل اللي كتبته موجودين زي ما هما. ابعت رقم الجهاز، وهيوصلك كود تفعيل للجهاز ده." if over else
                    "ابعت رقم الجهاز، وهيوصلك كود تفعيل للجهاز ده.", size=19, color="#33475b", text_align=ft.TextAlign.CENTER),
            ft.Container(ft.Text(f"⁦{found.device}⁩", size=34, weight=ft.FontWeight.BOLD, color=NAVY, selectable=True),
                         bgcolor="#eef3f9", border_radius=16, padding=ft.Padding(28, 10, 28, 10)),
            ft.OutlinedButton(ft.Text("ابعت رقم الجهاز على واتساب", size=19), icon=ft.Icons.CHAT, height=56, on_click=self.send),
            self.code,
            ft.Row([ft.FilledButton(ft.Text("فعّل", size=22), height=60, width=200, bgcolor=NAVY, on_click=self.activate),
                    ft.TextButton(ft.Text("خروج" if over else "بعدين", size=20), height=60, width=120, on_click=app.quit if over else app.front)],
                   alignment=ft.MainAxisAlignment.CENTER, spacing=12),
        ]
        card = ft.Container(ft.Column(rows, tight=True, spacing=20, horizontal_alignment=ft.CrossAxisAlignment.CENTER),
                            width=640, bgcolor="#ffffff", border_radius=24, padding=32)
        # Scrolls, so that the keyboard never hides the field.
        self.view = ft.Container(ft.Column([card], scroll=ft.ScrollMode.AUTO, tight=True), alignment=ft.Alignment.CENTER, expand=True, padding=16)

    async def send(self):
        text = f"السلام عليكم، عايز أفعّل YAS PDF Studio. رقم الجهاز: {self.app.license.device}"
        await self.app.browser.launch_url(f"https://wa.me/{SELLER}?text={quote(text)}")

    async def activate(self):
        await self.app.check(self.code.value or "")
        if self.app.license.active:
            self.app.front()
            self.app.say("البرنامج اتفعّل على الجهاز ده. شكرًا ليك.")
        else:
            self.code.error = "الكود ده مش للجهاز ده. راجعه حرف حرف."
            self.code.update()


def left(found):
    return {1: "فاضل أقل من يوم", 2: "فاضل يومين"}.get(found.days, f"فاضل {found.days} أيام")
