"""The scientific calculator. A sum with x in it is a function, and is drawn on the board instead."""
import re

import flet as ft

from lesson.calc import CalcError, evaluate, fraction, parse, show
from lesson.ink import Stroke, floats
from lesson.paper import centre
from lesson.plot import RANGE, SIDE, UNIT, axes, curve
from lesson.sheets import Board, new_id
from lesson.things import Thing
from ui.floating import NAVY, Panel
from ui.tools import Pen

KEYS = (  # from left to right
    ("sin", "cos", "tan", "ln", "log"),
    ("sin⁻¹", "cos⁻¹", "tan⁻¹", "√", "^"),
    ("(", ")", "π", "e", "!"),
    ("7", "8", "9", "⌫", "C"),
    ("4", "5", "6", "×", "÷"),
    ("1", "2", "3", "+", "−"),
    ("0", ".", "x", "Ans", "="),
)
CALLS = {"sin", "cos", "tan", "ln", "log", "sin⁻¹", "cos⁻¹", "tan⁻¹", "√"}


def forwards(text):
    """Kept from left to right on a screen that runs from right to left."""
    return f"⁦{text}⁩"


def raised(text):
    """Powers as they are written by hand: x² instead of x^2."""
    return re.sub(r"\^(\d+)(?![\d.(])", lambda m: m[1].translate(str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")), text)


class Calculator(Panel):
    def __init__(self, desk, on_close):
        self.desk = desk
        self.typed, self.ans, self.degrees, self.result, self.fresh = [], 0.0, True, None, False
        self.sum = ft.Text(size=24, color="#33475b", text_align=ft.TextAlign.LEFT, max_lines=1, height=38)
        self.answer = ft.Text(weight=ft.FontWeight.BOLD, text_align=ft.TextAlign.LEFT, max_lines=1, height=52)
        self.unit = ft.TextButton(on_click=self.turn)
        self.send = ft.FilledButton(height=48, bgcolor=NAVY, on_click=self.put)
        # The rows are given back to front: this screen lays them out from the right.
        rows = [ft.Row([self._key(k) for k in reversed(row)], spacing=6) for row in KEYS]
        shown = ft.Column([self.sum, self.answer], spacing=0, horizontal_alignment=ft.CrossAxisAlignment.STRETCH)
        content = ft.Column([
            ft.Container(shown, bgcolor="#eef3f9", border_radius=14, padding=ft.Padding(14, 6, 14, 6)),
            ft.Row([self.send, self.unit], alignment=ft.MainAxisAlignment.SPACE_BETWEEN),
            *rows,
        ], horizontal_alignment=ft.CrossAxisAlignment.STRETCH, spacing=6)
        super().__init__("حاسبة ودوال", content, (380, 622), (0.04, 0.3), on_close)
        self.dress()

    def _key(self, name):
        digit, strong = name in "0123456789.", name in ("=", "C", "⌫")
        ink = "#ffffff" if strong else "#c2410c" if name == "x" else NAVY
        sign = (ft.Icon(ft.Icons.BACKSPACE_OUTLINED, size=22, color=ink) if name == "⌫" else
                ft.Text(forwards(name), size=22 if len(name) < 3 else 17, weight=ft.FontWeight.BOLD, color=ink))
        return ft.Container(sign, expand=True, height=50, border_radius=12, alignment=ft.Alignment.CENTER, ink=True,
                            bgcolor=NAVY if strong else "#ffffff" if digit else "#e3ebf4",
                            border=ft.Border.all(1, "#d3dde8") if digit else None, on_click=lambda: self.press(name))

    @property
    def text(self):
        return "".join(self.typed)

    @property
    def is_function(self):
        return "x" in self.typed

    def dress(self, trouble=""):
        self.sum.value = forwards(raised(self.text) or "0")
        self.unit.content = ft.Text("درجات" if self.degrees else "راديان", size=17, weight=ft.FontWeight.BOLD)
        self.send.content = ft.Text("ارسم الدالة" if self.is_function else "حطّها على السبورة", size=17)
        self.send.disabled = not self.is_function and self.result is None
        self.send.bgcolor = "#dbe2ea" if self.send.disabled else NAVY
        self.answer.color, self.answer.size = ("#c62828", 20) if trouble else (NAVY, 32)
        if trouble:
            self.answer.value = trouble
        elif self.is_function:
            self.answer.value = forwards("y = " + raised(self.text))
        elif self.result is None:
            self.answer.value = ""
        else:
            self.answer.value = forwards(" = ".join(["", *filter(None, (show(self.result), fraction(self.result)))]).strip())

    def press(self, name):
        trouble = ""
        if name == "C":
            self.typed, self.result = [], None
        elif name == "=":
            trouble = self.work()
        else:
            if self.fresh and name != "⌫":
                # After an answer, a sign goes on from it and a number starts again.
                self.typed = ["Ans"] if name in ("+", "−", "×", "÷", "^", "!") else []
            self.result = None
            if name == "⌫":
                self.typed = self.typed[:-1]
            else:
                self.typed.append(name + "(" if name in CALLS else name)
        self.fresh = name == "=" and self.result is not None
        self.dress(trouble)
        self.control.update()

    def work(self):
        if self.is_function:
            return ""
        try:
            self.ans = self.result = evaluate(self.text, self.degrees, self.ans)
        except CalcError as error:
            return str(error)
        return ""

    def turn(self):
        self.degrees, self.result = not self.degrees, None
        self.dress()
        self.control.update()

    async def put(self):
        if not self.is_function:
            await self.desk.bag.place(f"{raised(self.text)} = {show(self.result)}")
            return
        try:
            await self.draw(parse(self.text, degrees=False), "y = " + raised(self.text))
        except CalcError as error:
            self.dress(str(error))
            self.control.update()

    async def draw(self, function, name):
        """On axes paper over the whole sheet, on axes already there, or on new ones."""
        desk, at = self.desk, self.desk.lesson.at
        things = []
        if isinstance(at, Board) and at.paper == "axes":
            middle, unit, box = centre(at.size), UNIT, (0, 0, *at.size)
        else:
            there = next((t for t in reversed(at.ink.things) if t.picture.startswith("axes")), None)
            if not there:
                picture, _, _ = await desk.app.disk.run(desk.app.library.add_picture, desk.lesson, axes(RANGE), "axes")
                side = min(SIDE, at.size[0] * 0.7, at.size[1] * 0.85)
                there = Thing(new_id("t"), ((at.size[0] - side) / 2, (at.size[1] - side) / 2, side, side), picture=picture)
                things.append(there)
            x, y, side, _ = there.box
            middle, unit, box = (x + side / 2, y + side / 2), side / (2 * RANGE), (x, y, x + side, y + side)
        runs = curve(function, middle, unit, box)
        if not runs:
            raise CalcError("الدالة دي مش باينة في المدى ده")
        pen, size, names = desk.kit.pen, max(13, unit * 0.6), [t for t in at.ink.things if t.text.startswith("y = ")]
        # The pen's colour, unless a function that is already there has it.
        taken = [t.argb for t in names]
        color = next((c for c in (pen.color, *Pen.colors[1:5]) if c not in taken), pen.color)
        wide, high = await desk.board.measure_text(name, size, box[2] - box[0])
        things.append(Thing(new_id("t"), (box[0] + 10, box[1] + 6 + len(names) * high, wide, high), name, color, size))
        first = at.ink.next_id
        await desk.put([Stroke(first + i, color, pen.size, floats(run)) for i, run in enumerate(runs)], things, choose=False)
