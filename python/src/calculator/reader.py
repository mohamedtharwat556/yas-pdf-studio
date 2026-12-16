"""Reads a typed row the way the calculator does, and turns it into something that can be worked out again and again."""
from __future__ import annotations

import random
import time
from dataclasses import dataclass
from fractions import Fraction

from calculator import numbers as n
from calculator.grids import Mat, Vct, det, dot, echelon, turned
from calculator.line import Box
from calculator.numbers import CalcError, Cx, Num, ONE, TWO, ZERO
from calculator.slopes import integral, slope
from calculator.tables import CONSTANTS, CONVERSIONS

LETTERS = ("A", "B", "C", "D", "E", "F", "M", "X", "Y")
MATRICES, VECTORS = ("MatA", "MatB", "MatC", "MatAns"), ("VctA", "VctB", "VctC", "VctAns")
RELATIONS = ("=", "≠", ">", "<", "≥", "≤")
DIGITS = "0123456789"
HUNDRED = Num.of(100)


@dataclass
class Statement:
    """One of the sums between the colons."""
    row: list
    work: object = None  # of the memory: gives the answer
    left: object = None  # of an equation, whose right side is then `work`
    relations: tuple = ()  # in VERIF: what stands between the sides
    sides: tuple = ()
    wanted: str = ""  # the letter after the comma, for SOLVE
    form: str = ""  # ▸r∠θ or ▸a+bi at the end


def letters(row):
    """The variables in it, in the order they come."""
    out = []
    for item in row:
        for letter in [x for s in item.slots for x in letters(s)] if isinstance(item, Box) else [item] if item in LETTERS else []:
            if letter not in out:
                out.append(letter)
    return out


def holds(row, *wanted):
    return any(any(holds(s, *wanted) for s in i.slots) or i.kind in wanted if isinstance(i, Box) else i in wanted for i in row)


# ---- what the functions do ------------------------------------------------------------------------------


def _angled(of):
    return lambda m, x: of(real(x), m.unit)


def _simple(of):
    return lambda m, *x: of(*map(real, x))


def real(x):
    if not isinstance(x, Num):
        raise CalcError()
    return x


def _absolute(m, x):
    if isinstance(x, Num):
        return -x if x.value < 0 else x
    return x.size()


def _pol(m, x, y):
    x, y = real(x), real(y)
    return _pair(m, "r=", n.root(x * x + y * y), "θ=", n.direction(x, y, m.unit))


def _rec(m, r, angle):
    r, angle = real(r), real(angle)
    if r.value < 0:
        raise CalcError()
    return _pair(m, "X=", r * n.cos(angle, m.unit), "Y=", r * n.sin(angle, m.unit))


def _pair(m, one, first, two, second):
    m.letters["X"], m.letters["Y"] = first, second
    out = Num(first.terms, first.value)
    out.pair = (one, first, two, second)
    return out


def _any_whole(m, low, high):
    low, high = real(low).whole("Argument ERROR"), real(high).whole("Argument ERROR")
    if low >= high:
        raise CalcError("Argument ERROR")
    return Num.of(random.randint(low, high))


def _hyperbolic(name, within=None):
    import math
    return _simple(n.plain(getattr(math, name), within))


