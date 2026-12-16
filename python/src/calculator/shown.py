"""How an answer is written: as a fraction, with roots, as part of π, with a bar over what repeats, or in ten figures."""
from __future__ import annotations

import math
from dataclasses import dataclass
from decimal import Context, Decimal, localcontext
from fractions import Fraction

from calculator.line import Box
from calculator.numbers import CalcError, Cx, Num, figures, recognised, rounded

FIGURES = 10


@dataclass
class Setup:
    """What SHIFT MODE sets."""
    display: str = "MathO"  # or LineO: typed as on paper and answered in a line, or LineIO: all of it in a line
    angle: str = "deg"
    digits: tuple = ("Norm", 1)
    mixed: bool = False
    polar: bool = False
    counts: bool = False  # a column for how many times, in STAT
    two: bool = True  # f(x) and g(x) in TABLE
    repeats: bool = True
    comma: bool = False
    contrast: int = 0

    def round(self, x: Num) -> Num:
        kind, count = self.digits
        d = x.decimal()
        return Num.of(Fraction(rounded(d, count) if kind == "Fix" else figures(d, count or FIGURES if kind == "Sci" else FIGURES)))


def typed(text):
    """Figures as signs of a row."""
    return ["neg" if c == "-" else c for c in text]


def decimal(x, setup) -> list:
    """In ten figures, or as many as were asked for."""
    d = x.decimal() if isinstance(x, Num) else x
    kind, count = setup.digits
    size = abs(d)
    if kind == "Sci":
        return _with_power(d, (count or FIGURES) - 1, keep=bool(count))
    if kind == "Fix":
        if size >= Decimal(10) ** FIGURES:
            return _with_power(d, count, keep=True)
        left = FIGURES - max(1, size.adjusted() + 1 if size else 1)
        return _pointed(f"{_unsigned(rounded(d, min(count, max(0, left)))):f}", setup)
    if size and (size < Decimal(10) ** (-2 if count == 1 else -9) or size >= Decimal(10) ** FIGURES):
        return _with_power(d, FIGURES - 1)
    text = f"{figures(d, FIGURES):f}"
    if len(text.lstrip("-").replace(".", "")) > FIGURES and size >= Decimal(10) ** FIGURES - 1:
        return _with_power(d, FIGURES - 1)  # 9999999999.9 goes up to the next power
    return _pointed(text.rstrip("0").rstrip(".") if "." in text else text, setup)


def _unsigned(d):
    return abs(d) if not d else d  # never -0


def _pointed(text, setup):
    return typed(text.replace(".", ",") if setup.comma else text)


def _with_power(d, places, keep=False):
    if not d:
        return typed(f"{d:.{places}f}" if keep else "0") + (_power(0) if keep else [])
    d = figures(d, places + 1)
    up = d.adjusted()
    with localcontext(Context(prec=60)):
        text = f"{d.scaleb(-up):.{places}f}"
    if not keep and "." in text:
        text = text.rstrip("0").rstrip(".")
    return [*typed(text), *_power(up)]


def _power(up):
    return ["×10", Box("pow", typed(str(up)))]


def engineering(x: Num, up, setup):
    """With a power of ten that goes up in threes."""
    d = x.decimal().scaleb(-up, Context(prec=40))
    kind, count = setup.digits
    if kind == "Fix":
        text = f"{rounded(d, count):f}"
    else:
        text = f"{figures(d, count if kind == 'Sci' and count else FIGURES):f}"
        if kind != "Sci" and "." in text:
            text = text.rstrip("0").rstrip(".")
    return [*_pointed(text, setup), *_power(up)]


def first_power(x: Num, setup):
    """The power of ten that ENG starts from, and whether the number is shown without one now."""
    if x.is_zero:
        return 0, True
    three = math.floor(figures(x.decimal(), FIGURES).adjusted() / 3) * 3
    return three, not any(i == "×10" for i in decimal(x, setup))


# ---- exact ----------------------------------------------------------------------------------------------


def _fits(q: Fraction):
    """Ten places for the whole, the top, the bottom, and the signs between."""
    whole, left = divmod(abs(q.numerator), q.denominator)
    parts = [str(n) for n in (whole, left, q.denominator) if n]
    return sum(map(len, parts)) + len(parts) - 1 <= FIGURES


