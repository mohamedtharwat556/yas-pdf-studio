"""Writes a sum as it stands on paper, smooth and with nothing behind it: a picture to be put on the board."""
from __future__ import annotations

import io
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont

from calculator.dots import FACES, look
from calculator.line import RAISED, Box

EM = 96  # dots to the size of the letters
FONT = Path(__file__).resolve().parent.parent / "assets" / "fonts" / "Cairo.ttf"
# The letters the font does not have, as lines through points in a square one high that stands on the line of the letters.
DRAWN = {
    "Σ": (.62, [[(.54, .08), (.54, 0), (.04, 0), (.32, .36), (.04, .72), (.54, .72), (.54, .62)]]),
    "Π": (.66, [[(.12, 0), (.12, .72)], [(.02, .72), (.62, .72)], [(.52, .72), (.52, 0)]]),
    "∠": (.7, [[(.56, .6), (.06, 0), (.64, 0)]]),
    "→": (.86, [[(.08, .3), (.76, .3)], [(.56, .48), (.76, .3), (.56, .12)]]),
    "▸": (.5, [[(.1, .08), (.42, .3), (.1, .52), (.1, .08)]]),
    "⌟": (.5, [[(.08, 0), (.42, 0), (.42, .5)]]),
    "θ": (.54, [[(.27, 0), (.12, .1), (.06, .36), (.12, .62), (.27, .72), (.42, .62), (.48, .36), (.42, .1), (.27, 0)], [(.07, .36), (.47, .36)]]),
}


@lru_cache(64)
def font(size):
    out = ImageFont.truetype(FONT, size)
    try:
        out.set_variation_by_axes([600])
    except OSError:
        pass  # thinner letters, then
    return out


@dataclass
class Block:
    """Marks about a line through the middle: up from it is less than nothing."""
    wide: float = 0
    up: float = 0
    down: float = 0
    marks: list = field(default_factory=list)  # ("text", x, y, size, words) or ("line", width, points)

    def put(self, other, x=0.0, y=0.0):
        for kind, a, b, *rest in other.marks:
            if kind == "text":
                self.marks.append((kind, a + x, b + y, *rest))
            else:
                self.marks.append((kind, a, [(p + x, q + y) for p, q in b]))
        self.wide, self.up, self.down = max(self.wide, x + other.wide), max(self.up, other.up - y), max(self.down, other.down + y)
        return self

    def beside(self, other):
        return self.put(other, self.wide)

    def line(self, width, *points):
        self.marks.append(("line", width, [*points]))
        for x, y in points:
            self.wide, self.up, self.down = max(self.wide, x), max(self.up, -y), max(self.down, y)
        return self


def words(text, size) -> Block:
    """On one line, with the low and the high signs that _ and ^ give."""
    out, low = Block(up=size * .46, down=size * .4), size * .3  # where the letters stand
    at, rest, mark = 0, iter(text), ""
    for c in rest:
        c = "i" if c == "𝐢" else c
        if c in "_^":
            c, mark = next(rest, " "), c
        s = size * (.6 if mark else 1)
        y = low + (size * .16 if mark == "_" else -size * .38 if mark else 0)
        if mark == "^":
            out.up = max(out.up, size * .62)
        if c == " ":
            wide = s * .3
        elif c in DRAWN:
            wide, lines = DRAWN[c]
            out.marks += [("line", s * .075, [(at + a * s, y - b * s) for a, b in line]) for line in lines]
            wide *= s
        elif font(EM).getmask(c).getbbox() != font(EM).getmask("￿").getbbox():
            wide = font(round(s)).getlength(c)
            space = s * .12 if c in "+−×÷=<>≤≥≠" and text == c else 0
            out.marks.append(("text", at + space, y, round(s), c))
            wide += 2 * space
        else:  # the dots of the glass, joined
            art, step = FACES[9].get(c, FACES[9]["▢"]), s * .085
            out.marks += [("line", step, [(at + (x + .5) * step, y - (8 - r) * step), (at + (x + 1.2) * step, y - (8 - r) * step)])
                          for r, line in enumerate(art) for x, d in enumerate(line) if d == "#"]
            wide = (len(art[0]) + 1.5) * step
        at += wide
        mark = ""
    out.wide = at
    return out