# name: (fewest, most, what it does)
FUNCTIONS = {
    "(": (1, 1, lambda m, x: x),
    "sin(": (1, 1, _angled(n.sin)), "cos(": (1, 1, _angled(n.cos)), "tan(": (1, 1, _angled(n.tan)),
    "asin(": (1, 1, _angled(n.asin)), "acos(": (1, 1, _angled(n.acos)), "atan(": (1, 1, _angled(n.atan)),
    "sinh(": (1, 1, _hyperbolic("sinh")), "cosh(": (1, 1, _hyperbolic("cosh")), "tanh(": (1, 1, _hyperbolic("tanh")),
    "asinh(": (1, 1, _hyperbolic("asinh")), "acosh(": (1, 1, _hyperbolic("acosh", lambda x: x >= 1)),
    "atanh(": (1, 1, _hyperbolic("atanh", lambda x: abs(x) < 1)),
    "log(": (1, 2, lambda m, a, b=None: n.log(real(a)) if b is None else n.log(real(b), real(a))),
    "ln(": (1, 1, _simple(n.ln)),
    "√(": (1, 1, lambda m, x: _root(m, x)), "³√(": (1, 1, _simple(lambda x: n.power(x, Num.of(Fraction(1, 3))))),
    "10^(": (1, 1, _simple(lambda x: n.power(Num.of(10), x))), "e^(": (1, 1, _simple(lambda x: n.exp(x.value))),
    "Abs(": (1, 1, _absolute), "Pol(": (2, 2, _pol), "Rec(": (2, 2, _rec),
    "Int(": (1, 1, _simple(n.towards_zero)), "Intg(": (1, 1, _simple(n.floor)),
    "GCD(": (2, 2, _simple(n.divisor)), "LCM(": (2, 2, _simple(n.multiple)),
    "Rnd(": (1, 1, lambda m, x: m.setup.round(real(x))), "RanInt#(": (2, 2, _any_whole),
    "arg(": (1, 1, lambda m, x: Cx.lift(x).angle(m.unit)),
    "Conjg(": (1, 1, lambda m, x: Cx(x.re, -x.im) if isinstance(x, Cx) else x),
    "det(": (1, 1, lambda m, x: det(x)), "Trn(": (1, 1, lambda m, x: turned(x)),
    "Ref(": (1, 1, lambda m, x: echelon(x)), "Rref(": (1, 1, lambda m, x: echelon(x, reduced=True)),
    "Pn(": (1, 1, lambda m, x: m.data.below(real(x))), "Qn(": (1, 1, lambda m, x: m.data.between(real(x))),
    "Rn(": (1, 1, lambda m, x: m.data.above(real(x))),
}


def _root(m, x):
    x = real(x)
    if x.value < 0 and m.mode == "CMPLX":
        return Cx(ZERO, n.root(-x))
    return n.root(x)


def _added(m, term, start, end, product=False):
    """Σ and Π: the term with X at every whole number from the one to the other."""
    start, end = real(start(m)).whole("Argument ERROR"), real(end(m)).whole("Argument ERROR")
    if start > end or abs(start) >= 10 ** 10 or abs(end) >= 10 ** 10:
        raise CalcError("Argument ERROR")
    out, kept = ONE if product else ZERO, m.letters["X"]
    try:
        for i in range(start, end + 1):
            m.tick()
            m.letters["X"] = Num.of(i)
            out = out * term(m) if product else out + term(m)
    finally:
        m.letters["X"] = kept
    return out


def _floats(m, of):
    """The typed function as one of plain numbers."""
    def at(x):
        m.tick()
        m.letters["X"] = Num.near(x)
        return real(of(m)).value
    return at


def _with_x(m, work):
    kept = m.letters["X"]
    try:
        return work()
    finally:
        m.letters["X"] = kept


def _integral(m, of, start, end, slack=None):
    start, end = real(start(m)).value, real(end(m)).value
    return _with_x(m, lambda: n.tidy(integral(_floats(m, of), start, end)))


def _slope(m, of, at, slack=None):
    at = real(at(m)).value
    return _with_x(m, lambda: n.tidy(slope(_floats(m, of), at), 1e-9, 100))


# These are given what is typed in them as it stands, to work it out as often as they need.
WHOLE = {"∫(": (3, 4, _integral), "d/dx(": (2, 3, _slope), "Σ(": (3, 3, _added),
         "Π(": (3, 3, lambda m, *a: _added(m, *a, product=True))}
