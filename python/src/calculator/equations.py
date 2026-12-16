"""EQN and INEQ: equations solved from the numbers before X, and where a curve is above or below zero."""
from __future__ import annotations

import math
from fractions import Fraction

from calculator import numbers as n
from calculator.grids import Mat, echelon
from calculator.numbers import CalcError, Cx, Num, TWO, ZERO

FOUR = Num.of(4)


def linear(rows):
    """The answers of so many equations in as many unknowns, or why there are none."""
    high = len(rows)
    done = echelon(Mat(rows), reduced=True).rows
    for row in done:
        if all(x.is_zero for x in row[:high]) and not row[high].is_zero:
            return "No-Solution"
    if any(all(x.is_zero for x in row[:high]) for row in done):
        return "Infinite Sol"
    return [row[high] for row in done]


def quadratic(a, b, c):
    """The two roots, real or not. One only if they are the same."""
    if a.is_zero:
        raise CalcError()
    under, below = b * b - FOUR * a * c, TWO * a
    if under.is_zero:
        return [-b / below]
    if under.value < 0:
        re, im = -b / below, n.root(-under) / below
        if im.value < 0:
            im = -im
        return [Cx(re, im), Cx(re, -im)]
    side = n.root(under)
    if below.value < 0:
        side = -side
    return [(-b + side) / below, (-b - side) / below]


def turning(a, b, c):
    """The lowest point of the curve, or the highest."""
    x = -b / (TWO * a)
    return x, (a * x + b) * x + c


def cubic(a, b, c, d):
    if a.is_zero:
        raise CalcError()
    first = _root_of_cubic(a, b, c, d)
    # What is left when (x - first) is taken out of it.
    p = b + a * first
    q = c + p * first
    rest = quadratic(a, p, q)
    if isinstance(rest[0], Num) and first.terms is None:
        rest = [_polished(r, a, b, c, d) for r in rest]
    out = [first]
    for r in rest:
        if not any(isinstance(r, Num) and isinstance(o, Num) and abs(r.value - o.value) <= 1e-9 * max(1, abs(o.value)) for o in out):
            out.append(r)
    return out


def _root_of_cubic(*parts):
    ratios = [p.ratio for p in parts]
    if all(r is not None for r in ratios):
        times = math.lcm(*(r.denominator for r in ratios))
        whole = [int(r * times) for r in ratios]
        found = _rational(whole)
        if found:
            return Num.of(min(found))
    a, b, c, d = (p.value for p in parts)
    b, c, d = b / a, c / a, d / a

    def at(x):
        return ((x + b) * x + c) * x + d

    reach = 1 + max(abs(b), abs(c), abs(d))
    under = b * b - 3 * c
    edges = [-reach, reach]
    if under > 0:  # it turns twice: the first root is before one of the turns
        edges[1:1] = sorted(((-b - math.sqrt(under)) / 3, (-b + math.sqrt(under)) / 3))
    for low, high in zip(edges, edges[1:]):
        if at(low) == 0:
            return Num.near(low)
        if at(low) * at(high) <= 0:
            for _ in range(200):
                middle = (low + high) / 2
                if at(low) * at(middle) <= 0:
                    high = middle
                else:
                    low = middle
            return _polished(Num.near((low + high) / 2), *parts)
    # It only touches zero, where the figures just miss it.
    return Num.near(min(edges[1:-1], key=lambda x: abs(at(x))))


def _polished(x, a, b, c, d):
    """One more step towards zero, by fractions, where nothing is lost on the way."""
    a, b, c, d = (p.ratio if p.ratio is not None else Fraction(p.value) for p in (a, b, c, d))
    at = Fraction(x.value)
    for _ in range(2):
        slope = (3 * a * at + 2 * b) * at + c
        if not slope or abs(slope) < Fraction(1, 10 ** 6):
            break
        at = Fraction(float(at - (((a * at + b) * at + c) * at + d) / slope))
    return Num.near(float(at))


def _rational(whole):
    """The roots of it that are fractions. Every one of them has a part of the last number over a part of the first."""
    a, b, c, d = whole
    if not d:
        return {Fraction(0)} | _quadratic_fractions(a, b, c)
    if max(abs(a), abs(d)) > 10 ** 10:
        return set()
    return {f for p in _parts(abs(d)) for q in _parts(abs(a)) for f in (Fraction(p, q), Fraction(-p, q))
            if ((a * f + b) * f + c) * f + d == 0}


def _quadratic_fractions(a, b, c):
    under = b * b - 4 * a * c
    side = math.isqrt(under) if under >= 0 else 0
    return {Fraction(-b + side, 2 * a), Fraction(-b - side, 2 * a)} if under >= 0 and side * side == under else set()


def _parts(number):
    small = [i for i in range(1, math.isqrt(number) + 1) if number % i == 0] if number <= 10 ** 10 else [1, number]
    return {*small, *(number // i for i in small)}


def inequality(parts, sign):
    """Where the curve is as the sign says: pieces of (from, to), None standing for no end, or ALL, or an empty list."""
    roots = cubic(*parts) if len(parts) == 4 else quadratic(*parts)
    roots = sorted((r for r in roots if isinstance(r, Num)), key=lambda r: r.value)
    above, with_ends = sign in (">", "≥"), sign in ("≥", "≤")

    def holds(x):
        y = 0.0
        for p in parts:
            y = y * x + p.value
        return (y > 0) == above

    edges = [None, *roots, None]
    middles = []
    for low, high in zip(edges, edges[1:]):
        middles.append(0.0 if low is None and high is None else high.value - 1 if low is None else low.value + 1 if high is None
                       else (low.value + high.value) / 2)
    pieces = []
    for i, (low, high) in enumerate(zip(edges, edges[1:])):
        if holds(middles[i]):
            if with_ends and pieces and pieces[-1][1] is low:
                pieces[-1] = pieces[-1][0], high
            else:
                pieces.append((low, high))
        elif with_ends and high is not None and (i + 1 >= len(middles) or not holds(middles[i + 1])):
            pieces.append((high, high))  # it only touches zero there
    return ALL if pieces == [(None, None)] else pieces


ALL = "All Real Numbers"
