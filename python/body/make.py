"""Draws the body of the calculator, src/assets/calculator.png, with the browser of this computer: python body/make.py"""
import io
import subprocess
import sys
import tempfile
from html import escape
from pathlib import Path

from PIL import Image, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "src"))
from calculator.body import GLASS, HIGH, KEYS, PAD, WIDE  # noqa: E402

BROWSERS = ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe")
SCALE = 3
GOLD, RED, BLUE, VIOLET, DARK, WHITE = "#a8730f", "#c3214f", "#1c5fa8", "#7a3fa0", "#20252b", "#ffffff"

# What is written. {…} is a small drawing, and _x and ^x are a low and a high sign.
ON_KEY = {
    "calc": "CALC", "int": "{int}", "inverse": "𝑥^-^1", "logb": "log{low}{box}", "frac": "{frac}", "root": "{root}", "square": "𝑥^2",
    "pow": "𝑥{high}", "log": "log", "ln": "ln", "neg": "(−)", "dms": "° ’ ”", "hyp": "hyp", "sin": "sin", "cos": "cos", "tan": "tan",
    "rcl": "RCL", "eng": "ENG", "(": "(", ")": ")", "sd": "S⇔D", "m+": "M+", "del": "DEL", "ac": "AC", ".": "•", "×10": "×10^𝑥", "ans": "Ans"}
OVER = {  # key: what is written over it, with its colour
    "calc": (("SOLVE", GOLD), ("=", RED)), "int": (("{diff}", GOLD), (":", RED)), "inverse": (("𝑥!", GOLD),),
    "logb": (("{sum}", GOLD), ("{prod}", RED)), "frac": (("{mixed}", GOLD), ("÷R", RED)), "root": (("{cbrt}", GOLD), ("{recur}", RED)),
    "square": (("𝑥^3", GOLD), ("DEC", BLUE)), "pow": (("{nroot}", GOLD), ("HEX", BLUE)), "log": (("10{high}", GOLD), ("BIN", BLUE)),
    "ln": (("𝑒{high}", GOLD), ("OCT", BLUE)), "neg": (("∠", VIOLET), ("A", RED)), "dms": (("FACT", GOLD), ("B", RED)),
    "hyp": (("Abs", GOLD), ("C", RED)), "sin": (("sin^-^1", GOLD), ("D", RED)), "cos": (("cos^-^1", GOLD), ("E", RED)),
    "tan": (("tan^-^1", GOLD), ("F", RED)), "rcl": (("STO", GOLD),), "eng": (("←", GOLD), ("𝒊", VIOLET)), "(": (("%", GOLD),),
    ")": ((",", GOLD), ("X", RED)), "sd": (("{ways}", GOLD), ("Y", RED)), "m+": (("M−", GOLD), ("M", RED)),
    "7": (("CONST", GOLD),), "8": (("CONV", GOLD),), "9": (("CLR", GOLD),), "del": (("INS", GOLD),), "ac": (("OFF", GOLD),),
    "4": (("MATRIX", GOLD),), "5": (("VECTOR", GOLD),), "6": (("VERIFY", GOLD),), "×": (("𝑛P𝑟", GOLD), ("GCD", RED)),
    "÷": (("𝑛C𝑟", GOLD), ("LCM", RED)), "1": (("STAT/DIST", GOLD),), "2": (("CMPLX", GOLD),), "3": (("BASE", GOLD),),
    "+": (("Pol", GOLD), ("Int", RED)), "−": (("Rec", GOLD), ("Intg", RED)), "0": (("Rnd", GOLD),), ".": (("Ran#", GOLD), ("RanInt", RED)),
    "×10": (("π", GOLD), ("𝑒", RED)), "ans": (("DRG▸", GOLD), ("PreAns", RED)), "=": (("≈", GOLD),),
    "shift": (("SHIFT", GOLD),), "alpha": (("ALPHA", RED),), "mode": (("MODE", DARK), ("SETUP", GOLD)), "on": (("ON", DARK),)}


def full(x, y, w, h, c):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{c}"/>'


def hollow(x, y, w, h, c):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="none" stroke="{c}" stroke-width=".8"/>'