BOXES = {  # what each box comes to, from what is worked out of its places
    "root": FUNCTIONS["√("][2], "cbrt": FUNCTIONS["³√("][2], "tenpow": FUNCTIONS["10^("][2], "epow": FUNCTIONS["e^("][2],
    "abs": _absolute, "logb": lambda m, base, x: n.log(real(x), real(base)),
    "nroot": lambda m, index, x: n.surd(real(index), real(x)),
    "frac": lambda m, a, b: _fraction(a / b),
    "mixed": lambda m, w, a, b: _fraction(_mixed(w, a, b)),
}


def _mixed(w, a, b):
    part = real(a) / real(b)
    return real(w) - part if w.value < 0 else w + part


def _fraction(x):
    return x.dressed("frac" if x.look != "dec" else "dec") if isinstance(x, Num) else x


def _factorial(m, x):
    return n.factorial(real(x))


def _in_unit(unit):
    return lambda m, x: real(x) * (n.TURN[m.unit] / n.TURN[unit])


AFTER = {  # what is written after the number
    "²": lambda m, x: n.power(x, TWO), "³": lambda m, x: n.power(x, Num.of(3)), "⁻¹": lambda m, x: n.inverse(x), "!": _factorial,
    "%": lambda m, x: x / HUNDRED, "°": _in_unit("deg"), "ʳ": _in_unit("rad"), "ᵍ": _in_unit("gra"),
    "▸t": lambda m, x: m.data.normal(real(x)),
    "x̂": lambda m, y: m.data.x_for(real(y)), "x̂₁": lambda m, y: m.data.x_for(real(y), 0), "x̂₂": lambda m, y: m.data.x_for(real(y), 1),
    "ŷ": lambda m, x: m.data.y_for(real(x)),
}
VALUES = {  # what stands for a number of its own
    "Ans": lambda m: m.ans, "PreAns": lambda m: m.before, "π": lambda m: n.PI_NUM, "e": lambda m: n.E_NUM, "i": lambda m: Cx(ZERO, ONE),
    "Ran#": lambda m: Num.of(Fraction(random.randrange(1000), 1000)),
    **{x: (lambda m, x=x: m.letters[x]) for x in LETTERS},
    **{x: (lambda m, x=x: m.grid(x)) for x in (*MATRICES, *VECTORS)},
}


