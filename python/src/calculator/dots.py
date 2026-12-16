"""The screen: 96 dots by 31, with a strip of small words over them, and how sums are laid out on it."""
from __future__ import annotations

import io
from dataclasses import dataclass, field

from PIL import Image, ImageDraw, ImageFont

from calculator.line import Box
from calculator.tables import CONSTANTS, CONVERSIONS

WIDE, HIGH, STRIP = 96, 31, 7

# ---- the letters ----------------------------------------------------------------------------------------

# From the space on, five bytes to a letter, each a column of seven dots from the top down.
_PLAIN = bytes.fromhex(
    "0000000000" "00005f0000" "0007000700" "147f147f14" "242a7f2a12" "2313086462" "3649562050" "0005030000" "001c224100" "0041221c00"
    "2a1c7f1c2a" "08083e0808" "0050300000" "0808080808" "0060600000" "2010080402" "3e4141413e" "00427f4000" "4261514946" "2141454b31"
    "1814127f10" "2745454539" "3c4a494930" "0171090503" "3649494936" "064949291e" "0036360000" "0056360000" "0008142241" "1414141414"
    "4122140800" "0201510906" "324979413e" "7e1111117e" "7f49494936" "3e41414122" "7f4141221c" "7f49494941" "7f09090101" "3e41415132"
    "7f0808087f" "00417f4100" "2040413f01" "7f08142241" "7f40404040" "7f0204027f" "7f0408107f" "3e4141413e" "7f09090906" "3e4151215e"
    "7f09192946" "4649494931" "01017f0101" "3f4040403f" "1f2040201f" "7f2018207f" "6314081463" "0304780403" "6151494543" "007f414100"
    "0204081020" "0041417f00" "0402010204" "4040404040" "0003070800" "2054547840" "7f28444438" "3844444428" "384444287f" "3854545418"
    "00087e0902" "0c5252523e" "7f08040478" "00447d4000" "0020403d00" "7f10284400" "00417f4000" "7c04780478" "7c08040478" "3844444438"
    "7c14141408" "081414187c" "7c08040408" "4854545424" "043f444020" "3c4040207c" "1c2040201c" "3c4030403c" "4428102844" "0c5050503c"
    "4464544c44" "0008364100" "0000770000" "0041360800" "0201020402")

