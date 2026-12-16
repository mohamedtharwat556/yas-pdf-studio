"""Pieces that float over the sheet, where the teacher drags them."""
import flet as ft

NAVY = "#0f4c81"
GLIDE = ft.Animation(220, ft.AnimationCurve.EASE_OUT_CUBIC)
AT_ONCE = ft.Animation(0)  # never none at all: going from none to some, or back, makes Flutter drop the touch that drags
SHADOW = ft.BoxShadow(blur_radius=14, color="#45000000", offset=ft.Offset(0, 3))


def css(argb):
    return f"#{argb:08x}"


class Movable:
    """Something that stays where it is dragged to, and never leaves the screen."""

    def __init__(self, content, size, spot, on_moved, on_tap=None, on_drag=None):
        self.size, self.spot, self.on_moved, self.on_drag = size, spot, on_moved, on_drag
        self.room, self.edge, self.free = (0, 0), 0, (0, 0)
        self.control = ft.GestureDetector(content, on_tap=on_tap, drag_interval=8, animate_position=AT_ONCE, on_pan_start=self._start,
                                          on_pan_update=self._drag, on_pan_end=self._end)

    def fit(self, room, left=0, right=0):
        """`spot` is kept as fractions of the free space, so it means the same place on every screen. `left` and `right` are
        what something else takes of the sides."""
        self.room, self.edge = room, left
        self.free = max(0, room[0] - left - right - self.size[0]), max(0, room[1] - self.size[1])
        self._stand()

    def _stand(self):
        self.control.left, self.control.top = self.edge + self.free[0] * self.spot[0], self.free[1] * self.spot[1]

    def rest(self, spot):
        """Where it comes to rest when it is let go there."""
        return spot

    def _start(self, _):
        if self.on_drag:
            self.on_drag()
        self.control.animate_position = AT_ONCE

    def _drag(self, e):
        c = self.control
        c.left = max(self.edge, min(self.edge + self.free[0], c.left + e.local_delta.x))
        c.top = max(0, min(self.free[1], c.top + e.local_delta.y))
        c.update()

    def _end(self, _):
        at = self.control.left - self.edge, self.control.top
        self.spot = self.rest([p / max(1, f) for p, f in zip(at, self.free)])
        self._stand()
        self.control.update()
        self.on_moved()


class Panel(Movable):
    """A small window over the sheet, such as the timer. Dragged by any part of it that is not a button."""

    def __init__(self, title, content, size, spot, on_close):
        top = ft.Row([ft.Text(title, size=18, weight=ft.FontWeight.BOLD, color=NAVY),
                      ft.IconButton(ft.Icons.CLOSE, icon_size=26, icon_color=NAVY, on_click=on_close)],
                     alignment=ft.MainAxisAlignment.SPACE_BETWEEN)
        box = ft.Container(ft.Column([top, content], spacing=4, horizontal_alignment=ft.CrossAxisAlignment.STRETCH),
                           width=size[0], height=size[1], bgcolor="#ffffff", border_radius=22,
                           padding=ft.Padding(16, 6, 16, 14), shadow=SHADOW)
        super().__init__(box, size, spot, on_moved=lambda: None)

    closed = False

    def close(self):
        """Called when the panel is taken off the screen."""
        self.closed = True