class Reader:
    """One method for each strength of sign, weakest first. Each gives a function of the memory."""

    def __init__(self, row, mode="COMP"):
        self.row, self.mode, self.at = row, mode, 0

    # ---- the whole row -----------------------------------------------------------------------------------

    def read(self):
        """The sums in the row."""
        out, start = [], 0
        while True:
            one = Statement([])
            if self.mode == "VERIF":
                self._verified(one)
            else:
                one.work = self._sum()
                if self._take("="):
                    one.left, one.work = one.work, self._sum()
                if self._next == "," and self._peek(1) in LETTERS:
                    self.at += 2
                    one.wanted = self.row[self.at - 1]
            if form := self._take("▸r∠θ", "▸a+bi"):
                one.form = form
            one.row = self.row[start:self.at]
            out.append(one)
            if self.at == len(self.row):
                return out
            if not self._take(":"):
                self._fail()
            start = self.at

    def _verified(self, one):
        sides, signs = [self._sum()], []
        while sign := self._take(*RELATIONS):
            signs.append(sign)
            sides.append(self._sum())
        kinds = set(signs) - {"="}
        if kinds - {">", "≥"} and kinds - {"<", "≤"} and kinds != {"≠"}:
            self._fail()
        one.sides, one.relations = tuple(sides), tuple(signs)

    def single(self):
        """A value typed on its own, as into a cell."""
        work = self._sum()
        if self.at < len(self.row):
            self._fail()
        return work

    # ---- going along it ----------------------------------------------------------------------------------

    def _peek(self, by):
        return self.row[self.at + by] if self.at + by < len(self.row) else None

    @property
    def _next(self):
        return self._peek(0)

    def _take(self, *wanted):
        if self._next is not None and not isinstance(self._next, Box) and self._next in wanted:
            self.at += 1
            return self.row[self.at - 1]
        return ""

    def _fail(self):
        raise CalcError("Syntax ERROR", (self.row, self.at))

    def _guarded(self, work):
        """An error in it is shown where the sign stands."""
        place = self.row, self.at

        def run(m):
            try:
                return work(m)
            except CalcError as error:
                error.at = error.at or place
                raise
            except (TypeError, AttributeError):  # a matrix or a complex number where it has no meaning
                raise CalcError("Math ERROR", place) from None
        return run

    def _slot(self, row):
        """What is inside a box."""
        inner = Reader(row, self.mode)
        return inner.single()

    # ---- signs between numbers ---------------------------------------------------------------------------

    def _chain(self, lower, signs):
        value = lower()
        while sign := self._take(*signs):
            def joined(m, a=value, b=lower(), of=signs[sign]):
                return of(a(m), b(m))
            value = self._guarded(joined)
        return value

    def _sum(self):
        return self._chain(self._product, {"+": lambda a, b: a + b, "−": lambda a, b: a - b})

    def _product(self):
        return self._chain(self._dot, {"×": lambda a, b: a * b, "÷": lambda a, b: a / b, "÷R": lambda a, b: n.remainder(real(a), real(b))})

    def _dot(self):
        return self._chain(self._choice, {"•": dot})

    def _choice(self):
        value = self._beside()
        while sign := self._take("nPr", "nCr", "∠"):
            def joined(m, a=value, b=self._beside(), sign=sign):
                if sign == "∠":
                    return Cx.polar(real(a(m)), real(b(m)), m.unit)
                return n.chosen(real(a(m)), real(b(m)), sign == "nPr")
            value = self._guarded(joined)
        return value

    def _beside(self):
        """2π, 3(4), 2sin(30): a × that is left out binds more tightly than one that is not."""
        value = self._converted()
        while self._starts(self._next):
            value = self._guarded(lambda m, a=value, b=self._converted(): a(m) * b(m))
        return value

    @staticmethod
    def _starts(item):
        if isinstance(item, Box):
            return item.kind != "pow"
        return item is not None and (item in VALUES or item in FUNCTIONS or item in WHOLE or item in DIGITS or item == "."
                                     or item.startswith(("const:", "st:")))

    def _converted(self):
        value = self._signed()
        while isinstance(self._next, str) and (self._next.startswith("conv:") or self._next in ("x̂", "x̂₁", "x̂₂", "ŷ")):
            name = self.row[self.at]
            self.at += 1
            of = AFTER[name] if name in AFTER else lambda m, x, turn=CONVERSIONS[int(name[5:])][1]: turn(real(x))
            value = self._guarded(lambda m, a=value, of=of: of(m, a(m)))
        return value

    def _signed(self):
        if self._take("neg", "−"):
            value = self._signed()
            return self._guarded(lambda m: -value(m))
        if self._take("+"):
            return self._signed()
        return self._fractions()

    def _fractions(self):
        """1⌟2 and 1⌟2⌟3, on the one-line display."""
        parts = [self._raised()]
        while len(parts) < 3 and self._take("⌟"):
            parts.append(self._raised())
        if len(parts) == 1:
            return parts[0]
        return self._guarded(lambda m: BOXES["frac" if len(parts) == 2 else "mixed"](m, *(p(m) for p in parts)))

    def _raised(self):
        value = self._one()
        while True:
            item = self._next
            if isinstance(item, Box) and item.kind == "pow":
                self.at += 1
                value = self._guarded(lambda m, a=value, up=self._slot(item.slots[0]): n.power(a(m), up(m)))
            elif name := self._take("^(", "ˣ√("):
                inside = self._arguments(1, 1)[0]
                value = self._guarded(lambda m, a=value, b=inside, name=name: n.power(a(m), b(m)) if name == "^(" else
                                      n.surd(real(a(m)), real(b(m))))
            elif isinstance(item, str) and item in AFTER and item not in ("x̂", "x̂₁", "x̂₂", "ŷ"):
                self.at += 1
                value = self._guarded(lambda m, a=value, of=AFTER[item]: of(m, a(m)))
            else:
                return value

    # ---- numbers and functions ---------------------------------------------------------------------------

    def _one(self):
        item = self._next
        if item is None:
            self._fail()
        if isinstance(item, Box):
            return self._box(item)
        if item in DIGITS or item in (".", "×10"):
            return self._number()
        self.at += 1
        if item in VALUES:
            if item == "i" and self.mode != "CMPLX":
                self.at -= 1
                self._fail()
            return self._guarded(VALUES[item]) if item in (*MATRICES, *VECTORS) else VALUES[item]
        if item.startswith("const:"):
            value = CONSTANTS[int(item[6:])][1]
            return lambda m: value
        if item.startswith("st:"):
            return self._guarded(lambda m: m.data.figure(item[3:]))
        if item in FUNCTIONS:
            least, most, of = FUNCTIONS[item]
            inside = self._arguments(least, most)
            return self._guarded(lambda m: of(m, *(a(m) for a in inside)))
        if item in WHOLE:
            least, most, of = WHOLE[item]
            inside = self._arguments(least, most)
            return self._guarded(lambda m: of(m, *inside))
        self.at -= 1
        self._fail()

    def _arguments(self, least, most):
        """What is between the brackets. The last bracket of a sum may be left out."""
        inside = [self._sum()]
        while len(inside) < most and self._take(","):
            inside.append(self._sum())
        if len(inside) < least or self._next is not None and not self._take(")"):
            self._fail()
        return inside

    def _box(self, box):
        if box.kind == "pow":
            self._fail()
        if box.kind == "recur":
            return self._number()
        self.at += 1
        places = [self._slot(s) for s in box.slots]
        if box.kind in ("int", "diff", "sum", "prod"):
            of = {"int": _integral, "diff": _slope, "sum": _added, "prod": WHOLE["Π("][2]}[box.kind]
            return self._guarded(lambda m: of(m, *places))
        return self._guarded(lambda m: BOXES[box.kind](m, *(p(m) for p in places)))

    def _digits(self):
        start = self.at
        while isinstance(self._next, str) and (self._next in DIGITS or self._next == "."):
            self.at += 1
        text = "".join(self.row[start:self.at])
        if text.count(".") > 1 or text == ".":
            self._fail()
        return text

    def _number(self):
        text = self._digits()
        value, look = Fraction(text or 1), "dec" if "." in text else ""
        if isinstance(self._next, Box) and self._next.kind == "recur":
            over = "".join(map(str, self._next.slots[0]))
            if "." not in text or not over.isdecimal():
                self._fail()
            self.at += 1
            first = len(text.partition(".")[2])
            value, look = value + Fraction(int(over), (10 ** len(over) - 1) * 10 ** first), ""
        if self._take("×10"):
            sign = -1 if self._take("neg", "−") else 1
            up = self._digits()
            if not up.isdecimal() or len(up) > 2:
                self._fail()
            value, look = value * Fraction(10) ** (sign * int(up)), "dec"
        if self._take("dms"):
            return self._sexagesimal(value)
        number = self._guarded(lambda m: Num.of(value, look))
        try:
            number = Num.of(value, look)
        except CalcError as error:
            error.at = self.row, self.at
            raise
        return lambda m: number

    def _sexagesimal(self, degrees):
        """2°20°30°: degrees, minutes and seconds, each with the sign after it."""
        for part in (60, 3600):
            if not (isinstance(self._next, str) and self._next in DIGITS):
                break
            at = self.at
            text = self._digits()
            if not self._take("dms"):
                self.at = at
                break
            degrees += Fraction(text) / part
        number = Num.of(degrees, "dms")
        return lambda m: number