def way(d, c, wide=1):
    return f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{wide}" stroke-linejoin="round" stroke-linecap="round"/>'


def word(x, y, text, size, c):
    return f'<text x="{x}" y="{y}" font-size="{size}" fill="{c}">{text}</text>'


# Small drawings on a square ten high, their width first. Zero is the line the letters stand on.
SIGNS = {
    "box": (5.5, lambda c: hollow(.6, -6, 4.2, 6, c)),
    "low": (4.5, lambda c: full(.6, -1.6, 2.9, 3.8, c)),
    "high": (4.5, lambda c: full(.6, -9, 3, 4, c)),
    "frac": (8, lambda c: full(2, -10, 4, 4.6, c) + way("M.5-3.9H7.5", c, .9) + hollow(2, -2.2, 4, 4.6, c)),
    "mixed": (10, lambda c: full(0, -5.4, 2.8, 4.4, c) + hollow(5, -8.6, 2.8, 3.4, c) + way("M3.9-3.6H9", c, .8) + hollow(5, -2, 2.8, 3.4, c)),
    "root": (12, lambda c: way("M.6-4 2-4.8 4 .8 6-9H11.6", c, .9) + full(6.8, -6.6, 4, 6.6, c)),
    "cbrt": (11, lambda c: word(0, -5, "3", 5.4, c) + way("M1.4-3 2.6-3.6 4 .6 5.6-8H10.6", c, .8) + full(6.3, -6, 3.4, 5.8, c)),
    "nroot": (11, lambda c: full(0, -8.6, 2.4, 3.4, c) + way("M1.4-3 2.6-3.6 4 .6 5.6-8H10.6", c, .8) + hollow(6.4, -5.8, 3.2, 5, c)),
    "recur": (6, lambda c: full(1.3, -6, 3.4, 5.6, c) + '<circle cx="3" cy="-8.2" r=".9" fill="%s"/>' % c),
    "int": (20, lambda c: way("M5-9.6Q3.4-11 3-8L2 .4Q1.6 3.4 0 2", c, 1) + full(5.6, -10, 2.4, 3.2, c) + full(4, -.4, 2.4, 3.2, c)
            + hollow(9, -6, 3.6, 5.6, c) + word(13.4, 0, "d𝑥", 8, c)),
    "diff": (14, lambda c: word(1.4, -4.6, "d", 5.6, c) + way("M0-3.7H7", c, .7) + word(0, 1.4, "d𝑥", 5.6, c) + hollow(8.6, -6.4, 3.2, 5.6, c)),
    "sum": (7, lambda c: word(0, 0, "Σ", 9, c)), "prod": (7, lambda c: word(0, 0, "Π", 9, c)),
    "ways": (24, lambda c: word(0, -1, "a", 6, c) + way("M3.8-3.4H7.6", c, .6) + word(4.2, -4.2, "b", 4.6, c) + word(4.4, .8, "c", 4.6, c)
             + word(8.4, -1, "⇔", 7, c) + way("M16.4-3.4H20", c, .6) + word(16.8, -4.2, "d", 4.6, c) + word(17, .8, "c", 4.6, c)),
}
FONT = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", 200)
WIDTHS = {"⇔": .9, "∠": .62, "←": .9, "▸": .5, "𝑛": .62, "𝑟": .46, "𝒊": .38}


def long(text, size):
    """How long it will be, near enough to stand it in the middle."""
    wide, rest, small = 0, text, False
    while rest:
        if rest[0] == "{":
            name, rest = rest[1:].split("}", 1)
            wide += SIGNS[name][0] * size / 10
            continue
        c, rest = rest[0], rest[1:]
        if c in "_^" and rest:
            small = True
            continue
        wide += (WIDTHS.get(c) or (.56 if ord(c) > 0xffff else FONT.getlength(c) / 200)) * size * (.66 if small else 1)
        small = False
    return wide