def over(q: Fraction, natural, mixed=False):
    """A fraction that is not a whole number."""
    sign, top = ["neg"] if q < 0 else [], abs(q.numerator)
    whole, left = divmod(top, q.denominator)
    low = typed(str(q.denominator))
    if mixed and whole:
        if natural:
            return [*sign, Box("mixed", typed(str(whole)), typed(str(left)), low)]
        return [*sign, *typed(str(whole)), "⌟", *typed(str(left)), "⌟", *low]
    if natural:
        return [*sign, Box("frac", typed(str(top)), low)]
    return [*sign, *typed(str(top)), "⌟", *low]


def _rooted(terms):
    """Up to two parts, with whole numbers before the roots and one line under both: (3+√57)/4."""
    if len(terms) > 2 or any(p for _, p in terms):
        return None
    below = math.lcm(*(q.denominator for q in terms.values()))
    parts = sorted(((r, int(q * below)) for (r, _), q in terms.items()), key=lambda p: (p[0] != 1, -p[0]))
    if below >= 100 or any(abs(q) >= 100 or r >= 1000 for r, q in parts):
        return None
    single = len(parts) == 1
    row = []
    for r, q in parts:
        sign = [] if q > 0 and not row else ["+"] if q > 0 else ["neg"] if not row else ["−"]
        number = typed(str(abs(q))) if abs(q) != 1 or r == 1 else []
        row += [*([] if single else sign), *number, *([Box("root", typed(str(r)))] if r > 1 else [])]
    lead = ["neg"] if single and parts[0][1] < 0 else []
    return [*lead, *(row if below == 1 else [Box("frac", row, typed(str(below)))])]


def _round(q: Fraction, natural, mixed):
    """So many times π."""
    if abs(q) * 22 / 7 >= 10 ** 6 or not _fits(q):
        return None
    if q.denominator == 1:
        return [*(typed(str(q.numerator)) if abs(q) != 1 else ["neg"] if q < 0 else []), "π"]
    return [*over(q, natural, mixed), "π"]


def exact(x: Num, natural, mixed):
    """The number as a class would write it, or None if it has no such form or is a whole number."""
    if not x.terms:
        return None
    q = x.ratio
    if q is not None:
        return over(q, natural, mixed) if q.denominator != 1 and _fits(q) else None
    if not natural:
        return None
    if set(x.terms) == {(1, 1)}:
        return _round(x.terms[1, 1], natural, mixed)
    return _rooted(x.terms)


def repeating(x: Num, natural):
    """0.3 with a bar over the 3."""
    q = x.ratio
    if q is None or not _fits(q):
        return None
    first, low = 0, q.denominator
    for p in (2, 5):
        times = 0
        while low % p == 0:
            low //= p
            times += 1
        first = max(first, times)
    if low == 1:
        return None
    long, left = 1, 10 % low
    while left != 1:
        left = left * 10 % low
        long += 1
        if first + long > 95:
            return None
    whole, part = divmod(abs(q), 1)
    if len(str(whole)) + first + long + 4 > 99:
        return None
    shifted = int(part * 10 ** (first + long))
    places = f"{shifted:0{first + long}d}"
    return [*(["neg"] if q < 0 else []), *str(whole), ".", *places[:first], Box("recur", list(places[first:]))]


def degrees(x: Num, setup):
    """2°15°18°: degrees, minutes and seconds."""
    d = rounded(abs(x.decimal()) * 3600, 2)
    if d >= Decimal(3600) * 10 ** 7:
        return decimal(x, setup)
    minutes, seconds = divmod(d, 60)
    whole, minutes = divmod(int(minutes), 60)
    text = f"{seconds:.2f}".rstrip("0").rstrip(".")
    return [*(["neg"] if x.value < 0 and d else []), *str(whole), "°", *str(minutes), "'", *typed(text), '"']


def factors(number: int):
    """Into primes. What has no prime of three figures or fewer in it is left in brackets."""
    row, p = [], 2
    while p < 1000 and number > 1:
        times = 0
        while number % p == 0:
            number //= p
            times += 1
        if times:
            row += [*(["×"] if row else []), *str(p), *([Box("pow", list(str(times)))] if times > 1 else [])]
        p += 1 if p == 2 else 2
    if number > 1:
        row += [*(["×"] if row else []), "(", *str(number), ")"]
    return row or ["1"]


