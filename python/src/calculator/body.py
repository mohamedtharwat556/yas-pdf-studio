"""Where everything is on the body of the calculator. The picture of it is drawn from this, and so are the touches read."""
from __future__ import annotations

import math

WIDE, HIGH = 312, 600
GLASS = (26, 47, 260, 109.2)  # left, top, width, height: the shape of what dots.paint draws
PAD = (156, 221, 42, 33)  # the middle of the four-way key, and how far it goes to each side and up
SIX, FIVE = (45, 89.4, 133.8, 178.2, 222.6, 267), (48, 102, 156, 210, 264)
ROWS = (  # (middle, width and height of its keys, where they stand, the keys)
    (205, (29, 29), (44, 84, 229, 268), ("shift", "alpha", "mode", "on")),
    (255, (39, 22), (45, 89.4, 222.6, 267), ("calc", "int", "inverse", "logb")),
    (292, (39, 22), SIX, ("frac", "root", "square", "pow", "log", "ln")),
    (329, (39, 22), SIX, ("neg", "dms", "hyp", "sin", "cos", "tan")),
    (366, (39, 22), SIX, ("rcl", "eng", "(", ")", "sd", "m+")),
    (412, (47, 30), FIVE, ("7", "8", "9", "del", "ac")),
    (460, (47, 30), FIVE, ("4", "5", "6", "×", "÷")),
    (508, (47, 30), FIVE, ("1", "2", "3", "+", "−")),
    (556, (47, 30), FIVE, ("0", ".", "×10", "ans", "=")),
)
KEYS = {name: (x, y, *size) for y, size, places, names in ROWS for x, name in zip(places, names)}
REACH = 13  # how far from a key a finger may come down and still mean it


def key_at(x, y):
    """The key under a finger, or the nearest one to it. None away from the keys."""
    px, py, across, along = PAD
    dx, dy = (x - px) / across, (y - py) / along
    if math.hypot(dx, dy) <= 1.12:
        return ("right" if dx > 0 else "left") if abs(dx) > abs(dy) else ("down" if dy > 0 else "up")

    def away(name):
        kx, ky, w, h = KEYS[name]
        return math.hypot(max(0, abs(x - kx) - w / 2), max(0, abs(y - ky) - h / 2))

    near = min(KEYS, key=away)
    return near if away(near) <= REACH else None


def place(name):
    """The box of a key: (left, top, width, height)."""
    if name in KEYS:
        x, y, w, h = KEYS[name]
    else:
        px, py, across, along = PAD
        dx, dy = {"left": (-1, 0), "right": (1, 0), "up": (0, -1), "down": (0, 1)}[name]
        x, y, w, h = px + dx * across * 0.66, py + dy * along * 0.62, 24, 22
    return x - w / 2, y - h / 2, w, h