def say(text, x, y, size, colour, bold=600):
    """Writes it with its middle at x."""
    at, out, rest, small = x - long(text, size) / 2, [], text, ""
    while rest:
        if rest[0] == "{":
            name, rest = rest[1:].split("}", 1)
            wide, draw = SIGNS[name]
            out.append(f'<g transform="translate({at:.2f} {y}) scale({size / 10})">{draw(colour)}</g>')
            at += wide * size / 10
            continue
        c, rest = rest[0], rest[1:]
        if c in "_^" and rest:
            small = c
            continue
        s = size * (.66 if small else 1)
        out.append(f'<text x="{at:.2f}" y="{y - (size * .36 if small == "^" else -size * .16 if small else 0):.2f}" font-size="{s:.2f}" '
                   f'fill="{colour}" font-weight="{bold}">{escape(c)}</text>')
        at += long(c, s)
        small = ""
    return "".join(out)


def words(parts, x, y, size, wide):
    """One beside the other over a key, each made to fit."""
    sizes = [size * (1.3 if t[0] == "{" else 1) for t, _ in parts]  # the drawings have thinner lines than the words
    if len(parts) == 1:
        return [say(parts[0][0], x, y, sizes[0], parts[0][1])]
    lengths = [long(t, s) for (t, _), s in zip(parts, sizes)]
    gap = max(3, wide - sum(lengths))
    fits = min(1, (wide + 4) / (sum(lengths) + gap))
    at, out = x - (sum(lengths) * fits + gap) / 2, []
    for (text, colour), w, s in zip(parts, lengths, sizes):
        out.append(say(text, at + w * fits / 2, y, s * fits, colour))
        at += w * fits + gap
    return out


def key(name):
    x, y, w, h = KEYS[name]
    out, numbers = [], y > 400
    left, top = x - w / 2, y - h / 2
    if w == h:
        out.append(f'<circle cx="{x}" cy="{y + 1.6}" r="{w / 2 + .6}" fill="#6d747b"/><circle cx="{x}" cy="{y}" r="{w / 2}" fill="url(#pale)" '
                   f'stroke="#7b838a" stroke-width=".7"/>')
        out.append(f'<ellipse cx="{x}" cy="{y - 5}" rx="9" ry="4.6" fill="#fff" opacity=".55"/>')
        out += words(OVER[name], x, y - 18.6, 7.4, 34)
        return "".join(out)
    fill = "green" if name in ("del", "ac") else "grey" if numbers else "light"
    r = 6.5 if numbers else 5
    out.append(f'<rect x="{left - .5}" y="{top + 1.6}" width="{w + 1}" height="{h + .4}" rx="{r + .4}" fill="{"#2b2f34" if numbers else "#7b8289"}"/>')
    out.append(f'<rect x="{left}" y="{top}" width="{w}" height="{h}" rx="{r}" fill="url(#{fill})" stroke="{"#33383e" if numbers else "#6f767d"}" '
               'stroke-width=".7"/>')
    out.append(f'<rect x="{left + 2}" y="{top + 1.2}" width="{w - 4}" height="{h * .4}" rx="{r - 2}" fill="#fff" opacity="{.13 if numbers else .5}"/>')
    text, colour = ON_KEY.get(name, name), WHITE if numbers else DARK
    size = {"del": 13, "ac": 13, "ans": 14, "×10": 13}.get(name, 20) if numbers else 10 if name in ("calc", "sd", "int", "logb") else 11.5
    out.append(say(text, x, y + size * (.33 if text[0] != "{" else .4), size, colour, 600))
    out += words(OVER[name], x, top - 3, 8 if numbers else 7.6, w)
    return "".join(out)


def pad():
    x, y, across, along = PAD
    out = [f'<ellipse cx="{x}" cy="{y + 2}" rx="{across + .8}" ry="{along + .8}" fill="#6d747b"/>'
           f'<ellipse cx="{x}" cy="{y}" rx="{across}" ry="{along}" fill="url(#pale)" stroke="#7b838a" stroke-width=".8"/>'
           f'<ellipse cx="{x}" cy="{y}" rx="{across * .36}" ry="{along * .36}" fill="#c9ced2" stroke="#9aa1a7" stroke-width=".7"/>']
    for dx, dy, turn in ((0, -1, 0), (1, 0, 90), (0, 1, 180), (-1, 0, 270)):
        out.append(f'<path d="M0-4.4 5 3.4H-5Z" fill="#3b4249" transform="translate({x + dx * across * .7} {y + dy * along * .7}) rotate({turn})"/>')
    return "".join(out)


