"""What is put on a sheet rather than written on it: typed words, and pictures."""
from __future__ import annotations

from dataclasses import dataclass, replace


@dataclass(frozen=True, slots=True)
class Thing:
    id: str
    box: tuple  # x, y, width, height
    text: str = ""
    argb: int = 0xFF111111
    size: float = 24  # height of the letters
    picture: str = ""  # the name its picture is kept under

    def moved(self, way: Way):
        x, y, w, h = self.box
        return replace(self, box=(*way(x, y), w * way.scale, h * way.scale), size=self.size * way.scale)

    def turned(self, high):
        """On a sheet this high that was turned to the right. Words and pictures stay upright, about the same middle."""
        x, y, w, h = self.box
        return replace(self, box=(high - y - (h + w) / 2, x + (w - h) / 2, w, h))

    def state(self):
        return [self.id, *self.box, self.text, self.argb, self.size, self.picture]

    @classmethod
    def load(cls, state):
        id_, x, y, w, h, text, argb, size, picture = state
        return cls(id_, (x, y, w, h), text, argb, size, picture)


@dataclass(frozen=True, slots=True)
class Way:
    """How a selection was dragged: made `scale` times larger, then shifted."""
    dx: float
    dy: float
    scale: float = 1

    def __call__(self, x, y):
        return x * self.scale + self.dx, y * self.scale + self.dy