def row(items, size=EM) -> Block:
    out, before = words("", size), None
    for item, after in zip(items, [*items[1:], None]):
        if isinstance(item, Box):
            block = globals()["_" + item.kind](item.slots, size, before)
            if item.kind in ("frac", "mixed") and (after.kind if isinstance(after, Box) else after) in RAISED:
                block = _held(Block(), block, size)
        else:
            block = words("×10" if item == "×10" else look(item), size)  # the glass has a small 10 there, and paper has not
            if item == "neg" or item in "+−" and before is None:  # a sign of its own, close to what it is before
                block = words("", size).put(words("−" if item == "neg" else item, size * .999), -size * .1)
                block.wide -= size * .1
        out.put(block, out.wide)
        before = block
    return out


def _over(top, low, size):
    out, wide, thick = Block(), max(top.wide, low.wide) + size * .24, size * .06
    out.put(top, (wide - top.wide) / 2, -size * .1 - top.down).put(low, (wide - low.wide) / 2, size * .1 + low.up)
    out.line(thick, (size * .06, 0), (wide - size * .06, 0))
    out.wide = wide + size * .04
    return out


def _frac(slots, size, before):
    return _over(row(slots[0], size * .84), row(slots[1], size * .84), size)


def _mixed(slots, size, before):
    out = row(slots[0], size)
    return out.put(_frac(slots[1:], size, None), out.wide)


def _rooted(inside, size, index=None):
    out, at, thick = Block(), 0, size * .06
    top, low = -inside.up - size * .06, inside.down - size * .06
    if index:
        at = max(0, index.wide - size * .22)
        out.put(index, 0, low - size * .46 - index.down)
    out.line(thick, (at + size * .02, low - size * .3), (at + size * .12, low - size * .36), (at + size * .26, low), (at + size * .44, top),
             (at + size * .52 + inside.wide, top))
    out.put(inside, at + size * .46)
    out.wide = at + size * .6 + inside.wide
    return out


def _root(slots, size, before):
    return _rooted(row(slots[0], size), size)


def _cbrt(slots, size, before):
    return _rooted(row(slots[0], size), size, words("3", size * .5))


def _nroot(slots, size, before):
    return _rooted(row(slots[1], size), size, row(slots[0], size * .5))


def _pow(slots, size, before):
    up = row(slots[0], size * .62)
    return Block().put(up, -size * .02, -(before.up if before else size * .46) + size * .4 - up.down)


def _raised(word, slots, size):
    out = words(word, size)
    return out.put(_pow(slots, size, out), out.wide)


def _tenpow(slots, size, before):
    return _raised("10", slots, size)


def _epow(slots, size, before):
    return _raised("e", slots, size)


def _abs(slots, size, before):
    inside, out = row(slots[0], size), Block()
    out.line(size * .06, (size * .12, -inside.up), (size * .12, inside.down)).put(inside, size * .22)
    at = out.wide + size * .1
    out.line(size * .06, (at, -inside.up), (at, inside.down))
    out.wide = at + size * .12
    return out


def _recur(slots, size, before):
    inside = row(slots[0], size)
    out = Block().put(inside).line(size * .055, (size * .05, -size * .52), (inside.wide - size * .05, -size * .52))
    out.wide = inside.wide
    return out


def _held(out, inside, size):
    """In brackets as high as what is in them, after what is there."""
    up, down, x = inside.up, inside.down, out.wide + size * .06
    bend, thick = size * .14, size * .06
    out.line(thick, (x + bend, -up), (x + bend * .3, -up + bend * 1.3), (x, 0 if up == down else (down - up) / 2), (x + bend * .3, down - bend * 1.3),
             (x + bend, down))
    out.put(inside, x + bend * 1.4)
    x = out.wide + bend * 1.4
    out.line(thick, (x - bend, -up), (x - bend * .3, -up + bend * 1.3), (x, 0 if up == down else (down - up) / 2), (x - bend * .3, down - bend * 1.3),
             (x - bend, down))
    out.wide = x + size * .08
    return out