def body():
    left, top, wide, high = GLASS
    cells = "".join(f'<rect x="{196 + 25 * i}" y="13" width="24" height="20" fill="url(#sun)"/>' for i in range(4))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{WIDE}" height="{HIGH}" viewBox="0 0 {WIDE} {HIGH}"
 font-family="Arial, 'Segoe UI Symbol', 'Cambria Math', sans-serif">
<defs>
<linearGradient id="shell" x2="0" y2="1"><stop stop-color="#e9ecee"/><stop offset=".5" stop-color="#d5d9dd"/><stop offset="1" stop-color="#bfc5ca"/></linearGradient>
<linearGradient id="pale" x2="0" y2="1"><stop stop-color="#fdfdfd"/><stop offset="1" stop-color="#d3d7da"/></linearGradient>
<linearGradient id="light" x2="0" y2="1"><stop stop-color="#fafbfb"/><stop offset="1" stop-color="#cdd2d6"/></linearGradient>
<linearGradient id="grey" x2="0" y2="1"><stop stop-color="#7d858d"/><stop offset="1" stop-color="#525a62"/></linearGradient>
<linearGradient id="green" x2="0" y2="1"><stop stop-color="#3fa47f"/><stop offset="1" stop-color="#1c7a58"/></linearGradient>
<linearGradient id="sun" x2="1" y2="1"><stop stop-color="#4a3f45"/><stop offset="1" stop-color="#2b2529"/></linearGradient>
</defs>
<path d="M22 .8H290Q311.2.8 311.2 22V560Q311.2 599.2 272 599.2H40Q.8 599.2.8 560V22Q.8.8 22 .8Z" fill="url(#shell)" stroke="#8b9299" stroke-width="1.4"/>
<path d="M22 3H290Q309 3 309 22V560" fill="none" stroke="#fff" stroke-width="1.2" opacity=".8"/>
<text x="20" y="25" font-size="19" font-weight="800" fill="#1b3f66" letter-spacing="1">YAS</text>
<text x="20" y="35" font-size="6.6" font-weight="600" fill="#4a525a" letter-spacing=".7">SCIENTIFIC CALCULATOR</text>
<rect x="193" y="10" width="105" height="26" rx="3" fill="#171417"/>{cells}
<rect x="{left - 12}" y="{top - 6}" width="{wide + 24}" height="{high + 15}" rx="9" fill="#4b545d"/>
<rect x="{left - 10.5}" y="{top - 4.5}" width="{wide + 21}" height="{high + 12}" rx="8" fill="#2f363d"/>
<rect x="{left - 1.5}" y="{top - 1.5}" width="{wide + 3}" height="{high + 3}" rx="2.5" fill="#1c2126"/>
<rect x="{left}" y="{top}" width="{wide}" height="{high}" fill="#b0c4b2"/>
{pad()}{"".join(key(k) for k in KEYS)}
</svg>'''


def main():
    browser = next(p for root in ("C:/Program Files", "C:/Program Files (x86)") for b in BROWSERS if (p := Path(root, b)).exists())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        page, shot = Path(folder, "body.html"), Path(folder, "body.png")
        page.write_text(f'<!doctype html><meta charset="utf-8"><style>body{{margin:0}}svg{{display:block}}</style>{body()}', encoding="utf-8")
        subprocess.run([browser, "--headless=new", "--disable-gpu", f"--user-data-dir={Path(folder, 'profile')}", "--hide-scrollbars",
                        "--default-background-color=00000000", f"--force-device-scale-factor={SCALE}", f"--window-size={WIDE + 300},{HIGH + 200}",
                        f"--screenshot={shot}", page.as_uri()], check=True)
        image = Image.open(io.BytesIO(shot.read_bytes())).convert("RGBA").crop((0, 0, WIDE * SCALE, HIGH * SCALE))
    out = HERE.parent / "src" / "assets" / "calculator.png"
    image.save(out, optimize=True)
    print(out, image.size, out.stat().st_size)


main()
