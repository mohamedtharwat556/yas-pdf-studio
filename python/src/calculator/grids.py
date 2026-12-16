"""Matrices of up to three by three, and vectors of two and three."""
from __future__ import annotations

from calculator import numbers as n
from calculator.numbers import CalcError, Num, ONE, ZERO

TROUBLE = "Dimension ERROR"


class Mat:
    """Rows of Nums."""
    look, pair = "", None

    def __init__(self, rows):
        self.rows = [list(r) for r in rows]

    @property
    def shape(self):
        return len(self.rows), len(self.rows[0])

    def each(self, of):
        return Mat([[of(x) for x in r] for r in self.rows])

    def _with(self, other, of):
        if not isinstance(other, Mat):
            return NotImplemented
        if other.shape != self.shape:
            raise CalcError(TROUBLE)
        return Mat([[of(a, b) for a, b in zip(p, q)] for p, q in zip(self.rows, other.rows)])

    def __neg__(self):
        return self.each(lambda x: -x)

    def __add__(self, other):
        return self._with(other, lambda a, b: a + b)

    def __sub__(self, other):
        return self._with(other, lambda a, b: a - b)

    def __mul__(self, other):
        if isinstance(other, Num):
            return self.each(lambda x: x * other)
        if not isinstance(other, Mat):
            return NotImplemented
        if self.shape[1] != other.shape[0]:
            raise CalcError(TROUBLE)
        return Mat([[_total(a * b for a, b in zip(row, column)) for column in zip(*other.rows)] for row in self.rows])

    def __rmul__(self, other):
        return self * other

    def __truediv__(self, other):
        return self.each(lambda x: x / other) if isinstance(other, Num) else NotImplemented

    def size(self):
        return self.each(lambda x: -x if x.value < 0 else x)

    def inverse(self):
        high, wide = self.shape
        if high != wide:
            raise CalcError(TROUBLE)
        if det(self).is_zero:
            raise CalcError()
        beside = Mat([[*r, *(ONE if i == j else ZERO for j in range(high))] for i, r in enumerate(self.rows)])
        return Mat([r[high:] for r in echelon(beside, reduced=True).rows])


class Vct:
    look, pair = "", None

    def __init__(self, parts):
        self.parts = list(parts)

    @property
    def shape(self):
        return (len(self.parts),)

    def _with(self, other, of):
        if not isinstance(other, Vct):
            return NotImplemented
        if other.shape != self.shape:
            raise CalcError(TROUBLE)
        return Vct(of(a, b) for a, b in zip(self.parts, other.parts))

    def __neg__(self):
        return Vct(-x for x in self.parts)

    def __add__(self, other):
        return self._with(other, lambda a, b: a + b)

    def __sub__(self, other):
        return self._with(other, lambda a, b: a - b)

    def __mul__(self, other):
        """By a number, or the cross product: of two flat vectors it stands straight up."""
        if isinstance(other, Num):
            return Vct(x * other for x in self.parts)
        if not isinstance(other, Vct):
            return NotImplemented
        if other.shape != self.shape:
            raise CalcError(TROUBLE)
        a, b = ([*v.parts, ZERO][:3] for v in (self, other))
        return Vct(a[i - 2] * b[i - 1] - a[i - 1] * b[i - 2] for i in range(3))

    def __rmul__(self, other):
        return self * other

    def __truediv__(self, other):
        return Vct(x / other for x in self.parts) if isinstance(other, Num) else NotImplemented

    def size(self):
        return n.root(_total(x * x for x in self.parts))


def _total(parts):
    out = ZERO
    for x in parts:
        out = out + x
    return out


def dot(a, b):
    if not isinstance(a, Vct) or not isinstance(b, Vct):
        raise CalcError()
    if a.shape != b.shape:
        raise CalcError(TROUBLE)
    return _total(x * y for x, y in zip(a.parts, b.parts))


def turned(a):
    if not isinstance(a, Mat):
        raise CalcError()
    return Mat(zip(*a.rows))


def det(a):
    if not isinstance(a, Mat):
        raise CalcError()
    if a.shape[0] != a.shape[1]:
        raise CalcError(TROUBLE)
    return _det(a.rows)


def _det(rows):
    if len(rows) == 1:
        return rows[0][0]
    out = ZERO
    for i, x in enumerate(rows[0]):
        part = x * _det([[*r[:i], *r[i + 1:]] for r in rows[1:]])
        out = out + (part if i % 2 == 0 else -part)
    return out


def echelon(a, reduced=False):
    """Every row begins with a one, further in than the row above it."""
    if not isinstance(a, Mat):
        raise CalcError()
    rows, lead = [list(r) for r in a.rows], 0
    for row in range(len(rows)):
        while lead < len(rows[0]):
            best = max(range(row, len(rows)), key=lambda r: abs(rows[r][lead].value))
            if not rows[best][lead].is_zero:
                break
            lead += 1
        else:
            break
        rows[row], rows[best] = rows[best], rows[row]
        first = rows[row][lead]
        rows[row] = [x / first for x in rows[row]]
        for r in range(0 if reduced else row + 1, len(rows)):
            if r != row and not rows[r][lead].is_zero:
                times = rows[r][lead]
                rows[r] = [x - times * y for x, y in zip(rows[r], rows[row])]
        lead += 1
    return Mat(rows)