def _logb(slots, size, before):
    out, base = words("log", size), row(slots[0], size * .6)
    out.put(base, out.wide, size * .22 + base.up * .4)
    return _held(out, row(slots[1], size), size)


def _int(slots, size, before):
    of, low, high = row(slots[0], size), row(slots[1], size * .55), row(slots[2], size * .55)
    up, down = max(of.up, size * .62), max(of.down, size * .62)
    out = Block().line(size * .07, (size * .46, -up + size * .06), (size * .38, -up), (size * .3, -up + size * .12), (size * .2, down - size * .12),
                       (size * .12, down), (size * .04, down - size * .06))
    out.put(high, size * .5, -up + high.up * .5).put(low, size * .32, down - low.down * .3)
    at = out.wide + size * .08
    return out.put(of, at).put(words("dx", size), at + of.wide + size * .08)


def _diff(slots, size, before):
    out = _held(_over(words("d", size * .84), words("dx", size * .84), size), row(slots[0], size), size)
    low = row(["X", "=", *slots[1]], size * .55)
    at, down = out.wide + size * .04, max(out.down, size * .5)
    out.line(size * .06, (at, -out.up), (at, down))
    return out.put(low, at + size * .1, down - low.down * .6)


def _many(sign, slots, size):
    low, high = row(["X", "=", *slots[1]], size * .5), row(slots[2], size * .5)
    big = words(sign, size * 1.35)
    wide = max(low.wide, high.wide, big.wide)
    out = Block().put(big, (wide - big.wide) / 2)
    out.put(high, (wide - high.wide) / 2, -size * .58 - high.down).put(low, (wide - low.wide) / 2, size * .5 + low.up)
    return _held(out, row(slots[0], size), size)


def _sum(slots, size, before):
    return _many("Σ", slots, size)


def _prod(slots, size, before):
    return _many("Π", slots, size)


def table(cells, size=EM) -> Block:
    """The rows of a matrix in its brackets. Each cell is a row itself."""
    blocks = [[row(cell, size) for cell in line] for line in cells]
    wides = [max(b.wide for b in column) for column in zip(*blocks)]
    ups, downs = [max(b.up for b in line) for line in blocks], [max(b.down for b in line) for line in blocks]
    gap, high, x = size * .6, sum(ups + downs) / 2 + size * .1 * len(blocks), size * .12
    out = Block(wide=x + size * .2, up=high, down=high)
    for c, wide in enumerate(wides):
        y = -high
        for line, up, down in zip(blocks, ups, downs):
            out.put(line[c], x + size * .3 + (wide - line[c].wide) / 2, y + size * .1 + up)
            y += up + down + size * .2
        x += wide + gap
    end = x - gap + size * .56
    for at, way in ((size * .12, 1), (end, -1)):
        out.line(size * .06, (at + way * size * .14, -high), (at, -high), (at, high), (at + way * size * .14, high))
    out.wide = end + size * .1
    return out


def picture(lines, colour="#000000"):
    """Rows, or blocks that are ready, one under the other, as a PNG that can be seen through. With it how many letters wide and high it is."""
    blocks = [b if isinstance(b, Block) else row(b) for b in lines]
    edge, gap = round(EM * .12), EM * .14
    wide = round(max(b.wide for b in blocks)) + 2 * edge
    high = round(sum(b.up + b.down for b in blocks) + gap * (len(blocks) - 1)) + 2 * edge
    ink = ImageColor.getrgb(colour)[:3]
    mask = Image.new("L", (wide, high))
    draw, y = ImageDraw.Draw(mask), edge
    for block in blocks:
        y += block.up
        for kind, a, b, *rest in block.marks:
            if kind == "text":
                size, text = rest
                draw.text((a + edge, b + y), text, 255, font(size), anchor="ls")
            else:
                points = [(p + edge, q + y) for p, q in b]
                draw.line(points, 255, max(2, round(a)), joint="curve")
                r = max(1, a / 2)
                for p, q in (points[0], points[-1]):
                    draw.ellipse((p - r, q - r, p + r, q + r), 255)
        y += block.down + gap
    image = Image.new("RGBA", mask.size, (*ink, 0))
    image.putalpha(mask)
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue(), wide / EM, high / EM