_MORE = """
×|.....|#...#|.#.#.|..#..|.#.#.|#...#|.....
÷|.....|..#..|.....|#####|.....|..#..|.....
−|.....|.....|.....|#####|.....|.....|.....
π|.....|.....|#####|.#.#.|.#.#.|.#.#.|#..##
σ|.....|.....|.####|#..#.|#...#|#...#|.###.
μ|.....|.....|#..#.|#..#.|#..#.|###.#|#....
θ|.###.|#...#|#...#|#####|#...#|#...#|.###.
λ|.#...|..#..|..#..|.##..|.#.#.|#..#.|#...#
ε|.....|.....|.###.|#....|.##..|#....|.###.
α|.....|.....|.##.#|#..#.|#..#.|#..#.|.##.#
γ|.....|.....|#...#|.#.#.|..#..|.#.#.|..#..
Φ|..#..|.###.|#.#.#|#.#.#|#.#.#|.###.|..#..
ħ|.#...|####.|.#...|.##..|.#.#.|.#.#.|.#.#.
∞|.....|.....|.#.#.|#.#.#|.#.#.|.....|.....
Σ|#####|.#...|..#..|...#.|..#..|.#...|#####
Π|#####|.#.#.|.#.#.|.#.#.|.#.#.|.#.#.|.#.#.
≤|...#.|..#..|.#...|..#..|...#.|.....|#####
≥|.#...|..#..|...#.|..#..|.#...|.....|#####
≠|.....|...#.|#####|..#..|#####|.#...|.....
▸|.#...|.##..|.###.|.####|.###.|.##..|.#...
◂|...#.|..##.|.###.|####.|.###.|..##.|...#.
∠|.....|....#|...#.|..#..|.#...|#....|#####
⌟|.....|...#.|...#.|...#.|...#.|####.|.....
•|.....|.....|.....|..#..|.....|.....|.....
°|.###.|#...#|#...#|.###.|.....|.....|.....
√|..###|..#..|..#..|..#..|#.#..|.##..|..#..
∫|...#.|..#.#|..#..|..#..|..#..|#.#..|.#...
↑|..#..|.#.#.|#...#|.....|.....|.....|.....
𝐢|..##.|.....|.###.|..##.|..##.|..##.|.####
𝐱|.....|.....|##.##|.###.|..#..|.###.|##.##
①|#####|.....|#...#|.#.#.|..#..|.#.#.|#...#
②|#####|.....|#...#|#...#|.####|....#|.###.
③|..#..|.#.#.|.....|#...#|.###.|.###.|#...#
④|..#..|.#.#.|.....|#...#|.####|....#|.###.
▢|.....|#.#.#|.....|#...#|.....|#.#.#|.....
‗|.....|.....|.....|.....|.....|.....|#####
→|.....|..#..|...#.|#####|...#.|..#..|.....
"""
_SMALL = """
0|.###.|#...#|#...#|#...#|.###.
1|..#..|.##..|..#..|..#..|.###.
2|####.|....#|.###.|#....|#####
3|####.|....#|..##.|....#|####.
4|#..#.|#..#.|#####|...#.|...#.
5|#####|#....|####.|....#|####.
6|.###.|#....|####.|#...#|.###.
7|#####|....#|...#.|..#..|..#..
8|.###.|#...#|.###.|#...#|.###.
9|.###.|#...#|.####|....#|.###.
A|.###.|#...#|#####|#...#|#...#
B|####.|#...#|####.|#...#|####.
C|.####|#....|#....|#....|.####
D|####.|#...#|#...#|#...#|####.
E|#####|#....|####.|#....|#####
F|#####|#....|####.|#....|#....
G|.####|#....|#..##|#...#|.###.
M|#...#|##.##|#.#.#|#...#|#...#
P|####.|#...#|####.|#....|#....
R|####.|#...#|####.|#..#.|#...#
X|#...#|.#.#.|..#..|.#.#.|#...#
Y|#...#|.#.#.|..#..|..#..|..#..
(|..#..|.#...|.#...|.#...|..#..
)|..#..|...#.|...#.|...#.|..#..
+|.....|..#..|.###.|..#..|.....
−|.....|.....|.###.|.....|.....
-|.....|.....|.###.|.....|.....
×|.....|.#.#.|..#..|.#.#.|.....
÷|..#..|.....|.###.|.....|..#..
=|.....|.###.|.....|.###.|.....
!|..#..|..#..|..#..|.....|..#..
%|#..#.|..#..|.#...|#..#.|.....
°|.##..|.##..|.....|.....|.....
▢|#.#.#|.....|#...#|.....|#.#.#
√|..###|..#..|..#..|#.#..|.##..
⌟|...#.|...#.|...#.|####.|.....
'|.##..|.#...|.....|.....|.....
,|.....|.....|.....|.##..|.#...
.|.....|.....|.....|.##..|.##..
:|.....|..#..|.....|..#..|.....
"""
_TINY = """
0|###|#.#|#.#|#.#|###
1|.#.|##.|.#.|.#.|###
2|###|..#|###|#..|###
3|###|..#|.##|..#|###
4|#.#|#.#|###|..#|..#
5|###|#..|###|..#|###
6|###|#..|###|#.#|###
7|###|..#|.#.|.#.|.#.
8|###|#.#|###|#.#|###
9|###|#.#|###|..#|###
-|...|...|###|...|...
+|...|.#.|###|.#.|...
.|.|.|.|.|#
⌟|..#|..#|..#|..#|###
ᴇ|...|###|##.|#..|###
(|.#|#.|#.|#.|.#
)|#.|.#|.#|.#|#.
A|.#.|#.#|###|#.#|#.#
B|##.|#.#|##.|#.#|##.
C|.##|#..|#..|#..|.##
D|##.|#.#|#.#|#.#|##.
E|###|#..|##.|#..|###
F|###|#..|##.|#..|#..
G|.##|#..|#.#|#.#|.##
N|###|#.#|#.#|#.#|#.#
O|.#.|#.#|#.#|#.#|.#.
P|##.|#.#|##.|#..|#..
Q|.#.|#.#|#.#|###|.##
R|##.|#.#|##.|#.#|#.#
X|#.#|#.#|.#.|#.#|#.#
Y|#.#|#.#|.#.|.#.|.#.
a|...|.##|#.#|#.#|.##
b|#..|##.|#.#|#.#|##.
c|...|.##|#..|#..|.##
d|..#|.##|#.#|#.#|.##
e|...|###|###|#..|.##
g|...|.##|#.#|.##|##.
m|.....|####.|#.#.#|#.#.#|#.#.#
n|...|##.|#.#|#.#|#.#
p|...|##.|#.#|##.|#..
r|...|.##|#..|#..|#..
s|...|.##|##.|.##|##.
μ|...|#.#|#.#|###|#..
∞|.....|.#.#.|#.#.#|.#.#.|.....
"""
_EVEN = "+-−×÷=<>≤≥≠▸◂∠•▢:→"  # signs that keep their shape in the tall letters