# ---- whole numbers to the base of 2, 8, 10 and 16 ---------------------------------------------------------

BASES = {"Dec": (10, 32), "Hex": (16, 32), "Bin": (2, 16), "Oct": (8, 32)}
MARKS = {"d:": "Dec", "h:": "Hex", "b:": "Bin", "o:": "Oct"}
HEX = {"xA": 10, "xB": 11, "xC": 12, "xD": 13, "xE": 14, "xF": 15, **{d: int(d) for d in DIGITS}}


class BaseReader(Reader):
    """The same for BASE-N, where everything is a whole number of 32 bits, or of 16 when it is written in twos."""

    def __init__(self, row, base):
        super().__init__(row, "BASE-N")
        self.base = base

    def read(self):
        work = self._either()
        if self.at < len(self.row):
            self._fail()
        return [Statement(self.row, work)]

    def kept(self, value):
        return within(value, self.base)

    def _chain(self, lower, signs):
        value = lower()
        while sign := self._take(*signs):
            def joined(m, a=value, b=lower(), of=signs[sign]):
                return self.kept(of(a(m), b(m)))
            value = self._guarded(joined)
        return value

    def _either(self):
        return self._chain(self._both, {"or": int.__or__, "xor": int.__xor__, "xnor": lambda a, b: ~(a ^ b)})

    def _both(self):
        return self._chain(self._total, {"and": int.__and__})

    def _total(self):
        return self._chain(self._times, {"+": int.__add__, "−": int.__sub__})

    def _times(self):
        return self._chain(self._minus, {"×": int.__mul__, "÷": divided})

    def _minus(self):
        if self._take("neg", "−"):
            value = self._minus()
            return self._guarded(lambda m: self.kept(-value(m)))
        return self._part()

    def _part(self):
        if name := self._take("(", "Not(", "Neg("):
            value = self._either()
            if self._next is not None and not self._take(")"):
                self._fail()
            return self._guarded(lambda m: self.kept(~value(m) if name == "Not(" else -value(m) if name == "Neg(" else value(m)))
        if name := self._take("Ans", *LETTERS):
            return self._guarded(lambda m: self.kept(real(m.ans if name == "Ans" else m.letters[name]).whole()))
        mark = self._take(*MARKS)
        base, bits = BASES[MARKS[mark] if mark else self.base]
        value, start = 0, self.at
        while isinstance(self._next, str) and self._next in HEX:
            if HEX[self._next] >= base:
                self._fail()
            value = value * base + HEX[self._next]
            self.at += 1
        if self.at == start or value >= 2 ** bits:
            self._fail()
        if base != 10 and value >= 2 ** (bits - 1):
            value -= 2 ** bits
        return self._guarded(lambda m: self.kept(value))


def divided(a, b):
    """What is after the point is cut off."""
    if not b:
        raise CalcError()
    return abs(a) // abs(b) * (1 if (a < 0) == (b < 0) else -1)


def within(value, base):
    most = 2 ** (BASES[base][1] - 1)
    if not -most <= value < most:
        raise CalcError()
    return value


def in_base(value, base):
    """As it is shown, with all its places but in tens."""
    number, bits = BASES[base]
    within(value, base)
    if base == "Dec":
        return str(value)
    return {"Hex": f"{value % 2 ** bits:08X}", "Bin": f"{value % 2 ** bits:016b}", "Oct": f"{value % 2 ** bits:011o}"}[base]


class Clock:
    """Stops a sum that would keep the class waiting."""

    def __init__(self, seconds=6.0):
        self.seconds, self.end = seconds, 0

    def start(self):
        self.end = time.monotonic() + self.seconds

    def stop(self):
        self.end = 0

    def tick(self):
        if time.monotonic() > self.end:
            raise CalcError("Time Out")
