"""Turns a rough drawing into the shape that was meant: a line, circle, triangle, rectangle or other polygon.

Anything that is not clearly one of those is left alone, because a recogniser that guesses turns writing into boxes.
"""
from __future__ import annotations

import math

LEVEL = 7  # a line this many degrees off level or plumb was meant to be level or plumb


def recognise(points):
    """The corners of the clean shape as (points, sharp), or None. Closed shapes end where they start."""
    if len(points) < 4:
        return None
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    left, top, w, h = min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)
    size = math.hypot(w, h)
    length = sum(math.dist(a, b) for a, b in zip(points, points[1:]))
    if size < 12 or length < 16:
        return None
    first, last = points[0], points[-1]
    gap = math.dist(first, last)

    if gap > length * 0.82:
        bend = max(distance_to_line(p, first, last) for p in points)
        return (_level(first, last), True) if bend <= max(2.5, gap * 0.045) else None
    if gap > max(size * 0.22, 10):
        return None

    loop = [*points[:-1], first]
    cx, cy, rx, ry = left + w / 2, top + h / 2, max(1, w / 2), max(1, h / 2)
    drift = sum(abs(math.hypot((x - cx) / rx, (y - cy) / ry) - 1) for x, y in loop) / len(loop)
    corners = _corners(simplify(loop, size * 0.075)[:-1])
    if drift < 0.09 and len(corners) >= 4:
        if abs(w - h) <= max(w, h) * 0.16:
            rx = ry = (w + h) / 4
        turn = [i * math.tau / 72 for i in range(73)]
        return [(cx + rx * math.cos(t), cy + ry * math.sin(t)) for t in turn], False
    if len(corners) == 4 and _upright(corners):
        corners = [(left, top), (left + w, top), (left + w, top + h), (left, top + h)]
    if len(corners) in (3, 4):
        return [*corners, corners[0]], True
    return None


def angle(points):
    """An angle drawn in one go, along one side to the corner and out along the other: ([end, corner, end], degrees)."""
    if len(points) < 3:
        return None
    first, last = points[0], points[-1]
    corner = max(points, key=lambda p: math.dist(p, first) + math.dist(p, last))
    sides = math.dist(first, corner), math.dist(corner, last)
    if min(sides) < 12:
        return None
    a, b = (math.atan2(p[1] - corner[1], p[0] - corner[0]) for p in (first, last))
    if a_level := _nearest(a, 90, 3):  # a side meant to lie level or stand up does
        a = a_level
    turn = (b - a + math.pi) % math.tau - math.pi
    degrees = round(abs(math.degrees(turn)))
    if abs(degrees - 90) <= 2:
        degrees = 90
    turn = math.copysign(math.radians(degrees), turn)
    ends = [(corner[0] + side * math.cos(way), corner[1] + side * math.sin(way)) for side, way in zip(sides, (a, a + turn))]
    return [ends[0], corner, ends[1]], degrees


def arc(ends, degrees, most=34):
    """The mark inside an angle, and where its number goes. A right angle gets a square corner."""
    (ax, ay), (cx, cy), (bx, by) = ends
    radius = min(most, 0.35 * min(math.dist(ends[0], ends[1]), math.dist(ends[1], ends[2])))
    start = math.atan2(ay - cy, ax - cx)
    turn = (math.atan2(by - cy, bx - cx) - start + math.pi) % math.tau - math.pi

    def out(reach, way):
        return cx + reach * math.cos(way), cy + reach * math.sin(way)

    middle = start + turn / 2
    if degrees == 90:
        side = radius * 0.7
        mark = [out(side, start), out(side * math.sqrt(2), middle), out(side, start + turn)]
    else:
        steps = max(4, degrees // 6)
        mark = [out(radius, start + turn * i / steps) for i in range(steps + 1)]
    return mark, out(radius + 25, middle)


def _nearest(way, step, within):
    """The multiple of `step` degrees this direction is within so many degrees of, in radians."""
    clean = round(math.degrees(way) / step) * step
    return math.radians(clean) or 1e-12 if abs(math.degrees(way) - clean) <= within else None


def distance_to_line(p, a, b):
    """Distance from a point to the segment a-b."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    size = dx * dx + dy * dy
    t = 0 if size == 0 else max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / size))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def simplify(points, tolerance):
    """Keeps only the points that matter to the outline (Douglas-Peucker)."""
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        at = max(range(a + 1, b), key=lambda i: distance_to_line(points[i], points[a], points[b]))
        if distance_to_line(points[at], points[a], points[b]) > tolerance:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def _level(a, b):
    angle = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 180
    if min(angle, 180 - angle) <= LEVEL:
        return [a, (b[0], a[1])]
    if abs(angle - 90) <= LEVEL:
        return [a, (a[0], b[1])]
    return [a, b]


def _corners(points):
    """Drops corners that hardly turn: the pen often lands half way along a side, which is not a corner."""
    points = list(points)
    i = 0
    while i < len(points) and len(points) > 3:
        before, here, after = points[i - 1], points[i], points[(i + 1) % len(points)]
        turn = math.atan2(after[1] - here[1], after[0] - here[0]) - math.atan2(here[1] - before[1], here[0] - before[0])
        if abs((math.degrees(turn) + 180) % 360 - 180) < 28:
            del points[i]
            i = 0
        else:
            i += 1
    return points


def _upright(corners):
    for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1]):
        angle = math.degrees(math.atan2(by - ay, bx - ax)) % 90
        if 12 < angle < 78:
            return False
    return True