def _read(art):
    return {line[0]: line[2:].split("|") for line in art.strip().splitlines()}


def _faces():
    seven = {}
    for i in range(len(_PLAIN) // 5):
        columns = _PLAIN[i * 5:i * 5 + 5]
        seven[chr(32 + i)] = ["".join("#" if c >> y & 1 else "." for c in columns) for y in range(7)]
    seven.update(_read(_MORE))
    blank = "....."
    nine = {c: [blank, *g, blank] if c in _EVEN else [g[i] for i in (0, 1, 1, 2, 3, 4, 5, 5, 6)] for c, g in seven.items()}
    five = {c: g[2:] if not any("#" in row for row in g[:2]) else [g[i] for i in (0, 2, 3, 5, 6)] for c, g in seven.items()}
    five.update(_read(_SMALL))
    return {9: nine, 7: seven, 5: five, 3: _read(_TINY)}


FACES = _faces()

# What each sign looks like, where that is not the sign itself. After _ a letter stands low and small, after ^ high and small.
SHOWN = {
    "neg": "-", "²": "^2", "³": "^3", "⁻¹": "^-^1", "asin(": "sin^-^1(", "acos(": "cos^-^1(", "atan(": "tan^-^1(", "asinh(": "sinh^-^1(",
    "acosh(": "cosh^-^1(", "atanh(": "tanh^-^1(", "×10": "×_1_0", "dms": "°", "°": "°", "ʳ": "^r", "ᵍ": "^g", "³√(": "^3√(", "ˣ√(": "^x√(",
    "^(": "↑(", "10^(": "10↑(", "e^(": "e↑(", "nPr": "P", "nCr": "C", "i": "𝐢", "▸a+bi": "▸a+b𝐢", "Pn(": "P(", "Qn(": "Q(", "Rn(": "R(",
    "x̂": "③", "ŷ": "④", "x̂₁": "③_1", "x̂₂": "③_2", "st:x̄": "①", "st:ȳ": "②", "st:Σx²": "Σx^2", "st:Σy²": "Σy^2", "st:Σx³": "Σx^3",
    "st:Σx²y": "Σx^2y", "st:Σx⁴": "Σx^4", "d:": "d", "h:": "h", "b:": "b", "o:": "o", "d/dx(": "d/dx(",
    **{f"x{c}": c for c in "ABCDEF"}, **{f"const:{i}": s for i, (s, _) in CONSTANTS.items()},
    **{f"conv:{i}": s for i, (s, _) in CONVERSIONS.items()},
}


def look(item):
    """What is drawn for a sign."""
    return SHOWN.get(item) or (item[3:] if item.startswith("st:") else item)


# ---- laying out -----------------------------------------------------------------------------------------


@dataclass
class Block:
    """Dots about a line through the middle, where a minus or the line of a fraction would be: up from it is less than nothing."""
    wide: int = 0
    up: int = 0
    down: int = 0
    dots: list = field(default_factory=list)
    cursor: tuple | None = None  # (x, from, to)

    def put(self, other, x=0, y=0):
        """Another block on this one. It grows to hold it."""
        self.dots += [(a + x, b + y) for a, b in other.dots]
        self.wide = max(self.wide, x + other.wide)
        self.up, self.down = max(self.up, other.up - y), max(self.down, other.down + y)
        if other.cursor:
            at, top, low = other.cursor
            self.cursor = at + x, top + y, low + y
        return self

    def line(self, x1, y1, x2, y2):
        """Straight across or straight down."""
        self.dots += [(x, y) for x in range(x1, x2 + 1) for y in range(y1, y2 + 1)]
        self.wide, self.up, self.down = max(self.wide, x2 + 1), max(self.up, -y1), max(self.down, y2)
        return self


def letters(text, face) -> Block:
    """Words on one line."""
    out, at, half = Block(up=face // 2, down=face // 2), 0, face // 2
    small = iter(text)
    for c in small:
        if c in "_^" and face != 3:
            c, low = next(small, c), c == "_"
            art = FACES[3].get(c)
            if art:
                y0 = half - 4 + (1 if face > 5 else 0) if low else -half - (1 if face < 9 else 0)
                for y, row in enumerate(art):
                    out.dots += [(at + x, y0 + y) for x, d in enumerate(row) if d == "#"]
                out.up, out.down = max(out.up, -y0), max(out.down, y0 + 4)
                at += len(art[0]) + 1
                continue
        art = FACES[face].get(c) or FACES[face]["▢" if face > 3 else "-"]
        out.dots += [(at + x, y - half) for y, row in enumerate(art) for x, d in enumerate(row) if d == "#"]
        at += len(art[0]) + 1
    out.wide = at
    return out


class Layout:
    """Lays a row out, and finds where in it the cursor is."""

    def __init__(self, cursor=None):
        self.where = cursor  # (the row itself, how many signs are before it)

    def row(self, items, face=9, place=False) -> Block:
        """`place` is for one inside a box, which is shown as an empty square until something is typed in it."""
        half = face // 2
        out, x, before = Block(up=half, down=half), 0, None
        here = self.where[1] if self.where and self.where[0] is items else None
        if not items and place:
            out.put(letters("▢", face))
            x = out.wide
        for i, item in enumerate(items):
            if i == here:
                out.cursor = x, -half, half
            block = self.box(item, face, before) if isinstance(item, Box) else letters(look(item), face)
            out.put(block, x)
            x += block.wide
            before = block
        if here is not None and here >= len(items):
            out.cursor = 0 if place and not items else x, -half, half
        out.wide = x
        return out

    def box(self, box, face, before):
        return getattr(self, "_" + box.kind)([s for s in box.slots], face, before)

    def _over(self, top, low):
        """One over the other with a line between."""
        out, wide = Block(), max(top.wide, low.wide) + 1
        out.put(top, (wide - top.wide + 1) // 2, -2 - top.down).put(low, (wide - low.wide + 1) // 2, 2 + low.up)
        out.line(0, 0, wide - 1, 0)
        out.wide += 1
        return out

    def _frac(self, slots, face, before):
        return self._over(self.row(slots[0], 5, True), self.row(slots[1], 5, True))

    def _mixed(self, slots, face, before):
        out = self.row(slots[0], face, True)
        at = out.wide
        return out.put(self._frac(slots[1:], face, None), at)

    def _under_root(self, inside, index=None):
        out, at = Block(), 0
        top, low = -inside.up - 2, inside.down
        if index:
            out.put(index, 0, min(low - 4 - index.down, 0))
            at = max(0, index.wide - 2)
        out.dots += [(at, low - 2), (at + 1, low - 1), (at + 1, low)]
        out.line(at + 2, top, at + 2, low).line(at + 2, top, at + 3 + inside.wide, top)
        out.put(inside, at + 4)
        out.wide = at + 5 + inside.wide
        return out

    def _root(self, slots, face, before):
        return self._under_root(self.row(slots[0], face, True))

    def _cbrt(self, slots, face, before):
        return self._under_root(self.row(slots[0], face, True), letters("3", 3))

    def _nroot(self, slots, face, before):
        return self._under_root(self.row(slots[1], face, True), self.row(slots[0], 5, True))

    def _pow(self, slots, face, before):
        up = self.row(slots[0], 5, True)
        base = before.up if before else face // 2
        return Block().put(up, 0, -max(2 if face > 5 else 1, base - 2) - up.down)

    def _raised_to(self, word, slots, face):
        out = letters(word, face)
        at = out.wide
        return out.put(self._pow(slots, face, out), at)

    def _tenpow(self, slots, face, before):
        return self._raised_to("10", slots, face)

    def _epow(self, slots, face, before):
        return self._raised_to("e", slots, face)

    def _abs(self, slots, face, before):
        inside = self.row(slots[0], face, True)
        out = Block().line(1, -inside.up, 1, inside.down).put(inside, 4)
        at = out.wide
        out.line(at, -inside.up, at, inside.down)
        out.wide += 2
        return out

    def _recur(self, slots, face, before):
        inside = self.row(slots[0], face, True)
        return Block().put(inside).line(0, -inside.up - 2, max(0, inside.wide - 2), -inside.up - 2).put(Block(wide=inside.wide))

    def _held(self, out, inside, face):
        """In brackets, after what is there."""
        for part in (letters("(", face), inside, letters(")", face)):
            out.put(part, out.wide)
        return out

    def _logb(self, slots, face, before):
        out, base = letters("log", face), self.row(slots[0], 5, True)
        out.put(base, out.wide, 2 + base.up)
        return self._held(out, self.row(slots[1], face, True), face)

    def _int(self, slots, face, before):
        of, low, high = self.row(slots[0], face, True), self.row(slots[1], 5, True), self.row(slots[2], 5, True)
        top, under = -max(of.up, 5), max(of.down, 5)
        out = Block().line(2, top + 1, 2, under - 1)
        out.dots += [(3, top), (4, top + 1), (1, under), (0, under - 1)]
        out.up, out.down, out.wide = max(out.up, -top), max(out.down, under), 5
        out.put(high, 6, -2 - high.down).put(low, 4, 2 + low.up)
        at = out.wide
        return out.put(of, at).put(letters("dx", face), at + of.wide)

    def _diff(self, slots, face, before):
        out = self._over(letters("d", 5), letters("dx", 5))
        self._held(out, self.row(slots[0], face, True), face)
        low = letters("x=", 5)
        low.put(self.row(slots[1], 5, True), low.wide)
        at = out.wide
        out.line(at, -out.up, at, out.down)
        return out.put(low, at + 2, max(out.down - low.down, 0))

    def _many(self, sign, slots, face):
        of, high = self.row(slots[0], face, True), self.row(slots[2], 5, True)
        low = letters("X=", 5)
        low.put(self.row(slots[1], 5, True), low.wide)
        wide = max(low.wide, high.wide, 6)
        out = Block().put(letters(sign, 7), (wide - 5) // 2)
        out.put(high, (wide - high.wide + 1) // 2, -5 - high.down).put(low, (wide - low.wide + 1) // 2, 5 + low.up)
        return self._held(out, of, face)

    def _sum(self, slots, face, before):
        return self._many("Σ", slots, face)

    def _prod(self, slots, face, before):
        return self._many("Π", slots, face)


# ---- what is on the screen ------------------------------------------------------------------------------


@dataclass
class Table:
    """Numbers in rows and columns, with one of them picked out."""
    heads: list
    cells: list  # rows of short texts
    at: tuple
    first: int = 0  # the row at the top
    title: str = ""
    numbered: bool = True
    framed: bool = False  # the brackets of a matrix
    right: tuple = ()  # words beside it, or under it if it is one row


@dataclass
class View:
    icons: tuple = ()
    typed: list | None = None
    label: str = ""  # before what is typed
    below: list | None = None  # what is typed on the bottom line, under a question or a table
    cursor: tuple | None = None  # (row, place in it, its shape)
    answers: list = field(default_factory=list)  # rows, the last at the bottom
    labels: tuple = ()  # what stands at the left of each answer
    words: list | None = None  # up to four lines
    table: Table | None = None
    shift: int = 0  # how far a long answer is moved along
    contrast: int = 0
    dark: bool = False  # switched off


INK, GLASS = (26, 28, 78), (176, 196, 178)
# The words of the strip. Those that are never on together share a place.
ICONS = (("S",), ("A",), ("M",), ("STO", "RCL"), ("STAT", "CMPLX", "MAT", "VCT"), ("D", "R", "G"), ("FIX", "SCI"), ("Math",), ("▼",), ("▲",),
         ("Disp",))


def dots_of(view: View) -> set:
    """Every dot that is on."""
    on = set()

    def draw(block, x, y, left=0, right=WIDE, clear=False):
        if clear:
            on.difference_update({(a, b) for a in range(x - 1, right) for b in range(y - block.up - 1, y + block.down + 1)})
        on.update((a + x, b + y) for a, b in block.dots if left <= a + x < right and 0 <= b + y < HIGH)

    if view.dark:
        return on
    if view.words is not None:
        for i, line in enumerate(view.words[:4]):
            block = letters(line, 7)
            draw(block, 0, 3 + 8 * i)
    if view.table:
        _draw_table(view.table, on, draw)
    for row, face in ((view.typed, 9), (view.below, 7 if view.table else 9)):
        if row is None:
            continue
        block = Layout(view.cursor and view.cursor[:2]).row(row, face)
        left = 0
        if row is view.below:
            y = HIGH - 1 - block.down
        else:
            y = block.up + (1 if block.up + block.down < HIGH - 1 else 0)
            if view.label:
                name = letters(view.label, face)
                left = name.wide
        x = 1 + left
        if block.cursor:
            at, top, low = block.cursor
            x = min(x, WIDE - 8 - at)  # the place that is typed at stays on the glass
            if block.up + block.down >= HIGH:
                y = min(max(y, -top), HIGH - 1 - low)
        if view.label and row is view.typed and x > left:
            draw(name, 1, y)
        draw(block, x, y)
        if block.cursor:
            shape = view.cursor[2]
            if shape == "take":
                on.update((x + at - 1 + a, y + b) for a in range(3) for b in range(top + a, low - a + 1))
            elif shape == "over":
                on.update((x + at + a, y + low + 1) for a in range(5))
            else:
                on.update((x + at - 1, y + b) for b in range(top, low + 1))
        _arrows(on, x, block.wide, y)
    low = HIGH - 1
    for i, row in reversed([*enumerate(view.answers)]):
        block = Layout().row(row, 7 if view.table else 9)
        wide = block.wide - 1
        x = WIDE - wide if wide <= WIDE else max(-view.shift * 6, WIDE - 6 - wide)
        y = low - block.down
        draw(block, x, y, clear=True)
        if view.labels:
            draw(letters(view.labels[i], 9), 0, y)
        _arrows(on, x, wide, y)
        low = y - block.up - 2
    return on


def _arrows(on, x, wide, y):
    """A small arrow at the end that there is more beyond."""
    for more, side, step in ((x < 0, 0, 1), (x + wide > WIDE + 1, WIDE - 1, -1)):
        if more:
            on.difference_update({(side + step * a, y + b) for a in range(5) for b in range(-5, 6)})
            on.update((side + step * a, y + b) for a in range(4) for b in range(-a, a + 1))


def _draw_table(table, on, draw):
    left = 9 if table.numbered or table.framed or table.title else 0
    count = len(table.heads) or len(table.cells[0])
    wide = min(28, (WIDE - left - (3 if table.framed else 0)) // count)
    if table.title:
        draw(letters(table.title, 5), 0, 2)
    for i, head in enumerate(table.heads):
        block = letters(head, 3)
        draw(block, left + i * wide + max(1, (wide - block.wide) // 2), 1)
    for r in range(table.first, min(table.first + 3, len(table.cells))):
        y = 7 + 6 * (r - table.first)
        if table.numbered:
            draw(letters(str(r + 1), 3), 0 if r > 8 else 4, y)
        for c, text in enumerate(table.cells[r]):
            block = letters(text, 3)
            end = left + (c + 1) * wide + (1 if table.framed else 0)
            x = end - block.wide
            if (r, c) == tuple(table.at):
                on.update((a, b) for a in range(end - wide + 1, end) for b in range(y - 2, y + 5))
                on.difference_update((a + x, b + y) for a, b in block.dots)
            else:
                draw(block, x, y)
    for text in table.right:
        block = letters(text, 7)
        if len(table.cells) == 1 and not table.numbered:
            draw(block, WIDE - block.wide + 1, 17)
        else:
            draw(block, left + count * wide + 6, 4)
    if table.framed:
        high = min(3, len(table.cells)) * 6
        end = left + count * wide + 1
        for x, step in ((left - 3, 1), (end, -1)):
            on.update((x, b) for b in range(5, 6 + high))
            on.update((x + step, b) for b in (5, 5 + high))
    elif table.numbered:
        on.update((7, b) for b in range(0, 23))


def paint(view: View, scale=6) -> bytes:
    """The whole glass as a PNG, the strip of words over it included."""
    image = Image.new("RGB", ((WIDE + 4) * scale, (HIGH + STRIP + 4) * scale), GLASS)
    draw = ImageDraw.Draw(image)
    if not view.dark:
        top = (STRIP + 2) * scale
        pale = max(0, -view.contrast) * 0.15  # of the contrast that is set
        ink = tuple(round(a + (b - a) * pale) for a, b in zip(INK, GLASS))
        soft = tuple((a * 5 + b) // 6 for a, b in zip(ink, GLASS))
        for x, y in dots_of(view):
            a, b = (x + 2) * scale, top + y * scale
            draw.rectangle((a, b, a + scale - 1, b + scale - 1), soft)
            draw.rectangle((a, b, a + scale - 2, b + scale - 2), ink)
        _icons(draw, view.icons, scale)
    out = io.BytesIO()
    image.save(out, "PNG", compress_level=3)
    return out.getvalue()


def _icons(draw, icons, scale):
    font, x, high = ImageFont.load_default(round(5.2 * scale)), 2 * scale, STRIP * scale
    for names in ICONS:
        arrow, boxed = names[0] in ("▲", "▼"), len(names[0]) == 1
        wide = 4 * scale if arrow else max(draw.textlength(n, font) for n in names) + (scale * 1.6 if boxed else 0)
        name = next((n for n in names if n in icons), None)
        if name and arrow:
            up, low = scale * 2.4, high - scale * 0.8
            draw.polygon([(x, low), (x + wide, low), (x + wide / 2, up)] if name == "▲" else
                         [(x, up), (x + wide, up), (x + wide / 2, low)], INK)
        elif name:
            if boxed:
                draw.rectangle((x, scale * 1.4, x + wide, high + scale * 0.2), INK)
            draw.text((x + wide / 2, high / 2 + scale * 0.75), name, GLASS if boxed else INK, font, anchor="mm")
        x += wide + scale * 2
