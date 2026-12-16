"""The bar of tools at the side of the screen. Beside it open the choices of the tool in the hand."""
import flet as ft

from ui.floating import GLIDE, NAVY, SHADOW, Movable, css

FAINT, OFF, PICKED = "#c3ccd8", "#b9c3cf", "#1a73e8"


class Docked(Movable):
    """Goes to the nearer side of the screen when it is let go."""

    def rest(self, spot):
        self.control.animate_position = GLIDE
        return [round(spot[0]), spot[1]]


class Side:
    WIDTH, MARGIN = 64, 6
    TALL, SHORT = 68, 46  # a tool with room around it, and the least that its name fits in
    CLEAR = 44  # kept free above and below where there is room: other programs put their own buttons in the corners
    CELL, INSIDE, PAD = 52, 192, 12  # one choice, a row of them, and the space around the rows

    def __init__(self, kit, spot, on_change, on_undo, on_redo, on_moved):
        self.kit, self.on_change, self.on_moved = kit, on_change, on_moved
        self.open, self.askable, self.room = False, False, (0, 0)
        self.tools = [self._tool(tool) for tool in kit.tools]
        # Each is asked for as the other: a right-to-left screen turns arrows round, and these must look as they do everywhere.
        self.undo, self.redo = self._step(ft.Icons.REDO, on_undo), self._step(ft.Icons.UNDO, on_redo)
        line = ft.Container(height=1, width=self.WIDTH - 24, bgcolor=FAINT, margin=ft.Margin.symmetric(vertical=4))
        bar = ft.Container(ft.Column([*self.tools, line, self.undo, self.redo], spacing=0, tight=True,
                                     horizontal_alignment=ft.CrossAxisAlignment.CENTER),
                           width=self.WIDTH, padding=4, bgcolor="#ffffff", border_radius=20, shadow=SHADOW)
        self.handle = Docked(ft.Container(bar, padding=self.MARGIN), (0, 0), spot, self._moved, on_drag=self.close)
        self.choices = ft.Container(bgcolor="#ffffff", border_radius=20, padding=self.PAD, shadow=SHADOW, animate_opacity=GLIDE,
                                    width=self.INSIDE + 2 * self.PAD)
        self.controls = [self.choices, self.handle.control]
        self._place()

    def _tool(self, tool):
        name = ft.Text(tool.label, size=11, weight=ft.FontWeight.BOLD, max_lines=1)
        ink = ft.Container(width=26, height=4, border_radius=2, visible=bool(tool.colors))  # the colour it writes in
        return ft.Container(ft.Column([ft.Icon(tool.icon, size=25), name, ink], spacing=1, tight=True,
                                      horizontal_alignment=ft.CrossAxisAlignment.CENTER),
                            data=tool, width=self.WIDTH - 8, border_radius=16, alignment=ft.Alignment.CENTER, on_click=self._picked)

    def _step(self, icon, action):
        return ft.Container(ft.Icon(icon, size=25), width=self.WIDTH - 8, border_radius=16, alignment=ft.Alignment.CENTER, on_click=action)

    # ---- what it shows ---------------------------------------------------------------------------------

    def dress(self, can_undo, can_redo):
        """Sets every icon and colour from the kit."""
        for item in self.tools:
            tool, (icon, name, ink) = item.data, item.content.controls
            on = tool is self.kit.now
            item.bgcolor = NAVY if on else None
            icon.color = name.color = "#ffffff" if on else OFF if tool is self.kit.question and not self.askable else NAVY
            if tool.colors:
                ink.bgcolor = css(tool.color | 0xFF000000)
                ink.border = ft.Border.all(1, FAINT) if on or tool.color & 0xFFFFFF == 0xFFFFFF else None
        self.steps(can_undo, can_redo)
        self._fill()

    def steps(self, can_undo, can_redo):
        for item, on in ((self.undo, can_undo), (self.redo, can_redo)):
            item.content.color = NAVY if on else FAINT

    def _groups(self):
        """The choices of the tool in the hand: (what is chosen, how many in a row, the choices) each."""
        now = self.kit.now
        groups = ("color", now.colors), ("size", now.sizes), ("shape", tuple(now.shapes))
        return [(name, 4 if len(values) == 4 else 3, values) for name, values in groups if values]

    def _fill(self):
        rows = []
        for name, across, values in self._groups():
            if rows:
                rows.append(ft.Container(height=1, bgcolor="#e3e8ef"))
            rows += [ft.Row([self._cell(name, value, self.INSIDE / across) for value in values[i:i + across]], spacing=0)
                     for i in range(0, len(values), across)]
        self.choices.content = ft.Column(rows, spacing=4, tight=True)

    def _cell(self, name, value, width):
        now = self.kit.now
        chosen = getattr(now, name) == value
        if name == "color":
            sign = ft.Container(width=36, height=36, border_radius=36, bgcolor=css(value), border=ft.Border.all(1, FAINT))
        elif name == "shape":
            sign = now.shapes[value]
            sign = (ft.Image(src=sign, width=30, height=30) if isinstance(sign, bytes)
                    else ft.Text(sign, size=18, weight=ft.FontWeight.BOLD, color=NAVY) if isinstance(sign, str)
                    else ft.Icon(sign, size=30, color=NAVY))
        else:
            dot = min(36, value if now.kind == "eraser" else 4 + value)
            sign = ft.Container(width=dot, height=dot, border_radius=dot, bgcolor="#333333")
        return ft.Container(ft.Container(sign, width=46, height=46, border_radius=46 if name == "color" else 14,
                                         alignment=ft.Alignment.CENTER, bgcolor=None if name == "color" else "#eef3f9",
                                         border=ft.Border.all(3, PICKED if chosen else "#00ffffff")),
                            width=width, height=self.CELL, alignment=ft.Alignment.CENTER, data=(name, value), on_click=self._chosen)

    # ---- where it is -----------------------------------------------------------------------------------

    @property
    def left(self):
        """Whether it stands at the left side of the screen."""
        return round(self.handle.spot[0]) == 0

    @property
    def taken(self):
        """How much of the screen it takes from the left, and from the right."""
        wide = self.WIDTH + 2 * self.MARGIN
        return (wide, 0) if self.left else (0, wide)

    def fit(self, room):
        self.room, self.open = room, False
        count, rest = len(self.tools) + 2, 17 + 2 * self.MARGIN  # the line, and what is around it all
        high = min(self.TALL, (room[1] - 2 * self.CLEAR - rest) / count)
        if high < self.SHORT:
            high = min(self.SHORT, (room[1] - rest) / count)
        for item in (*self.tools, self.undo, self.redo):
            item.height = high
        for item in self.tools:
            item.content.controls[1].visible = high >= self.SHORT
        self.handle.size = self.WIDTH + 2 * self.MARGIN, high * count + rest
        self.handle.fit(room)
        self._place()

    def _place(self):
        """The choices stand beside their tool, whole on the screen."""
        now, (wide, high) = next(i for i in self.tools if i.data is self.kit.now), self.room
        rows = [-(-len(values) // across) for _, across, values in self._groups()]
        tall = 2 * self.PAD + sum(rows) * (self.CELL + 4) - 4 + 5 * (len(rows) - 1) if rows else 0
        middle = (self.handle.control.top or 0) + self.MARGIN + 4 + (now.height or 0) * (self.tools.index(now) + 0.5)
        self.choices.top = max(8, min(high - tall - 8, middle - tall / 2))
        edge = self.WIDTH + 2 * self.MARGIN
        self.choices.left = edge if self.left else wide - edge - self.choices.width
        self.choices.opacity = 1 if self.open else 0
        self.choices.ignore_interactions = not self.open

    def _moved(self):
        self._place()
        self.on_moved()

    # ---- what it does ----------------------------------------------------------------------------------

    def close(self):
        if self.open:
            self.open = False
            self._place()
            self.on_change()

    def _picked(self, e):
        tool, kit = e.control.data, self.kit
        if tool is kit.question and not self.askable:
            return
        self.open = not (self.open and tool is kit.now)  # a second touch puts the choices away
        kit.now = tool
        self.open &= bool(self._groups())
        self._place()
        self.on_change()

    def _chosen(self, e):
        name, value = e.control.data
        setattr(self.kit.now, name, value)
        if len(self._groups()) == 1:  # nothing more to choose
            self.open = False
            self._place()
        self.on_change()
