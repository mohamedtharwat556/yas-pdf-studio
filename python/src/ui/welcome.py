"""The few things worth knowing before the first lesson. Shown once, and from home whenever it is asked for."""
import flet as ft

from ui.floating import NAVY

POINTS = (
    (ft.Icons.VIEW_SIDEBAR, "البار اللي على الجنب فيه كل الأدوات", "دوس على الأداة تفتح ألوانها ومقاساتها جنبها. والبار بيتسحب لأي ناحية."),
    (ft.Icons.HIGHLIGHT_ALT, "«حوّط سؤال»", "حوّط أي سؤال في الكتاب بالقلم، ويتفتح على سبورة لوحده تحلّه عليها."),
    (ft.Icons.PINCH, "بصباعين على الصفحة", "افتحهم تكبّر، وضمّهم تصغّر، واسحبهم لفوق أو لتحت تقلب الصفحة."),
    (ft.Icons.BACK_HAND, "ضهر القلم وضهر إيدك", "من النقط التلاتة اللي تحت، عرّف السبورة عليهم مرة واحدة: ضهر القلم يكتب بلون تاني، وإيدك تمسح."),
    (ft.Icons.HOME_REPAIR_SERVICE, "زرار «أدوات»", "مسطرة ومنقلة ومؤقّت وحاسبة واختيار طالب، وتسجيل الحصة فيديو."),
)


def welcome(app):
    def point(icon, title, text):
        return ft.Row([
            ft.Container(ft.Icon(icon, size=30, color="#ffffff"), width=56, height=56, border_radius=16, bgcolor=NAVY,
                         alignment=ft.Alignment.CENTER),
            ft.Column([ft.Text(title, size=20, weight=ft.FontWeight.BOLD, color=NAVY), ft.Text(text, size=17, color="#33475b")],
                      spacing=0, tight=True, expand=True)], spacing=16)

    box = ft.AlertDialog(
        rtl=True, title=ft.Text("أهم ٥ حاجات", size=26, weight=ft.FontWeight.BOLD, color=NAVY),
        content=ft.Container(ft.Column([point(*p) for p in POINTS], tight=True, spacing=16, scroll=ft.ScrollMode.AUTO), width=720),
        actions=[ft.FilledButton(ft.Text("يلا نبدأ", size=20), height=56, width=180, bgcolor=NAVY, on_click=lambda: app.shut(box))])
    app.page.show_dialog(box)
