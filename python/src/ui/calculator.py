"""The scientific calculator, as the one in the students' hands. What comes out of it goes on the board, and a sum with X is drawn there."""
import asyncio
import math
import re

import flet as ft

from calculator.body import GLASS, HIGH, WIDE, key_at, place
from calculator.dots import paint
from calculator.numbers import CalcError
from calculator.shown import flat
from calculator.written import picture
from lesson.ink import Stroke, floats
from lesson.paper import centre
from lesson.plot import RANGE, SIDE, UNIT, axes, curve
from lesson.sheets import Board, new_id
from lesson.things import Thing
from ui.floating import NAVY, SHADOW, Movable
from ui.tools import Pen

STRIP, GAP, KEYS_FROM = 46, 6, 172  # the strip over it, and how far down the keys begin
UNDER = 92  # what the bar at the bottom of the glass takes
PLAIN = {*"0123456789.+−×÷=()", "neg"}  # with nothing else in it, it goes on the board as words, which can be changed there
MEANS = {
    "Math ERROR": "مالهاش ناتج: قسمة على صفر مثلاً، أو رقم برّه الحدود.",
    "Syntax ERROR": "مكتوبة غلط. دوس سهم يمين أو شمال وهتقف عند الغلطة.",
    "Argument ERROR": "الأرقام اللي جوّه الدالة مش مناسبة ليها.",
    "Dimension ERROR": "مقاس المصفوفات أو المتجهات مش راكب على بعضه.",
    "Variable ERROR": "المعادلة لازم يكون فيها X عشان تتحل.",
    "Can't Solve": "ملقتش حل. جرّب تبدأ من رقم تاني.",
    "Insufficient MEM": "الجدول طويل زيادة. كبّر الخطوة (Step).",
    "Time Out": "الحسبة طوّلت ووقفت من غير ناتج.",
    "Stack ERROR": "المسألة متداخلة زيادة. قسّمها على مرتين.",
}


