"""Statistics: what is worked out of a list, the curve that fits it best, and the well-known distributions."""
from __future__ import annotations

import math
from fractions import Fraction
from statistics import NormalDist

from calculator.numbers import CalcError, Num

KINDS = ("1-VAR", "A+BX", "_+CX", "ln X", "e^X", "A•B^X", "A•X^B", "1/X")
NORMAL = NormalDist()


def _exact(x: Num):
    return x.ratio if x.ratio is not None else Fraction(x.value)


def _ln(x):
    if x <= 0:
        raise CalcError()
    return Fraction(math.log(x))


def _under(x):
    if not x:
        raise CalcError()
    return 1 / x


def _same(x):
    return x


# What is done to X and to Y so that the curve becomes a line.
BENT = {"A+BX": (_same, _same), "ln X": (_ln, _same), "e^X": (_same, _ln), "A•B^X": (_same, _ln), "A•X^B": (_ln, _ln), "1/X": (_under, _same)}


class Data:
    """The list that was typed in. Every line of it is [x, y, how many times]."""

    def __init__(self, kind="1-VAR"):
        self.kind, self.lines = kind, []

    @property
    def paired(self):
        return self.kind != "1-VAR"

    def _points(self):
        out = [(_exact(x), _exact(y), _exact(f)) for x, y, f in self.lines]
        if any(f < 0 for *_, f in out) or not sum(f for *_, f in out):
            raise CalcError()
        return out

    def _sum(self, of):
        return sum((of(x, y) * f for x, y, f in self._points()), Fraction(0))

    def figure(self, name) -> Num:
        """Any of the figures on the menus."""
        if name in "ABCr":
            return self._fit(name)
        n = self._sum(lambda x, y: 1)
        sums = {"Σx²": lambda x, y: x * x, "Σx": lambda x, y: x, "Σy²": lambda x, y: y * y, "Σy": lambda x, y: y, "Σxy": lambda x, y: x * y,
                "Σx³": lambda x, y: x ** 3, "Σx²y": lambda x, y: x * x * y, "Σx⁴": lambda x, y: x ** 4, "n": lambda x, y: 1}
        if name in sums:
            return Num.of(self._sum(sums[name]))
        of = (lambda x, y: y) if name in ("ȳ", "σy", "sy", "minY", "maxY") else (lambda x, y: x)
        if name in ("x̄", "ȳ"):
            return Num.of(self._sum(of) / n)
        if name in ("σx", "σy", "sx", "sy"):
            mean = self._sum(of) / n
            spread, count = self._sum(lambda x, y: (of(x, y) - mean) ** 2), n if name[0] == "σ" else n - 1
            if count <= 0:
                raise CalcError()
            return Num.near(math.sqrt(spread / count))
        every = sorted(of(x, y) for x, y, f in self._points() if f)
        if name[:3] in ("min", "max"):
            return Num.of(every[0 if name[:3] == "min" else -1])
        if any(f.denominator != 1 for *_, f in self._points()):
            raise CalcError()
        every = sorted(v for x, y, f in self._points() for v in [of(x, y)] * int(f))
        half = len(every) // 2
        part = {"med": every, "Q1": every[:half] or every, "Q3": every[-half:] if half else every}[name]
        middle = len(part) // 2
        return Num.of(part[middle] if len(part) % 2 else (part[middle - 1] + part[middle]) / 2)

    # ---- the curve ---------------------------------------------------------------------------------------

    def _line(self):
        """Of the points as they are after bending: where the line starts, how it rises, and how well it fits."""
        bend_x, bend_y = BENT[self.kind]
        points = [(bend_x(x), bend_y(y), f) for x, y, f in self._points() if f]
        n = sum(f for *_, f in points)
        sx, sy = sum(x * f for x, _, f in points), sum(y * f for _, y, f in points)
        sxx, syy = n * sum(x * x * f for x, _, f in points) - sx * sx, n * sum(y * y * f for _, y, f in points) - sy * sy
        sxy = n * sum(x * y * f for x, y, f in points) - sx * sy
        if not sxx:
            raise CalcError()
        rise = sxy / sxx
        return (sy - rise * sx) / n, rise, (lambda: float(sxy) / math.sqrt(sxx * syy) if syy else 0.0)

    def _parabola(self):
        s = [self._sum(lambda x, y, k=k: x ** k) for k in range(5)]
        t = [self._sum(lambda x, y, k=k: x ** k * y) for k in range(3)]
        rows = [[s[i + j] for j in range(3)] + [t[i]] for i in range(3)]
        for i in range(3):
            best = next((r for r in range(i, 3) if rows[r][i]), None)
            if best is None:
                raise CalcError()
            rows[i], rows[best] = rows[best], rows[i]
            rows[i] = [v / rows[i][i] for v in rows[i]]
            for r in range(3):
                if r != i:
                    rows[r] = [v - rows[r][i] * w for v, w in zip(rows[r], rows[i])]
        return [r[3] for r in rows]

    def _fit(self, name):
        if self.kind == "1-VAR" or name == "C" and self.kind != "_+CX":
            raise CalcError()
        if self.kind == "_+CX":
            if name == "r":
                raise CalcError()
            return Num.of(self._parabola()["ABC".index(name)])
        a, b, fit = self._line()
        if name == "r":
            return Num.near(fit())
        if name == "A":
            return Num.near(math.exp(a)) if self.kind in ("e^X", "A•B^X", "A•X^B") else self._given(a)
        return Num.near(math.exp(b)) if self.kind == "A•B^X" else self._given(b)

    def _given(self, value):
        """Exact for as long as nothing was bent on the way."""
        return Num.of(value) if self.kind in ("A+BX", "1/X") else Num.near(float(value))

    def y_for(self, x):
        if self.kind == "_+CX":
            a, b, c = self._parabola()
            x = _exact(x)
            return Num.of(a + b * x + c * x * x)
        if self.kind == "1-VAR":
            raise CalcError()
        a, b, _ = self._line()
        bend_x, bend_y = BENT[self.kind]
        y = a + b * bend_x(_exact(x))
        return Num.near(math.exp(y)) if bend_y is _ln else self._given(y)

    def x_for(self, y, which=None):
        if self.kind == "1-VAR" or (which is None) != (self.kind != "_+CX"):
            raise CalcError()
        y = _exact(y)
        if self.kind == "_+CX":
            a, b, c = self._parabola()
            under = b * b - 4 * c * (a - y)
            if not c or under < 0:
                raise CalcError()
            return Num.near(float(-b + (-1 if which else 1) * Fraction(math.sqrt(under))) / float(2 * c))
        a, b, _ = self._line()
        if not b:
            raise CalcError()
        bend_x, bend_y = BENT[self.kind]
        x = (bend_y(y) - a) / b
        return Num.near(math.exp(x)) if bend_x is _ln else self._given(_under(x)) if bend_x is _under else self._given(x)

    # ---- the bell curve ----------------------------------------------------------------------------------

    def normal(self, x):
        spread = self.figure("σx").value
        if not spread:
            raise CalcError()
        return Num.near((x.value - self.figure("x̄").value) / spread)

    @staticmethod
    def below(t):
        return Num.near(NORMAL.cdf(t.value))

    @staticmethod
    def between(t):
        return Num.near(abs(NORMAL.cdf(t.value) - 0.5))

    @staticmethod
    def above(t):
        return Num.near(NORMAL.cdf(-t.value))


