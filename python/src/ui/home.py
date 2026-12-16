"""The first screen: open a book, start an empty board, or go back to a lesson."""
import flet as ft

from ui.about import About
from ui.floating import NAVY
from ui.gate import left
from ui.welcome import welcome


def home(app):
    def big(icon, text, action, filled):
        ink = "#ffffff" if filled else NAVY
        return ft.Container(
            ft.Row([ft.Icon(icon, size=44, color=ink), ft.Text(text, size=26, weight=ft.FontWeight.BOLD, color=ink)],
                   alignment=ft.MainAxisAlignment.CENTER, spacing=16),
            bgcolor=NAVY if filled else "#ffffff", border_radius=20, height=120, expand=True, ink=True, on_click=action)

    def card(key, name):
        cover = app.library.cover(key)
        picture = (ft.Image(src=cover, fit=ft.BoxFit.FIT_WIDTH, width=400) if cover
                   else ft.Icon(ft.Icons.DRAW, size=64, color="#9db4cc"))
        return ft.Container(
            ft.Column([
                ft.Container(picture, expand=True, bgcolor="#f4f7fb",
                             alignment=ft.Alignment.TOP_CENTER if cover else ft.Alignment.CENTER,
                             clip_behavior=ft.ClipBehavior.HARD_EDGE),
                ft.Row([ft.Container(ft.Text(name, size=16, weight=ft.FontWeight.BOLD, max_lines=2,
                                             overflow=ft.TextOverflow.ELLIPSIS), expand=True, padding=ft.Padding.only(right=12)),
                        ft.IconButton(ft.Icons.DELETE_OUTLINE, icon_color="#8494a7", tooltip="شيله من البرنامج",
                                      on_click=lambda: app.forget(key, name))]),
            ], spacing=0, horizontal_alignment=ft.CrossAxisAlignment.STRETCH),
            bgcolor="#ffffff", border_radius=16, clip_behavior=ft.ClipBehavior.ANTI_ALIAS,
            on_click=lambda: app.open(app.library.open, key))

    trial = ft.TextButton(ft.Text(f"نسخة تجريبية: {left(app.license)}. فعّل البرنامج", size=18, weight=ft.FontWeight.BOLD, color="#c2410c"),
                          height=50, on_click=app.activation, visible=not app.license.active)
    def item(icon, text, action):
        row = ft.Row([ft.Icon(icon, color=NAVY), ft.Text(text, size=18)], spacing=14, rtl=True)
        return ft.PopupMenuItem(row, height=54, on_click=action)

    lessons = app.library.recent()
    more = ft.PopupMenuButton(icon=ft.Icons.MORE_VERT, icon_size=32, icon_color=NAVY, tooltip="المزيد", items=[
        item(ft.Icons.MENU_BOOK, "دليل المدرس", app.guide),
        item(ft.Icons.LIGHTBULB_OUTLINE, "شرح سريع", lambda: welcome(app)),
        item(ft.Icons.INVENTORY_2_OUTLINED, "نسخة احتياطية من كل الدروس", app.stock.save),
        item(ft.Icons.SETTINGS_BACKUP_RESTORE, "رجّع الدروس من نسخة", app.stock.restore),
        item(ft.Icons.INFO_OUTLINE, "عن البرنامج", lambda: About(app))])
    fresh = ft.FilledButton(ft.Text("فيه نسخة أحدث", size=18, weight=ft.FontWeight.BOLD), icon=ft.Icons.DOWNLOAD, height=50,
                            bgcolor="#2e7d32", on_click=lambda: About(app), visible=bool(app.newer))
    out = ft.OutlinedButton(ft.Text("خروج", size=18, weight=ft.FontWeight.BOLD), icon=ft.Icons.POWER_SETTINGS_NEW, height=50,
                            style=ft.ButtonStyle(color="#c62828", side=ft.BorderSide(1.5, "#e3a5a5")), on_click=app.quit)
    cards = [card(key, name) for key, name in lessons]
    return ft.SafeArea(ft.Container(ft.Column([
        ft.Row([ft.Text("YAS PDF Studio", size=30, weight=ft.FontWeight.BOLD, color=NAVY, expand=True), app.film.button, fresh, trial, more, out],
               spacing=14),
        ft.Row([big(ft.Icons.FILE_OPEN, "افتح كتاب PDF", app.pick, True),
                big(ft.Icons.DRAW, "سبورة بيضا", lambda: app.open(app.library.add_board), False)], spacing=18),
        ft.Text("كمّل من هنا" if cards else "افتح كتاب، اختار «حوّط سؤال» من البار، وحوّط أي سؤال: هيتفتح على سبورة لوحده تحلّه عليها.",
                size=20, color="#5b6b80"),
        ft.GridView(cards, max_extent=250, child_aspect_ratio=0.8, spacing=18, run_spacing=18, expand=True),
    ], spacing=20, horizontal_alignment=ft.CrossAxisAlignment.STRETCH), padding=28, expand=True), expand=True)
