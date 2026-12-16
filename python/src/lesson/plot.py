"""Draws a function as ink: the curve can be erased, coloured and moved like anything written by hand."""
from __future__ import annotations

import io
import math

from PIL import Image, ImageDraw, ImageFont

from calculator.numbers import CalcError

UNIT = 40  # sheet points to one on the axes paper: see paper.py
SIDE, RANGE = 420, 10  # the size of axes put on any other sheet, and how far they count each way


def curve(function, centre, unit, box):
    """The graph as runs of points. `centre` is where (0, 0) is, `box` the (left, top, right, bottom) it may fill."""
    left, top, right, bottom = box
    (cx, cy), runs, run, before = centre, [], [], None
    steps = int((right - left) * 2)
    for i in range(steps + 1):
        px = left + (right - left) * i / steps
        try:
            y = function((px - cx) / unit)
            py = cy - y * unit if math.isfinite(y) else None
        except (CalcError, ValueError):
            py = None
        here = None if py is None else (px, py)
        # A leap right across the view is a break, as in tan x, not a line.
        if here and before and abs(py - before[1]) > (bottom - top) * 0.9 and not (
                top <= py <= bottom and top <= before[1] <= bottom):
            before = None
        inside = here is not None and top <= py <= bottom
        was_inside = before is not None and top <= before[1] <= bottom
        if here and before and inside != was_inside:
            edge = top if min(py, before[1]) < top else bottom
            t = (edge - before[1]) / (py - before[1])
            run.append((before[0] + (px - before[0]) * t, edge))
        if inside:
            run.append(here)
        elif run:
            runs.append(run)
            run = []
        if inside and not was_inside and before is None and len(run) > 1:
            runs.append(run[:-1])
            run = run[-1:]
        before = here
    runs.append(run)
    return [thin(r) for r in runs if len(r) > 1]


def thin(points):
    """Leaves out points that a curve through the rest passes anyway."""
    kept = points[:1]
    for before, here, after in zip(points, points[1:], points[2:]):
        a = math.atan2(here[1] - kept[-1][1], here[0] - kept[-1][0])
        b = math.atan2(after[1] - here[1], after[0] - here[0])
        if abs(a - b) > 0.03 or math.dist(kept[-1], here) > 12:
            kept.append(here)
    return [*kept, points[-1]]


def axes(most, side=SIDE) -> bytes:
    """Squared paper with numbered axes from -most to most, as a PNG three pixels to the point."""
    scale, size = 3, side * 3
    image = Image.new("RGB", (size, size), "white")
    draw, font = ImageDraw.Draw(image), ImageFont.load_default(11 * scale)
    unit, middle = size / (2 * most), size / 2
    step = max(1, round(most / 10))  # between numbered lines
    for n in range(-most, most + 1):
        at = middle + n * unit
        ink, wide = ("#5b6f86", 5) if n == 0 else ("#b4c1cf", 2) if n % step == 0 else (None, 0)
        if ink:
            draw.line((at, 0, at, size), ink, wide)
            draw.line((0, at, size, at), ink, wide)
    for n in range(-most + step, most, step):
        if n:
            draw.text((middle + n * unit, middle + 9 * scale), str(n), "#33475b", font, anchor="mm")
            draw.text((middle - 5 * scale, middle - n * unit), str(n), "#33475b", font, anchor="rm")
    draw.rectangle((0, 0, size - 1, size - 1), outline="#5b6f86", width=3)
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()