# ---- DIST -------------------------------------------------------------------------------------------------


def _spread(s):
    if s <= 0:
        raise CalcError()
    return s


def normal_density(x, spread, mean):
    return NormalDist(mean, _spread(spread)).pdf(x)


def normal_between(low, high, spread, mean):
    z = [(v - mean) / _spread(spread) for v in (low, high)]
    # Taken from the thin side, where little is lost.
    return NORMAL.cdf(-z[0]) - NORMAL.cdf(-z[1]) if min(z) > 0 else NORMAL.cdf(z[1]) - NORMAL.cdf(z[0])


def normal_inverse(area, spread, mean):
    if not 0 < area < 1:
        raise CalcError()
    return NormalDist(mean, _spread(spread)).inv_cdf(area)


def _count(x):
    if x < 0 or x != int(x):
        raise CalcError()
    return int(x)


def binomial(x, tries, chance):
    x, tries = _count(x), _count(tries)
    if not 0 <= chance <= 1 or x > tries or tries > 100000:
        raise CalcError()
    if chance in (0, 1):
        return float(x == tries * chance)
    return math.exp(math.lgamma(tries + 1) - math.lgamma(x + 1) - math.lgamma(tries - x + 1)
                    + x * math.log(chance) + (tries - x) * math.log1p(-chance))


def binomial_up_to(x, tries, chance):
    return min(1.0, math.fsum(binomial(i, tries, chance) for i in range(_count(x) + 1)))


def poisson(x, mean):
    x = _count(x)
    if mean < 0 or x > 100000:
        raise CalcError()
    return math.exp(x * math.log(mean) - mean - math.lgamma(x + 1)) if mean else float(not x)


def poisson_up_to(x, mean):
    return min(1.0, math.fsum(poisson(i, mean) for i in range(_count(x) + 1)))


# name: (what it asks for, whether a list of x can be given instead, how it is worked out, the letters over the list)
DISTRIBUTIONS = {
    "Normal PD": (("x", "σ", "μ"), False, normal_density, ""),
    "Normal CD": (("Lower", "Upper", "σ", "μ"), False, normal_between, ""),
    "Inverse Normal": (("Area", "σ", "μ"), False, normal_inverse, ""),
    "Binomial PD": (("x", "N", "p"), True, binomial, "Bpd"),
    "Binomial CD": (("x", "N", "p"), True, binomial_up_to, "Bcd"),
    "Poisson PD": (("x", "μ"), True, poisson, "Ppd"),
    "Poisson CD": (("x", "μ"), True, poisson_up_to, "Pcd"),
}
