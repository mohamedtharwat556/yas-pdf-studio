"""The scientific calculator: reads what a teacher types, the way it is written on a board, and works it out."""
from __future__ import annotations

import math
import re
from fractions import Fraction


class CalcError(Exception):
    """Says in the teacher's words what is wrong with the sum."""


def _whole(x, name):
    if x < 0 or abs(x - round(x)) > 1e-9:
        raise CalcError(f"{name} لعدد صحيح موجب بس")
    return round(x)


def _factorial(x):
    n = _whole(x, "المضروب")
    if n > 170:
        raise CalcError("الرقم كبير أوي")
    return float(math.factorial(n))


def _root(x):
    if x < 0:
        raise CalcError("مفيش جذر لعدد سالب")
    return math.sqrt(x)


def _log(x, base=10):
    if x <= 0:
        raise CalcError("اللوغاريتم لعدد موجب بس")
    return math.log10(x) if base == 10 else math.log2(x) if base == 2 else math.log(x)


def _tan(x):
    if abs(math.cos(x)) < 1e-12:
        raise CalcError("الظل مش معرّف هنا")
    return math.tan(x)


def _arc(of):
    def turn(x):
        if abs(x) > 1:
            raise CalcError("لازم يكون من -1 لـ 1")
        return of(x)
    return turn


TURNS = {"sin": math.sin, "cos": math.cos, "tan": _tan}  # take an angle
ARCS = {"asin": _arc(math.asin), "acos": _arc(math.acos), "atan": math.atan}  # give one back
PLAIN = {"ln": lambda x: _log(x, math.e), "log2": lambda x: _log(x, 2), "log": _log, "sqrt": _root, "√": _root,
         "cbrt": math.cbrt, "∛": math.cbrt, "abs": abs, "floor": lambda x: float(math.floor(x)), "exp": math.exp}
NAMES = {"pi": math.pi, "π": math.pi, "e": math.e}
SIGNS = str.maketrans("×÷−–·٫٬", "*/--*.,", " ‎‏،,")
TOKEN = re.compile(r"\d+\.?\d*(?:E[+-]?\d+)?|\.\d+(?:E[+-]?\d+)?|log2|[a-zA-Z]+|sin⁻¹|cos⁻¹|tan⁻¹|[-+*/^()!%√∛π²³|⁻¹C]")


def parse(text, degrees=True):
    """The sum as a function of x and of the last answer. Raises CalcError if it cannot be read."""
    return _Reader(text, degrees).read()


def evaluate(text, degrees=True, ans=0.0):
    return parse(text, degrees)(math.nan, ans)


