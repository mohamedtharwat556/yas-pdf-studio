"""The numbers of the calculator: kept exact as fractions, roots and π for as long as they can be, and as fifteen figures after that."""
from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Context, Decimal, localcontext
from fractions import Fraction

PLACES = Context(prec=40)
PI = Decimal("3.14159265358979323846264338327950288419716939937510")
MOST, LEAST = 1e100, 1e-99
KEPT_BITS, KEPT_TERMS = 420, 6  # an exact number that grows longer than this goes on as fifteen figures


class CalcError(Exception):
    """What the screen says in place of an answer. `at` is where in the sum it went wrong."""

    def __init__(self, kind="Math ERROR", at=None):
        super().__init__(kind)
        self.kind, self.at = kind, at


def fix(x: float) -> float:
    """Fifteen figures, which is all that the calculator works with: it is what makes ln(e³) come out as 3."""
    return float(f"{x:.14e}")


def squares(n: int):
    """n as the square of a whole number times what is left: 12 is 2² × 3."""
    out, d = 1, 2
    while d * d * d <= n:
        while n % (d * d) == 0:
            n //= d * d
            out *= d
        d += 1 if d == 2 else 2
    # Nothing that is left has three factors, so it holds a square only if it is one, or one times a small prime.
    root = math.isqrt(n)
    if root * root == n:
        return out * root, 1
    return out, n