def raised(text):
    """Powers as they are written by hand: x² instead of x^(2)."""
    return re.sub(r"\^\(?(\d+)\)?(?![\d.(])", lambda m: m[1].translate(str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")), text)


class Calculator(Movable):
    closed = False

    def __init__(self, desk, on_close):
        self.desk, self.machine = desk, desk.app.machine
        self.keys, self.busy, self.touches, self.trouble = [], False, 0, ""
        self.scale = s = max(0.6, min(1.35, (desk.page.height - STRIP - GAP - UNDER) / HIGH))
        left, top, wide, high = (v * s for v in GLASS)
        self.sharp = max(4, min(10, math.ceil(wide * (desk.page.media.device_pixel_ratio or 1) / 100)))
        self.glass = ft.Image(src=self._shown(), left=left, top=top, width=wide, height=high, fit=ft.BoxFit.FILL, gapless_playback=True)
        self.light = ft.Container(bgcolor="#55ffffff", visible=False)
        touch = ft.GestureDetector(left=0, right=0, top=KEYS_FROM * s, bottom=0, on_pan_down=self.touch)  # not a drag: that is what the rest is for
        body = ft.Container(
            ft.Stack([ft.Image(src="calculator.png", width=WIDE * s, height=HIGH * s, fit=ft.BoxFit.FILL), self.glass, self.light, touch]),
            width=WIDE * s, height=HIGH * s, shadow=SHADOW, border_radius=ft.BorderRadius(22 * s, 22 * s, 40 * s, 40 * s))
        self.strip = ft.Row(spacing=6, expand=True)
        strip = ft.Container(
            ft.Row([self.strip, ft.IconButton(ft.Icons.CLOSE, icon_size=26, icon_color=NAVY, on_click=on_close)], spacing=4),
            height=STRIP, bgcolor="#ffffff", border_radius=23, padding=ft.Padding(4, 0, 12, 0), shadow=SHADOW)
        self.dress()
        super().__init__(ft.Column([strip, body], spacing=GAP, horizontal_alignment=ft.CrossAxisAlignment.STRETCH, width=WIDE * s),
                         (WIDE * s, STRIP + GAP + HIGH * s), (0.04, 0.1), on_moved=lambda: None)

    def close(self):
        """Called when it is taken off the screen. What is in its memory stays for the next time."""
        self.closed = True
        self.machine.clock.stop()

    def _shown(self):
        return paint(self.machine.view(), self.sharp)

    def dress(self):
        """Over the calculator: what can be done with what is on its glass, or what is wrong with it."""
        def button(icon, text, action):
            return ft.FilledButton(ft.Text(text, size=16), icon=icon, height=36, bgcolor=NAVY, on_click=action,
                                   style=ft.ButtonStyle(padding=ft.Padding(10, 0, 12, 0)))

        error = getattr(self.machine.screen, "error", None)
        trouble = self.trouble or (MEANS.get(error.kind, "") if error else "")
        if trouble:
            self.strip.controls = [ft.Text(trouble, size=14, weight=ft.FontWeight.BOLD, color="#c62828", max_lines=2, expand=True,
                                           style=ft.TextStyle(height=1.25))]
            return
        row = []
        if not self.machine.off:
            if self.machine.drawable:
                row.append(button(ft.Icons.SHOW_CHART, "ارسمها", self.graph))
            if self.machine.said():
                row.append(button(ft.Icons.DOWNLOAD, "على السبورة", self.put))
        self.strip.controls = row or [ft.Text("الآلة الحاسبة", size=18, weight=ft.FontWeight.BOLD, color=NAVY)]

    async def touch(self, e):
        key = key_at(e.local_position.x / self.scale, e.local_position.y / self.scale + KEYS_FROM)
        if key:
            await self.press(key)

    async def press(self, key):
        """Keys are worked through one after the other, away from the writing, which a long sum must never hold up."""
        self.keys.append(key)
        self._flash(key)
        if self.busy:
            if key == "ac":
                self.machine.clock.stop()
            return
        self.busy = True
        try:
            while self.keys:
                await asyncio.to_thread(self.machine.press, self.keys.pop(0))
            self.trouble = ""
            self.glass.src = await asyncio.to_thread(self._shown)
            self.dress()
        finally:
            self.busy = False
        if self.keys:  # one came while it was being drawn
            await self.press(self.keys.pop())
        elif not self.closed:
            self.control.update()

    def _flash(self, key):
        self.touches += 1
        s, light, touch = self.scale, self.light, self.touches
        light.left, light.top, light.width, light.height = (v * s for v in place(key))
        light.border_radius, light.visible = min(light.width, light.height) / 3, True
        light.update()

        async def out():
            await asyncio.sleep(0.12)
            if touch == self.touches and not self.closed:
                light.visible = False
                light.update()

        self.out = asyncio.create_task(out())

    def _say(self, trouble):
        self.trouble = trouble
        self.dress()
        self.control.update()

    async def put(self):
        """The sum and its answer, written on the board as on paper."""
        lines, desk = None if self.busy else self.machine.said(), self.desk
        if not lines:
            return
        if len(lines) == 1 and isinstance(lines[0], list) and all(isinstance(i, str) and i in PLAIN for i in lines[0]):
            await desk.bag.place(flat(lines[0]).replace("=", " = "))
            return
        data, wide, high = await asyncio.to_thread(picture, lines, f"#{desk.kit.pen.color & 0xffffff:06x}")
        name, _, _ = await desk.app.disk.run(desk.app.library.add_picture, desk.lesson, data)
        x, y, w, h = await desk.board.seen()
        size = min(h / 20, w * 0.8 / wide, h * 0.8 / high)  # of the letters
        wide, high = wide * size, high * size
        await desk.put(things=[Thing(new_id("t"), (*desk.clear_spot(wide, high, (x, y, w, h)), wide, high), picture=name)])

    async def graph(self):
        if self.busy:
            return
        try:
            row = self.machine.drawable
            await self.draw(self.machine.function(), "y = " + raised(flat(row)).replace("X", "x"))
        except CalcError as error:
            self._say(MEANS.get(error.kind, error.kind))

    async def draw(self, function, name):
        """On axes paper over the whole sheet, on axes already there, or on new ones."""
        desk, at = self.desk, self.desk.lesson.at
        things = []
        if isinstance(at, Board) and at.paper == "axes":
            middle, unit, box = centre(at.size), UNIT, (0, 0, *at.size)
        else:
            there = next((t for t in reversed(at.ink.things) if t.picture.startswith("axes")), None)
            if not there:
                image, _, _ = await desk.app.disk.run(desk.app.library.add_picture, desk.lesson, axes(RANGE), "axes")
                side = min(SIDE, at.size[0] * 0.7, at.size[1] * 0.85)
                there = Thing(new_id("t"), (*desk.clear_spot(side, side, (0, 0, *at.size)), side, side), picture=image)
                things.append(there)
            x, y, side, _ = there.box
            middle, unit, box = (x + side / 2, y + side / 2), side / (2 * RANGE), (x, y, x + side, y + side)
        runs = await asyncio.to_thread(curve, function, middle, unit, box)
        if not runs:
            raise CalcError("الدالة دي مش باينة في المدى ده.")
        pen, size, names = desk.kit.pen, max(13, unit * 0.6), [t for t in at.ink.things if t.text.startswith("y = ")]
        # The pen's colour, unless a function that is already there has it.
        taken = [t.argb for t in names]
        color = next((c for c in (pen.color, *Pen.colors[1:5]) if c not in taken), pen.color)
        wide, high = await desk.board.measure_text(name, size, box[2] - box[0])
        things.append(Thing(new_id("t"), (box[0] + 10, box[1] + 6 + len(names) * high, wide, high), name, color, size))
        first = at.ink.next_id
        await desk.board.select([], [])  # what was picked out before would lie over it
        await desk.put([Stroke(first + i, color, pen.size, floats(run)) for i, run in enumerate(runs)], things, choose=False)