# ---- the ways there are ---------------------------------------------------------------------------------


def ways(x, setup, natural, unit, mixed=None, polar=None) -> dict:
    """Every way there is to write it, in the order that S⇔D goes through them."""
    mixed = setup.mixed if mixed is None else mixed
    if isinstance(x, Cx):
        return _complex(x, setup, natural, unit, setup.polar if polar is None else polar, mixed)
    known, out = recognised(x), {}
    if row := exact(known, natural, mixed):
        out["exact"] = row
        if setup.repeats and (bar := repeating(known, natural)):
            out["repeats"] = bar
    out["decimal"] = decimal(x, setup)
    return out


def part_of(x: Num, setup, mixed):
    known = recognised(x)
    if known.ratio is not None and known.ratio.denominator == 1 and setup.digits[0] == "Norm" and abs(known.value) < 1e10:
        return decimal(known, setup)
    return exact(known, True, mixed)


def _complex(x, setup, natural, unit, polar, mixed):
    first, second = (x.size(), x.angle(unit)) if polar else (x.re, x.im)

    def whole(a, b):
        if polar:
            return [*a, "∠", *b]
        b = [] if b in (["1"], ["neg", "1"]) else b
        sign = ["−"] if second.value < 0 else ["+"]
        b = b[1:] if b[:1] == ["neg"] else b
        if first.is_zero:
            return [*(["neg"] if second.value < 0 else []), *b, "i"]
        return [*a, *sign, *b, "i"]

    out = {}
    if natural:
        a, b = part_of(first, setup, mixed), part_of(second, setup, mixed)
        if a and b:
            out["exact"] = whole(a, b)
    out["decimal"] = whole(decimal(first, setup), decimal(second, setup))
    if out.get("exact") == out["decimal"]:
        del out["exact"]
    return out


def cell(x: Num, setup, room=6):
    """As much of it as goes into a narrow place: a short fraction, or the figures there is room for."""
    q = x.ratio
    if q is not None and q.denominator != 1 and x.look != "dec":
        text = f"{'-' if q < 0 else ''}{abs(q.numerator)}⌟{q.denominator}"
        if len(text) <= room:
            return text
    d = x.decimal()
    if not d:
        return "0"
    up, sign = figures(d, 5).adjusted(), d < 0
    if -2 <= up < room - sign:
        places = max(0, min(room - sign - max(1, up + 1) - 1, 9))
        text = f"{rounded(d, places):f}"
        text = text.rstrip("0").rstrip(".") if "." in text else text
        if text.lstrip("-0.") and len(text) <= room:
            return text
    tail = f"ᴇ{up}"
    places = max(0, room - len(tail) - sign - 2)
    with localcontext(Context(prec=60)):
        text = f"{figures(d, places + 1).scaleb(-up):.{places}f}"
    return (text.rstrip("0").rstrip(".") if "." in text else text) + tail


def flat(row):
    """A row as plain text, to be put on the board as words or read out in a test."""
    out = []
    for i in row:
        if isinstance(i, Box):
            parts = [flat(s) for s in i.slots]
            if i.kind in ("frac", "mixed"):  # what is more than a number stands in brackets
                parts = [f"({p})" if len(s) > 1 and any(isinstance(x, Box) or x in "+−×÷" for x in s) else p for s, p in zip(i.slots, parts)]
            out.append({"frac": "{0}/{1}", "mixed": "{0} {1}/{2}", "root": "√({0})", "cbrt": "³√({0})", "pow": "^({0})", "recur": "[{0}]",
                        "nroot": "{0}√({1})", "logb": "log[{0}]({1})", "abs": "|{0}|", "tenpow": "10^({0})", "epow": "e^({0})",
                        "int": "∫({0},{1},{2})", "diff": "d/dx({0},{1})", "sum": "Σ({0},{1},{2})", "prod": "Π({0},{1},{2})"}[i.kind]
                       .format(*parts))
        else:
            out.append({"neg": "-"}.get(i, i))
    return "".join(out)


def check_whole(x: Num):
    """What FACT can take apart: a whole number of up to ten figures."""
    q = x.ratio
    if q is None or q.denominator != 1 or not 0 < q < 10 ** 10:
        raise CalcError()
    return q.numerator
