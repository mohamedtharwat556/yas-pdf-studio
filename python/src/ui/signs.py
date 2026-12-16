"""Small pictures for what no ready icon shows: each is drawn the way a schoolbook draws it."""
import io
import math

from PIL import Image, ImageDraw

INK, LIGHT, RED = "#0f4c81", "#9db4cc", "#e53935"
# On a square of 24: the lines it starts from are light, and what it draws is dark.
_SIGNS = {
    "parallel": ([(3, 17, 17, 5)], [(8, 20, 22, 8)], []),
    "perpendicular": ([(2, 20, 22, 20)], [(12, 20, 12, 3), (12, 15, 17, 15), (17, 15, 17, 20)], []),
    "bisector": ([(3, 20, 22, 20), (3, 20, 14, 3)], [(3, 20, 21, 9)], []),
    "midpoint": ([(2, 12, 22, 12)], [], [(12, 12)]),
}


def sign(kind, side=30, fine=8) -> bytes:
    """`fine` pixels are drawn to the point, so that it stays smooth on any screen."""
    image = Image.new("RGBA", (side * fine, side * fine))
    draw, unit = ImageDraw.Draw(image), side * fine / 24

    def line(x1, y1, x2, y2, ink, width):
        draw.line([(x1 * unit, y1 * unit), (x2 * unit, y2 * unit)], ink, round(width * unit))
        for x, y in ((x1, y1), (x2, y2)):
            dot(x, y, ink, width / 2)

    def dot(x, y, ink, radius):
        draw.circle((x * unit, y * unit), radius * unit, ink)

    base, made, dots = _SIGNS[kind]
    for part in base:
        line(*part, LIGHT, 2.2)
    for part in made:
        line(*part, INK, 2.2 if math.dist(part[:2], part[2:]) > 6 else 1.6)
    for x, y in dots:
        dot(x, y, RED, 3.4)
    out = io.BytesIO()
    image.resize((side * 3, side * 3), Image.LANCZOS).save(out, "PNG")
    return out.getvalue()
