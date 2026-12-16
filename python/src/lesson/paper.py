"""What an empty board is printed with. Kept as plain lines, so the screen and the exported file draw the same ones."""
from PIL import Image, ImageDraw, ImageFont

FAINT, MID, STRONG, RED = 0xFFC9D3DE, 0xFF9FB0C2, 0xFF5B6F86, 0xFFE5A3A3
PAPERS = {"plain": "سادة", "lined": "مسطّر", "squared": "مربعات", "dotted": "نقط", "copybook": "خط عربي", "axes": "محاور"}
LABEL = 12  # height of the numbers along the axes


def centre(size):
    """Where the axes cross: on a line of the squares, as near the middle as there is one."""
    return tuple(round(side / 40) * 20 for side in size)


def marks(kind, size):
    """(lines, labels): each line is (x1, y1, x2, y2, argb, width), each label (x, y, text) around its middle."""
    w, h = size
    lines, labels = [], []

    def across(y, argb=FAINT, width=1):
        lines.append((0, y, w, y, argb, width))

    def down(x, argb=FAINT, width=1):
        lines.append((x, 0, x, h, argb, width))

    if kind == "lined":
        for y in range(60, int(h), 32):
            across(y, MID)
        down(w - 72, RED, 1.5)  # the margin of an Arabic exercise book is on the right
    elif kind in ("squared", "axes"):
        for i in range(int(w // 20) + 1):
            down(i * 20, FAINT if i % 5 else MID)
        for i in range(int(h // 20) + 1):
            across(i * 20, FAINT if i % 5 else MID)
    elif kind == "dotted":
        lines += [(x, y, x, y, MID, 2.8) for x in range(20, int(w), 20) for y in range(20, int(h), 20)]
    elif kind == "copybook":
        # A band is one written line: two guides for the tall letters, the line itself, and one for the tails.
        for top in range(36, int(h) - 72, 90):
            across(top)
            across(top + 22)
            across(top + 44, STRONG, 1.6)
            across(top + 72)
    if kind == "axes":
        cx, cy = centre(size)
        across(cy, STRONG, 2)
        down(cx, STRONG, 2)
        for n in range(1, int(w // 80) + 1):
            labels += [(cx + s * n * 40, cy + 12, str(s * n)) for s in (1, -1) if 8 < cx + s * n * 40 < w - 8]
        for n in range(1, int(h // 80) + 1):
            labels += [(cx - 13, cy - s * n * 40, str(s * n)) for s in (1, -1) if 8 < cy - s * n * 40 < h - 8]
        labels += [(w - 10, cy - 12, "x"), (cx + 12, 10, "y")]
    return lines, labels


def picture(kind, size, width_px) -> Image.Image:
    ratio = width_px / size[0]
    image = Image.new("RGB", (width_px, round(size[1] * ratio)), "white")
    draw = ImageDraw.Draw(image)
    lines, labels = marks(kind, size)
    for x1, y1, x2, y2, argb, width in lines:
        color, half = f"#{argb & 0xFFFFFF:06x}", max(1, width * ratio) / 2
        shape = draw.ellipse if (x1, y1) == (x2, y2) else draw.rectangle
        # Whole pixels, or thin lines come out some darker than others.
        left, top = round(x1 * ratio - half), round(y1 * ratio - half)
        thick = max(1, round(half * 2))
        shape((left, top, (left if x1 == x2 else round(x2 * ratio)) + thick - 1,
               (top if y1 == y2 else round(y2 * ratio)) + thick - 1), fill=color)
    if labels:
        font = ImageFont.load_default(LABEL * ratio)
        for x, y, text in labels:
            draw.text((x * ratio, y * ratio), text, f"#{STRONG & 0xFFFFFF:06x}", font, anchor="mm")
    return image
