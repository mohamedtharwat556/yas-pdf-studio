"""The tools a teacher can hold, and the kit that remembers how each one was left."""
import flet as ft

from ui.signs import sign

BLACK, RED, BLUE, GREEN, ORANGE, WHITE = 0xFF111111, 0xFFE53935, 0xFF1A73E8, 0xFF2E9E44, 0xFFF57C00, 0xFFFFFFFF


class Tool:
    label, icon, kind = "", None, "pen"
    hint = ""  # what to do with it, shown above the sheet while it is in the hand
    colors, sizes, shapes = (), (), {}
    color, size = BLACK, 3

    def hold(self, board, kit):
        board.tool = self.kind
        board.argb, board.back_argb = self.color, kit.back.color
        board.stroke_width = self.size


class Pen(Tool):
    label, icon = "قلم", ft.Icons.EDIT
    colors = (BLACK, RED, BLUE, GREEN, ORANGE, WHITE)
    sizes = (1.5, 3, 5, 9)


class BackOfPen(Pen):
    """The other end of the pen, for boards that cannot feel it: picked here, the tip writes its colour."""

    label, icon = "ضهر القلم", ft.Icons.EDIT_OUTLINED
    color = GREEN


class Highlighter(Tool):
    label, icon = "فسفوري", ft.Icons.BORDER_COLOR
    colors = (0x66FFD600, 0x6600E676, 0x66FF4081, 0x6640C4FF)
    sizes = (12, 20, 32)
    color, size = colors[0], 20

    def hold(self, board, kit):
        super().hold(board, kit)
        board.back_argb = self.color


class Eraser(Tool):
    label, icon, kind = "ممحاة", ft.Icons.AUTO_FIX_NORMAL, "eraser"
    sizes = (8, 16, 30)
    size = 16

    def hold(self, board, kit):
        board.tool, board.eraser = self.kind, self.size


class Select(Tool):
    label, icon, kind = "تحديد", ft.Icons.PAN_TOOL_ALT, "select"


class Shapes(Tool):
    """Drags out clean shapes in the colour and thickness of the pen."""

    label, icon, kind = "أشكال", ft.Icons.INTERESTS, "shape"
    shapes = {"line": ft.Icons.HORIZONTAL_RULE, "arrow": ft.Icons.TRENDING_FLAT, "rectangle": ft.Icons.RECTANGLE_OUTLINED,
              "ellipse": ft.Icons.CIRCLE_OUTLINED, "triangle": ft.Icons.CHANGE_HISTORY,
              "pentagon": ft.Icons.PENTAGON_OUTLINED, "hexagon": ft.Icons.HEXAGON_OUTLINED, "angle": "45°",
              **{kind: sign(kind) for kind in ("parallel", "perpendicular", "bisector", "midpoint")}}
    hints = {"parallel": "خط موازي: انزل بالقلم على خط مرسوم، واسحب",
             "perpendicular": "عمودي: انزل بالقلم على خط مرسوم، واسحب لبرّه",
             "bisector": "منصّف الزاوية: انزل بالقلم على ركن الزاوية، واسحب لجوّه",
             "midpoint": "نص الخط: المس أي خط مرسوم"}
    shape = "line"

    @property
    def hint(self):
        return self.hints.get(self.shape, "")

    def hold(self, board, kit):
        super().hold(board, kit)
        board.argb, board.stroke_width, board.shape = kit.pen.color, kit.pen.size, self.shape


class Question(Tool):
    label, icon, kind = "حوّط سؤال", ft.Icons.HIGHLIGHT_ALT, "question"
    hint = "حوّط السؤال بالقلم، ويتفتح على سبورة لوحده"


class Laser(Tool):
    label, icon, kind = "ليزر", ft.Icons.FLARE, "laser"
    color = RED


class Kit:
    def __init__(self, saved):
        self.pen, self.back, self.question = Pen(), BackOfPen(), Question()
        self.select, self.shapes = Select(), Shapes()
        self.tools = [self.pen, self.back, Highlighter(), Eraser(), self.select, self.shapes, self.question, Laser()]
        self.now = self.pen
        self.back_size = saved.get("back_size", 0)
        self.hand_size, self.hand_touches = saved.get("hand", (0, 0))
        self.shapes.shape = saved.get("shape", "line")
        for tool in self.tools:
            tool.color, tool.size = saved.get(type(tool).__name__, (tool.color, tool.size))

    def state(self):
        return {"back_size": self.back_size, "hand": (self.hand_size, self.hand_touches), "shape": self.shapes.shape,
                **{type(t).__name__: (t.color, t.size) for t in self.tools}}

    @property
    def hand(self):
        """Whether the board was taught to wipe with the hand."""
        return bool(self.hand_size or self.hand_touches)

    def hold(self, board):
        self.now.hold(board, self)
        board.back_size, board.learning = self.back_size, False
        board.hand_size, board.hand_touches = self.hand_size, self.hand_touches
