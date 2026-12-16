"""What can be done with what is picked out on the sheet, on a small bar beside it."""
from dataclasses import replace

import flet as ft

from lesson.ink import Stroke
from lesson.sheets import new_id
from lesson.things import Way
from ui.floating import NAVY, SHADOW, css
from ui.tools import Pen


class Chosen:
    WIDTH, HEIGHT = 446, 62

    def __init__(self, desk):
        self.desk, self.strokes, self.things = desk, [], []

        def button(icon, tip, action, ink=NAVY):
            return ft.IconButton(icon, tooltip=tip, icon_size=28, width=52, height=52, icon_color=ink, on_click=action)

        def color(argb):
            return ft.Container(width=38, height=38, border_radius=38, bgcolor=css(argb), border=ft.Border.all(1, "#c3ccd8"),
                                on_click=lambda: self.paint(argb))

        self.edit = button(ft.Icons.EDIT_NOTE, "عدّل الكلام", self.rewrite)
        self.colors = [color(argb) for argb in Pen.colors]
        self.bar = ft.Container(
            ft.Row([button(ft.Icons.DELETE_OUTLINE, "امسحه", self.delete, "#c62828"),
                    button(ft.Icons.CONTENT_COPY, "انسخه", self.copy), self.edit, *self.colors],
                   spacing=6, alignment=ft.MainAxisAlignment.CENTER),
            width=self.WIDTH, height=self.HEIGHT, bgcolor="#ffffff", border_radius=31, shadow=SHADOW, visible=False)

    @property
    def ink(self):
        return self.desk.lesson.at.ink

    def picked(self):
        """(strokes, things) that are picked out and still on the sheet."""
        return ([s for s in self.ink.strokes if s.id in self.strokes], [t for t in self.ink.things if t.id in self.things])

    def placed(self, e):
        """The board says what is picked out now, and where it lies on the glass."""
        self.strokes, self.things, x, y, w, h = e.data
        self.bar.visible = bool(self.strokes or self.things)
        if self.bar.visible:
            words = [t for t in self.picked()[1] if t.text]
            self.edit.visible = len(words) == len(self.things) == 1 and not self.strokes
            for dot in self.colors:
                dot.visible = bool(words or self.strokes)  # a picture has its own
            page = self.desk.page
            above, below = y - self.HEIGHT - 24, y + h + 30
            left, right = self.desk.side.taken
            self.bar.left = max(left + 8, min(page.width - right - self.WIDTH - 8, x + w / 2 - self.WIDTH / 2))
            self.bar.top = max(8, min(page.height - self.HEIGHT - 8, above if above > 8 else below))
        self.bar.update()

    def hide(self):
        if self.bar.visible:
            self.bar.visible = False
            self.bar.update()

    # ---- what it does ----------------------------------------------------------------------------------

    def delete(self):
        self.ink.replace({id_: [] for id_ in self.strokes}, {id_: [] for id_ in self.things})
        self.desk.redraw()

    async def copy(self):
        strokes, things = self.picked()
        way, first = Way(28, 28), self.ink.next_id
        await self.desk.put([Stroke(first + i, s.argb, s.width, s.moved(way).points, s.sharp) for i, s in enumerate(strokes)],
                            [replace(t.moved(way), id=new_id("t")) for t in things])

    def paint(self, argb):
        strokes, things = self.picked()
        # A highlighter keeps the light touch it was drawn with.
        self.ink.replace({s.id: [Stroke(s.id, s.argb & 0xFF000000 | argb & 0xFFFFFF, s.width, s.points, s.sharp)] for s in strokes},
                         {t.id: [replace(t, argb=argb)] for t in things if t.text})
        self.desk.redraw()

    def rewrite(self):
        self.desk.bag.write(self.picked()[1][0])