class _Reader:
    """One method for each strength of sign, weakest first. Each returns a function of (x, ans)."""

    def __init__(self, text, degrees):
        text = "".join(str(int(c)) if c.isdecimal() else c for c in text).translate(SIGNS)
        text = text.replace("sin⁻¹", "asin").replace("cos⁻¹", "acos").replace("tan⁻¹", "atan").replace("⁻¹", "^(-1)")
        self.tokens, at = [], 0
        while at < len(text):
            found = TOKEN.match(text, at)
            if not found:
                raise CalcError(f"مش فاهم «{text[at]}»")
            self.tokens.append(found.group())
            at = found.end()
        self.tokens = [part for token in self.tokens for part in self._names(token)]
        self.at, self.degrees = 0, degrees

    @staticmethod
    def _names(token):
        """Splits letters run together, as in xsin or 2xe, into the names they are made of."""
        if not token.isalpha() or token in ("π",):
            return [token]
        parts, known = [], sorted([*TURNS, *ARCS, *PLAIN, *NAMES, "Ans", "x", "C", "P", "mod"], key=len, reverse=True)
        while token:
            name = next((n for n in known if token.startswith(n)), None) or next(
                (n for n in known if token.lower().startswith(n.lower()) and len(n) > 1 or token[0] == "X" == n.upper()), None)
            if not name:
                raise CalcError(f"مش فاهم «{token}»")
            parts.append(name)
            token = token[len(name):]
        return parts

    def read(self):
        if not self.tokens:
            raise CalcError("اكتب المسألة الأول")
        value = self._sum()
        if self.at < len(self.tokens):
            raise CalcError("فيه قوس زيادة" if self._next == ")" else f"مش فاهم «{self._next}»")

        def work(x, ans=0.0):
            try:
                return value(x, ans)
            except ZeroDivisionError:
                raise CalcError("مفيش قسمة على صفر") from None
            except OverflowError:
                raise CalcError("الرقم كبير أوي") from None
        return work

    @property
    def _next(self):
        return self.tokens[self.at] if self.at < len(self.tokens) else ""

    def _take(self, *wanted):
        if self._next in wanted and self._next:
            self.at += 1
            return self.tokens[self.at - 1]
        return ""

    def _sum(self):
        value = self._product()
        while sign := self._take("+", "-"):
            value = self._join(sign, value, self._product())
        return value

    def _product(self):
        value = self._signed()
        while True:
            if sign := self._take("*", "/", "mod", "C", "P"):
                value = self._join(sign, value, self._signed())
            elif self._next and (self._next[0].isalnum() or self._next in "(√∛π"):
                value = self._join("*", value, self._power())  # 2x, 3(4), 2π
            else:
                return value

    @staticmethod
    def _join(sign, a, b):
        def power(x, ans):
            base, up = a(x, ans), b(x, ans)
            if base < 0 and abs(up - round(up)) > 1e-12:
                # The cube root of -8 is -2, though a computer says otherwise.
                odd = Fraction(up).limit_denominator(99)
                if odd.denominator % 2 and abs(odd - up) < 1e-12:
                    return math.copysign(abs(base) ** up, -1 if odd.numerator % 2 else 1)
                raise CalcError("مفيش جذر لعدد سالب")
            return base ** up

        def choose(x, ans):
            n, r = _whole(a(x, ans), "التوافيق"), _whole(b(x, ans), "التوافيق")
            return float(math.comb(n, r) if sign == "C" else math.perm(n, r))

        return {
            "+": lambda x, ans: a(x, ans) + b(x, ans),
            "-": lambda x, ans: a(x, ans) - b(x, ans),
            "*": lambda x, ans: a(x, ans) * b(x, ans),
            "/": lambda x, ans: a(x, ans) / b(x, ans),
            "mod": lambda x, ans: a(x, ans) % b(x, ans),
            "^": power, "C": choose, "P": choose,
        }[sign]

    def _signed(self):
        if self._take("-"):
            value = self._signed()
            return lambda x, ans: -value(x, ans)
        self._take("+")
        return self._power()

    def _power(self):
        value = self._after(self._one())
        if self._take("^"):
            return self._after(self._join("^", value, self._signed()))
        return value

    def _after(self, value):
        while sign := self._take("!", "%", "²", "³"):
            def done(x, ans, a=value, sign=sign):
                a = a(x, ans)
                return _factorial(a) if sign == "!" else a / 100 if sign == "%" else a ** (2 if sign == "²" else 3)
            value = done
        return value

    def _one(self):
        token = self._next
        self.at += 1
        if token[:1].isdigit() or token[:1] == ".":
            number = float(token)
            return lambda x, ans: number
        if token in NAMES:
            return lambda x, ans: NAMES[token]
        if token == "x":
            return lambda x, ans: x
        if token == "Ans":
            return lambda x, ans: ans
        if token in ("(", "|"):
            value = self._sum()
            if not self._take(")" if token == "(" else "|") and self._next:
                raise CalcError("فيه قوس ناقص")
            return value if token == "(" else lambda x, ans: abs(value(x, ans))
        if token in TURNS or token in ARCS or token in PLAIN:
            return self._function(token)
        raise CalcError("المسألة ناقصة" if not token else f"مش فاهم «{token}»")

    def _function(self, name):
        up = self._signed() if self._take("^") else None  # sin^2 x
        squared = None if up else {"²": 2, "³": 3}.get(self._take("²", "³"))
        inside = self._one_or_product()
        turn = math.pi / 180 if self.degrees else 1

        def work(x, ans):
            a = inside(x, ans)
            if name in TURNS:
                out = TURNS[name](a * turn)
                out = 0.0 if abs(out) < 1e-15 else out
            else:
                out = ARCS[name](a) / turn if name in ARCS else PLAIN[name](a)
            return out ** (up(x, ans) if up else squared) if up or squared else out
        return work

    def _one_or_product(self):
        """What a function is of: the bracket after it, or without one everything that is written against it, as in sin 2x."""
        value = self._after(self._one()) if self._next != "-" else self._signed()
        if self.tokens[self.at - 1] == ")":
            return value
        if self._take("^"):
            value = self._join("^", value, self._signed())
        while self._next in ("x", "π", "e"):
            value = self._join("*", value, self._power())
        return value


def show(value) -> str:
    """The answer as a calculator shows it: ten figures, and powers of ten only when there is no other way."""
    if not math.isfinite(value):
        return "مش معرّف"
    value = round(value, 12 - max(0, math.ceil(math.log10(abs(value))))) if 1e-9 < abs(value) < 1e12 else value
    if value == 0:
        return "0"
    if 1e-6 <= abs(value) < 1e10:
        text = f"{value:.10f}"
        whole = len(text.lstrip("-").partition(".")[0])
        return f"{value:.{max(0, 10 - whole)}f}".rstrip("0").rstrip(".") if "." in f"{value:.{max(0, 10 - whole)}f}" else f"{value:.0f}"
    figures, _, power = f"{value:.8e}".partition("e")
    return f"{figures.rstrip('0').rstrip('.')}×10^{int(power)}"


def fraction(value) -> str:
    """The same answer as a fraction, if it is one a class would write."""
    if not math.isfinite(value) or abs(value) > 1e6:
        return ""
    near = Fraction(value).limit_denominator(999)
    if near.denominator == 1 or abs(near - Fraction(value)) > 1e-11 * max(1, abs(value)):
        return ""
    return f"{near.numerator}/{near.denominator}"
