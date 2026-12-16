"""Strokes, and the ink of one sheet with its undo history.

One binary form serves both the writing surface and the disk. Each stroke is
    id u32 | argb u32 | width f32 | flags u32 | point count u32 | x f32, y f32, ...
little-endian, in sheet points with the origin at the top left.
"""
from __future__ import annotations

import struct
import sys
from array import array
from dataclasses import dataclass

HEAD = struct.Struct("<IIfII")
SHARP = 1  # drawn corner to corner instead of as a curve: recognised shapes
assert sys.byteorder == "little", "array('f') is written as it sits in memory"


@dataclass(slots=True)
class Stroke:
    id: int
    argb: int
    width: float
    points: array  # x, y, x, y ... as 32-bit floats
    sharp: bool = False

    @property
    def pairs(self):
        return list(zip(self.points[::2], self.points[1::2]))

    def turned(self, high):
        """On a sheet this high that was turned to the right."""
        return Stroke(self.id, self.argb, self.width, floats((high - y, x) for x, y in self.pairs), self.sharp)

    def moved(self, way):
        return Stroke(self.id, self.argb, self.width * way.scale, floats(way(*p) for p in self.pairs), self.sharp)


def floats(points) -> array:
    return array("f", (value for point in points for value in point))


def pack(strokes) -> bytes:
    out = bytearray()
    for s in strokes:
        out += HEAD.pack(s.id, s.argb, s.width, SHARP if s.sharp else 0, len(s.points) // 2)
        out += s.points.tobytes()
    return bytes(out)


def unpack(data: bytes) -> list[Stroke]:
    strokes, at = [], 0
    while at < len(data):
        id_, argb, width, flags, count = HEAD.unpack_from(data, at)
        at += HEAD.size
        end = at + count * 8
        if end > len(data):
            raise ValueError("ink ends in the middle of a stroke")
        points = array("f")
        points.frombytes(data[at:end])
        strokes.append(Stroke(id_, argb, width, points, bool(flags & SHARP)))
        at = end
    return strokes


class Ink:
    """Everything a teacher put on one sheet. Lists are never changed in place, so history only keeps references."""

    LIMIT = 200

    def __init__(self, strokes=(), things=()):
        self.strokes, self.things = list(strokes), list(things)
        self._undo, self._redo = [], []

    def _commit(self, strokes=None, things=None):
        self._undo.append((self.strokes, self.things))
        del self._undo[: -self.LIMIT]
        self._redo.clear()
        self.strokes = self.strokes if strokes is None else strokes
        self.things = self.things if things is None else things

    def add(self, *strokes, things=()):
        self._commit([*self.strokes, *strokes], [*self.things, *things])

    def replace(self, pieces: dict[int, list[Stroke]], things: dict = {}):
        """Puts what is left of each stroke, and of each thing, where it was, so nothing changes place in the pile."""
        self._commit([left for s in self.strokes for left in pieces.get(s.id, (s,))],
                     [left for t in self.things for left in things.get(t.id, (t,))])

    def move(self, strokes, things, way):
        strokes, things = set(strokes), set(things)
        self.replace({s.id: [s.moved(way)] for s in self.strokes if s.id in strokes},
                     {t.id: [t.moved(way)] for t in self.things if t.id in things})

    def clear(self):
        if self.strokes or self.things:
            self._commit([], [])

    def undo(self):
        if self._undo:
            self._redo.append((self.strokes, self.things))
            self.strokes, self.things = self._undo.pop()

    def redo(self):
        if self._redo:
            self._undo.append((self.strokes, self.things))
            self.strokes, self.things = self._redo.pop()

    @property
    def can_undo(self):
        return bool(self._undo)

    @property
    def can_redo(self):
        return bool(self._redo)

    @property
    def next_id(self):
        """For strokes made here. Well past the last, because the writing surface counts on from there too."""
        return max((s.id for s in self.strokes), default=0) + 1000