class Num:
    """A real number. `terms` says what it is exactly: {(3, 0): 1/2} is ½√3 and {(1, 1): 2} is 2π. None means it is not known.

    `look` is how it was written, for the one-line display: "frac", "dec", or "dms" for degrees, minutes and seconds.
    `pair` goes with the answer of Pol, Rec and ÷R, which is two numbers."""
    __slots__ = ("terms", "value", "look", "pair")

    def __init__(self, terms, value, look="", pair=None):
        self.terms, self.value, self.look, self.pair = terms, value, look, pair

    # ---- made from --------------------------------------------------------------------------------------

    @classmethod
    def of(cls, number, look=""):
        """From a whole number, a fraction, or anything else as a float."""
        if isinstance(number, (int, Fraction)):
            return cls.exact({(1, 0): Fraction(number)} if number else {}, look)
        return cls.near(number, look)

    @classmethod
    def near(cls, x, look=""):
        if not math.isfinite(x) or abs(x) >= MOST:
            raise CalcError()
        return cls(None, fix(x) if abs(x) >= LEAST else 0.0, look)

    @classmethod
    def exact(cls, terms, look=""):
        terms = {k: q for k, q in terms.items() if q}
        try:
            if not terms:
                value = 0.0
            elif len(terms) == 1:
                ((n, p), q), = terms.items()
                value = float(q) * (math.sqrt(n) if n > 1 else 1) * (math.pi ** p if p else 1)
            else:
                value = float(_sum(terms))
        except OverflowError:
            raise CalcError() from None
        if not math.isfinite(value) or abs(value) >= MOST:
            raise CalcError()
        if len(terms) > KEPT_TERMS or any(q.numerator.bit_length() > KEPT_BITS or q.denominator.bit_length() > KEPT_BITS
                                          for q in terms.values()):
            return cls.near(value, look)
        return cls(terms, value, look)

    # ---- looked at --------------------------------------------------------------------------------------

    @property
    def ratio(self):
        """The fraction it is, or None."""
        if self.terms is None or any(k != (1, 0) for k in self.terms):
            return None
        return self.terms.get((1, 0), Fraction(0))

    @property
    def is_zero(self):
        return not self.terms if self.terms is not None else self.value == 0

    def whole(self, kind="Math ERROR"):
        """As a whole number, or it is an error."""
        q = self.ratio
        if q is not None and q.denominator == 1:
            return q.numerator
        near = round(self.value)
        if q is not None or abs(self.value) > 1e15 or abs(self.value - near) > 1e-11 * max(1, abs(near)):
            raise CalcError(kind)
        return near

    def decimal(self) -> Decimal:
        """With more figures than are ever shown."""
        if self.terms is None:
            return Decimal(repr(self.value))
        return _sum(self.terms)

    def __float__(self):
        return self.value

    def __repr__(self):
        return f"Num({self.terms or self.value!r})"

    def dressed(self, look):
        return Num(self.terms, self.value, look)

    # ---- arithmetic -------------------------------------------------------------------------------------

    def __neg__(self):
        return Num(None if self.terms is None else {k: -q for k, q in self.terms.items()}, -self.value, self.look)

    def __add__(self, other):
        if not isinstance(other, Num):
            return NotImplemented
        look = _joined(self, other, sums=True)
        if self.terms is not None and other.terms is not None:
            terms = dict(self.terms)
            for k, q in other.terms.items():
                terms[k] = terms.get(k, 0) + q
            return Num.exact(terms, look)
        out = self.value + other.value
        # What fifteen figures cannot tell apart takes itself away to nothing.
        return Num.near(0.0 if abs(out) < 6e-15 * max(abs(self.value), abs(other.value)) else out, look)

    def __sub__(self, other):
        return self + -other if isinstance(other, Num) else NotImplemented

    def __mul__(self, other):
        if not isinstance(other, Num):
            return NotImplemented
        look = _joined(self, other)
        if self.terms is not None and other.terms is not None:
            terms = {}
            for (a, p), q in self.terms.items():
                for (b, r), s in other.terms.items():
                    g = math.gcd(a, b)
                    k = (a // g) * (b // g), p + r
                    terms[k] = terms.get(k, 0) + q * s * g
            return Num.exact(terms, look)
        return Num.near(self.value * other.value, look)

    def __truediv__(self, other):
        if not isinstance(other, Num):
            return NotImplemented
        if other.is_zero:
            raise CalcError()
        look = _joined(self, other)
        under = other.inverted()
        if self.terms is not None and under is not None:
            return (self * under).dressed(look)
        return Num.near(self.value / other.value, look)

    def inverted(self):
        """One over it, if that can be written exactly."""
        if self.terms is None or not self.terms:
            return None
        if len(self.terms) == 1:
            ((n, p), q), = self.terms.items()
            return Num.exact({(n, -p): 1 / (q * n)}, self.look)
        if len(self.terms) == 2 and all(p == 0 for _, p in self.terms):
            # 1/(a+√b) is (a-√b)/(a²-b).
            (first, a), (second, b) = self.terms.items()
            other = Num.exact({first: a, second: -b})
            below = (Num(self.terms, self.value) * other).ratio
            if below:
                return other * Num.of(1 / below)
        return None


def _sum(terms) -> Decimal:
    with localcontext(PLACES):
        out = Decimal(0)
        for (n, p), q in terms.items():
            out += Decimal(q.numerator) / Decimal(q.denominator) * (Decimal(n).sqrt() if n > 1 else 1) * (PI ** p if p else 1)
        return out


def _joined(a, b, sums=False):
    if "dms" in (a.look, b.look):
        return "dms" if sums or a.look != b.look else ""
    return "dec" if "dec" in (a.look, b.look) else "frac" if "frac" in (a.look, b.look) else ""


ZERO, ONE, TWO = Num.of(0), Num.of(1), Num.of(2)
PI_NUM = Num.exact({(1, 1): Fraction(1)})
E_NUM = Num(None, math.e)


def tidy(x: float, slack=1e-11, most=1000) -> Num:
    """What an integral or a slope came to, as the simple fraction or the part of π that it plainly is."""
    for unit, terms in ((1, (1, 0)), (math.pi, (1, 1))):
        near = Fraction(x / unit).limit_denominator(most if unit == 1 else 60)
        if near and abs(float(near) * unit - x) <= slack * abs(x):
            return Num.exact({terms: near})
    return Num.near(0.0 if abs(x) < 1e-13 else x)


def recognised(num: Num) -> Num:
    """For S⇔D and the natural display: fifteen figures that are those of a short fraction, or of a short part of π, are taken for it."""
    if num.terms is not None or not num.value or abs(num.value) >= 1e10:
        return num
    for unit, key in ((1, (1, 0)), (math.pi, (1, 1))):
        x = num.value / unit
        near = Fraction(x).limit_denominator(99999)
        short = len(str(abs(near.numerator))) + len(str(near.denominator)) <= (9 if unit == 1 else 6)
        if near and (short or near.denominator == 1) and abs(float(near) - x) <= 1.2e-14 * abs(x):
            return Num.exact({key: near}, num.look)
    return num


# ---- roots and powers -----------------------------------------------------------------------------------


def root(num: Num) -> Num:
    if num.value < 0:
        raise CalcError()
    q = num.ratio
    if q is not None:
        under = q.numerator * q.denominator
        if under < 10 ** 15:
            out, left = squares(under)
            return Num.exact({(left, 0): Fraction(out, q.denominator)} if under else {}, num.look if left == 1 else "")
        up, down = math.isqrt(q.numerator), math.isqrt(q.denominator)
        if up * up == q.numerator and down * down == q.denominator:
            return Num.of(Fraction(up, down), num.look)
    return Num.near(math.sqrt(num.value))


def _whole_root(n: int, k: int):
    """The k-th root of n if it is a whole number."""
    if n < 2:
        return n
    near = round(n ** (1 / k)) if n < 10 ** 300 else 0
    return next((r for r in (near - 1, near, near + 1) if r > 0 and r ** k == n), None)


def power(base, up):
    """base to the power up. A whole power does for a complex number and a matrix too."""
    if not isinstance(base, Num) or not isinstance(up, Num):
        if not isinstance(up, Num):
            raise CalcError()
        return _times_itself(base, up.whole())
    if base.is_zero:
        if up.value <= 0:
            raise CalcError()
        return ZERO
    q = up.ratio
    if q is None and (near := recognised(up)).ratio is not None and near.ratio.denominator == 1:
        q = near.ratio
    if q is not None and q.denominator == 1 and base.terms is not None:
        n = q.numerator
        if n == 0:
            return ONE
        size = n * math.log10(abs(base.value))
        if size > 101:
            raise CalcError()
        if size < -101:
            return ZERO
        b = base.ratio
        longest = max(abs(b.numerator), b.denominator) if b is not None else 0
        if abs(n) <= 32 or longest == 1 or longest and abs(n) * math.log2(longest) < KEPT_BITS:
            return _times_itself(base, n)
        return _near_power(base.value, n)
    if q is not None and base.ratio is not None and q.denominator > 1:
        if q.denominator == 2 and base.value > 0 and abs(q.numerator) <= 32:
            return power(root(base), Num.of(q.numerator))
        b, k = base.ratio, q.denominator
        if b < 0 and k % 2 == 0:
            raise CalcError()
        top, below = _whole_root(abs(b.numerator), k), _whole_root(b.denominator, k)
        if top is not None and below is not None and abs(q.numerator) <= 64:
            return power(Num.of(Fraction(top, below) * (-1 if b < 0 else 1)), Num.of(q.numerator))
    if base.value < 0:
        if q is None or q.denominator % 2 == 0:
            raise CalcError()
        out = _near_power(-base.value, float(q))
        return -out if q.numerator % 2 else out
    if q is not None and q.denominator == 2 and q.numerator == 1:
        return root(base)
    if base is E_NUM or base.value == math.e:
        return exp(up.value)
    return _near_power(base.value, up.value)


def _near_power(x, up):
    try:
        return Num.near(math.pow(x, up))
    except (OverflowError, ValueError):
        raise CalcError() from None


def exp(x):
    try:
        return ONE if x == 0 else Num.near(math.exp(x))
    except OverflowError:
        raise CalcError() from None


def _times_itself(base, n):
    if n == 0:
        return ONE
    if n < 0:
        return inverse(_times_itself(base, -n))
    out = None
    while n:
        if n & 1:
            out = base if out is None else out * base
        n >>= 1
        if n:
            base = base * base
    return out


def inverse(value):
    return value.inverse() if hasattr(value, "inverse") else (ONE / value).dressed(value.look)


def surd(index: Num, under: Num) -> Num:
    """The root of that index: 5 and 32 give 2."""
    if index.is_zero:
        raise CalcError()
    if under.is_zero:
        if index.value < 0:
            raise CalcError()
        return ZERO
    return power(under, ONE / index)


# ---- angles and logarithms ------------------------------------------------------------------------------

_HALF, _R2, _R3, _R6 = Fraction(1, 2), (2, 0), (3, 0), (6, 0)
_SINES = {0: {}, 15: {_R6: Fraction(1, 4), _R2: Fraction(-1, 4)}, 30: {(1, 0): _HALF}, 45: {_R2: _HALF}, 60: {_R3: _HALF},
          75: {_R6: Fraction(1, 4), _R2: Fraction(1, 4)}, 90: {(1, 0): Fraction(1)}}
FULL = {"deg": 360, "rad": 2 * math.pi, "gra": 400}
TURN = {"deg": ONE, "gra": Num.of(Fraction(10, 9)), "rad": PI_NUM * Num.of(Fraction(1, 180))}  # one degree, in each unit


def _degrees(angle: Num, unit):
    """The angle in degrees as a fraction, if it is one."""
    if angle.terms is None:
        return None
    return (angle / TURN[unit]).ratio


def _sine_of(d: Fraction):
    """The sine of a whole number of fifteen degrees."""
    d = int(d % 360)
    sign, d = (-1, d - 180) if d >= 180 else (1, d)
    d = 180 - d if d > 90 else d
    return Num.exact({k: sign * q for k, q in _SINES[d].items()})


def _angle(angle: Num, unit, shift, of):
    if abs(angle.value) >= {"deg": 9e9, "rad": 157079632.7, "gra": 1e10}[unit]:
        raise CalcError()
    d = _degrees(angle, unit)
    if d is not None:
        if (d + shift) % 15 == 0:
            return _sine_of(d + shift)
        return Num.near(of(math.radians(float(d % 360))))
    out = of(angle.value if unit == "rad" else math.fmod(angle.value, FULL[unit]) / FULL[unit] * 2 * math.pi)
    return Num.near(0.0 if abs(out) < 5e-15 * max(1, abs(angle.value)) and abs(angle.value) > 1 else out)


def sin(angle, unit):
    return _angle(angle, unit, 0, math.sin)


def cos(angle, unit):
    return _angle(angle, unit, 90, math.cos)


def tan(angle, unit):
    across = cos(angle, unit)
    if across.is_zero:
        raise CalcError()
    return sin(angle, unit) / across


def back(radians: float, unit) -> Num:
    """An angle that a function gave back. Fifteen degrees, and what goes into a whole number of them, come out exact."""
    parts = radians * 12 / math.pi
    if abs(parts - round(parts)) < 2e-14 * max(1, abs(parts)):
        return Num.of(round(parts) * 15) * TURN[unit]
    return Num.near(radians * FULL[unit] / (2 * math.pi))


def arc(of, within=None):
    def turn(x, unit):
        if within and not within(x.value):
            raise CalcError()
        return back(of(x.value), unit)
    return turn


asin, acos = arc(math.asin, lambda x: abs(x) <= 1), arc(math.acos, lambda x: abs(x) <= 1)
atan = arc(math.atan)


def plain(of, within=None):
    """A function that takes no notice of the unit of angles and that gives fifteen figures."""
    def work(x):
        if within and not within(x.value):
            raise CalcError()
        try:
            return Num.near(of(x.value))
        except (OverflowError, ValueError):
            raise CalcError() from None
    return work


def log(x, base=None):
    if x.value <= 0:
        raise CalcError()
    if base is None:
        return Num.near(math.log10(x.value))
    if base.value <= 0 or base.value == 1:
        raise CalcError()
    out = math.log2(x.value) if base.value == 2 else math.log10(x.value) if base.value == 10 else math.log(x.value) / math.log(base.value)
    return Num.near(out)


ln = plain(math.log, lambda x: x > 0)

# ---- whole numbers --------------------------------------------------------------------------------------


def factorial(x):
    n = x.whole()
    if not 0 <= n <= 69:
        raise CalcError()
    return Num.of(math.factorial(n))


def chosen(n, r, ordered):
    n, r = n.whole(), r.whole()
    if not 0 <= r <= n < 10 ** 10:
        raise CalcError()
    if min(r, n - r) > 400 and not ordered or ordered and r > 400:
        raise CalcError()
    return Num.of(math.perm(n, r) if ordered else math.comb(n, r))


def divisor(a, b):
    return Num.of(math.gcd(_short(a), _short(b)))


def multiple(a, b):
    a, b = _short(a), _short(b)
    if a < 0 or b < 0:
        raise CalcError()
    return Num.of(math.lcm(a, b))


def _short(x):
    n = x.whole()
    if abs(n) >= 10 ** 10:
        raise CalcError()
    return n


def towards_zero(x):
    return Num.of(math.trunc(x.ratio if x.ratio is not None else _steady(x.value)))


def floor(x):
    return Num.of(math.floor(x.ratio if x.ratio is not None else _steady(x.value)))


def _steady(x):
    """2.99999999999999 that was meant for 3."""
    return float(round(x)) if abs(x - round(x)) < 1e-12 * max(1, abs(x)) else x


def remainder(a, b):
    """Whole-number division. What is left over goes with the answer."""
    if b.is_zero:
        raise CalcError()
    plain_one = a / b
    p, q = a.ratio, b.ratio
    if p is None or q is None or abs(p) >= 10 ** 10 or abs(q) >= 10 ** 10:
        return plain_one
    n = p // q
    left = p - n * q
    if n <= 0 or left < 0 or q < 0:
        return plain_one
    out = Num.of(n)
    out.pair = "R", Num.of(left)
    return out


def rounded(x: Decimal, places: int) -> Decimal:
    """Half goes up, as it does in school."""
    with localcontext(Context(prec=120)):
        return x.quantize(Decimal(1).scaleb(-places), ROUND_HALF_UP)


def figures(x: Decimal, count: int) -> Decimal:
    """Cut down to so many significant figures."""
    return x if not x else rounded(x, count - 1 - x.adjusted())


# ---- complex numbers ------------------------------------------------------------------------------------


class Cx:
    """a + bi, each part a Num."""
    __slots__ = ("re", "im")
    look, pair = "", None

    def __init__(self, re, im):
        self.re, self.im = re, im

    def __repr__(self):
        return f"Cx({self.re!r}, {self.im!r})"

    @staticmethod
    def lift(value):
        return value if isinstance(value, Cx) else Cx(value, ZERO) if isinstance(value, Num) else None

    def plain(self):
        return self.re if self.im.is_zero else self

    def __neg__(self):
        return Cx(-self.re, -self.im)

    def __add__(self, other):
        o = Cx.lift(other)
        return NotImplemented if o is None else Cx(self.re + o.re, self.im + o.im).plain()

    def __sub__(self, other):
        o = Cx.lift(other)
        return NotImplemented if o is None else Cx(self.re - o.re, self.im - o.im).plain()

    def __rsub__(self, other):
        return Cx.lift(other) - self

    def __mul__(self, other):
        o = Cx.lift(other)
        if o is None:
            return NotImplemented
        return Cx(self.re * o.re - self.im * o.im, self.re * o.im + self.im * o.re).plain()

    def __truediv__(self, other):
        o = Cx.lift(other)
        return NotImplemented if o is None else self * o.inverse()

    def __rtruediv__(self, other):
        return Cx.lift(other) * self.inverse()

    __radd__, __rmul__ = __add__, __mul__

    def inverse(self):
        below = self.re * self.re + self.im * self.im
        if below.is_zero:
            raise CalcError()
        return Cx(self.re / below, -self.im / below)

    def size(self):
        return root(self.re * self.re + self.im * self.im)

    def angle(self, unit):
        return direction(self.re, self.im, unit)

    @staticmethod
    def polar(r, angle, unit):
        return Cx(r * cos(angle, unit), r * sin(angle, unit)).plain()


def direction(x, y, unit):
    """The angle of a point, from -180° to 180°."""
    if x.is_zero and y.is_zero:
        return ZERO
    return back(math.atan2(y.value, x.value), unit)
