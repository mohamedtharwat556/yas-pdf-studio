"""The area under a curve, the slope of it, and where it crosses zero."""
from __future__ import annotations

import heapq
import math

from calculator.numbers import CalcError

# Gauss and Kronrod: 15 places between -1 and 1, what each counts for, and what the 7 in between count for on their own.
_AT = (0.991455371120812639206854697526329, 0.949107912342758524526189684047851, 0.864864423359769072789712788640926,
       0.741531185599394439863864773280788, 0.586087235467691130294144691693013, 0.405845151377397166906606412076961,
       0.207784955007898467600689403773245, 0.0)
_ALL = (0.022935322010529224963732008058970, 0.063092092629978553290700663189204, 0.104790010322250183839876322541518,
        0.140653259715525918745189590510238, 0.169004726639267902826583426598550, 0.190350578064785409913256402421014,
        0.204432940075298892414161999234649, 0.209482141084727828012999174891714)
_SOME = {1: 0.129484966168869693270611432679082, 3: 0.279705391489276667901467771423780, 5: 0.381830050505118944950369775488975,
         7: 0.417959183673469387755102040816327}


def _piece(of, a, b):
    middle, half = (a + b) / 2, (b - a) / 2
    all_, some = [], []
    for i, x in enumerate(_AT):
        y = of(middle) if not x else of(middle - half * x) + of(middle + half * x)
        all_.append(y * _ALL[i])
        if i in _SOME:
            some.append(y * _SOME[i])
    area = math.fsum(all_) * half
    return area, abs(area - math.fsum(some) * half)


def integral(of, a, b, pieces=600):
    if a == b:
        return 0.0
    area, off = _piece(of, a, b)
    heap = [(-off, a, b, area)]
    for _ in range(pieces):
        total, left = math.fsum(h[3] for h in heap), -math.fsum(h[0] for h in heap)
        if left <= 2e-13 * max(abs(total), 1e-12):
            break
        worst, a1, b1, _ = heapq.heappop(heap)
        middle = (a1 + b1) / 2
        if not a1 != middle != b1:
            heapq.heappush(heap, (0.0, a1, b1, _))
            continue
        for p, q in ((a1, middle), (middle, b1)):
            area, off = _piece(of, p, q)
            # Finer than the figures themselves there is nothing to gain.
            heapq.heappush(heap, (-off if off > 1e-15 * abs(area) else 0.0, p, q, area))
    total, left = math.fsum(h[3] for h in heap), -math.fsum(h[0] for h in heap)
    if left > 1e-5 * max(1.0, abs(total)):
        raise CalcError("Time Out")
    return total


def slope(of, x):
    """By Ridders: ever closer steps, carried on to where the step would be nothing."""
    best, error = None, math.inf
    for start in (0.1 * max(1.0, abs(x)), 0.01 * max(1.0, abs(x)), 0.05 * abs(x) or 1e-3, 1e-4):
        try:
            found, off = _ridders(of, x, start)
        except CalcError as e:
            if e.kind == "Time Out":
                raise
            continue
        if off < error:
            best, error = found, off
        if error < 1e-11 * max(1.0, abs(best)):
            break
    if best is None:
        raise CalcError()
    of(x)  # it has no slope where it has no value
    if error > 1e-3 * max(1.0, abs(best)):
        raise CalcError("Time Out")
    return best


def _ridders(of, x, step):
    by, size = 1.6, 12
    table = [[(of(x + step) - of(x - step)) / (2 * step)]]
    best, error = table[0][0], math.inf
    for i in range(1, size):
        step /= by
        row, up = [(of(x + step) - of(x - step)) / (2 * step)], by * by
        for j in range(1, i + 1):
            row.append((row[j - 1] * up - table[i - 1][j - 1]) / (up - 1))
            up *= by * by
            off = max(abs(row[j] - row[j - 1]), abs(row[j] - table[i - 1][j - 1]))
            if off <= error:
                best, error = row[j], off
        if abs(row[i] - table[i - 1][i - 1]) >= 2 * error:
            break
        table.append(row)
    return best, error


def crossing(of, x):
    """Where it is zero, by Newton from x, and from places about it if that leads nowhere."""
    def value(at):
        try:
            y = of(at)
            return y if math.isfinite(y) else None
        except CalcError as e:
            if e.kind != "Math ERROR":
                raise
            return None

    def newton(at):
        y = value(at)
        for _ in range(60):
            if y is None:
                return None
            if y == 0:
                return at
            step = 1e-6 * max(1.0, abs(at))
            up, down = value(at + step), value(at - step)
            if up is None or down is None or up == down:
                return None
            move = y * 2 * step / (up - down)
            for _ in range(30):  # a step that makes things worse is cut short
                to = at - move
                there = value(to)
                if there is not None and abs(there) < abs(y):
                    break
                move /= 2
            else:
                return at if abs(move) <= 1e-13 * max(1.0, abs(at)) and _is_zero(value, at) else None
            if abs(to - at) <= 1e-15 * max(1.0, abs(to)):
                return to if _is_zero(value, to) else None
            at, y = to, there
        return at if _is_zero(value, at) else None

    size = max(1.0, abs(x))
    for start in (x, x + 0.1 * size, x - 0.1 * size, x + size, x - size, -x, x + 5 * size, x - 5 * size, 0.5, 2.0, -2.0, 10.0, 100.0, 1000.0):
        found = newton(start)
        if found is not None:
            return found
    raise CalcError("Can't Solve")


def _is_zero(value, at):
    """It comes to nothing there, against what it is a little way off."""
    y, step = value(at), 1e-3 * max(1.0, abs(at))
    about = [abs(v) for v in (value(at - step), value(at + step)) if v is not None]
    return y is not None and (abs(y) < 1e-13 or bool(about) and abs(y) <= 1e-9 * max(about))
