"""What is typed, as it stands on the screen: a row of signs, some of which are boxes with rows of their own inside, like a fraction."""
from __future__ import annotations

# Every box with the places in it that are typed into, in the order ► goes through them.
SLOTS = {"frac": 2, "mixed": 3, "root": 1, "cbrt": 1, "nroot": 2, "pow": 1, "logb": 2, "int": 3, "diff": 2, "sum": 3, "prod": 3,
         "abs": 1, "tenpow": 1, "epow": 1, "recur": 1}
# ▲ and ▼ inside a box: from which place to which.
UP = {"frac": {1: 0}, "mixed": {0: 1, 2: 1}, "nroot": {1: 0}, "int": {0: 2, 1: 2}, "sum": {0: 2, 1: 2}, "prod": {0: 2, 1: 2}}
DOWN = {"frac": {0: 1}, "mixed": {0: 2, 1: 2}, "nroot": {0: 1}, "int": {0: 1, 2: 1}, "sum": {0: 1, 2: 1}, "prod": {0: 1, 2: 1}}
# The same boxes where there is one line only.
FLAT = {"frac": "⌟", "mixed": "⌟", "root": "√(", "cbrt": "³√(", "nroot": "ˣ√(", "pow": "^(", "logb": "log(", "int": "∫(", "diff": "d/dx(",
        "sum": "Σ(", "prod": "Π(", "abs": "Abs(", "tenpow": "10^(", "epow": "e^(", "recur": ""}
RAISED = ("²", "³", "⁻¹", "pow", "^(")  # one of these does not follow another
BETWEEN = ("+", "−", "×", "÷", "÷R", "nPr", "nCr", "∠", "•", ",", ":", "=", "≠", "<", ">", "≤", "≥", "neg", "and", "or", "xor", "xnor")
LONGEST = 99


class Box:
    """A sign with places inside it."""
    __slots__ = ("kind", "slots")

    def __init__(self, kind, *slots):
        self.kind, self.slots = kind, [list(s) for s in slots] or [[] for _ in range(SLOTS[kind])]

    def copy(self):
        return Box(self.kind, *(copied(s) for s in self.slots))

    def __eq__(self, other):
        return isinstance(other, Box) and (self.kind, self.slots) == (other.kind, other.slots)

    def __repr__(self):
        return f"{self.kind}{self.slots}"


def copied(row):
    return [i.copy() if isinstance(i, Box) else i for i in row]


def length(row):
    return sum(1 + sum(length(s) for s in i.slots) if isinstance(i, Box) else 1 for i in row)


def opens(item):
    return isinstance(item, str) and item.endswith("(")


def group_after(row, at):
    """Where what begins at `at` ends: a bracket with all that is in it, or everything up to the next one."""
    if at < len(row) and opens(row[at]):
        deep = 0
        for i in range(at, len(row)):
            deep += opens(row[i]) - (row[i] == ")")
            if not deep:
                return i + 1
        return len(row)
    end = at
    while end < len(row) and not opens(row[end]) and row[end] != ")":
        end += 1
    return end


def group_before(row, at):
    """Where what ends at `at` begins: what would be on top if a line were drawn under it, as in 2√3 over."""
    start = at
    while start:
        item = row[start - 1]
        if item == ")":
            deep, i = 0, start
            while i:
                i -= 1
                deep += (row[i] == ")") - opens(row[i])
                if not deep:
                    break
            if deep:
                break
            start = i
        elif isinstance(item, Box) or item not in BETWEEN and not opens(item):
            start -= 1
        else:
            break
    return start


class Line:
    """A row being typed, and the place in it where the next sign goes."""

    def __init__(self, natural=True, row=None):
        self.natural, self.row = natural, row if row is not None else []
        self.frames = [[self.row, len(self.row)]]  # the rows the cursor is inside of, outermost first, and where in each
        self.slots = []  # through which place of its box each of them after the first was entered
        self.over = self.taking = False  # typing over what is there, and SHIFT INS before a root or a fraction

    @property
    def here(self):
        return self.frames[-1]

    # ---- typing -----------------------------------------------------------------------------------------

    def type(self, name):
        """A sign, or the name of a box."""
        row, at = self.here
        taking, self.taking = self.taking, False
        if length(self.row) >= LONGEST:
            return
        before = row[at - 1] if at else None
        if (name in RAISED) and (before.kind if isinstance(before, Box) else before) in RAISED:
            return
        if name in SLOTS and self.natural:
            self._box(name, taking)
            return
        if name in SLOTS:
            name = FLAT[name]
            if not name:
                return
        if self.over and at < len(row):
            row[at] = name
        else:
            row.insert(at, name)
        self.here[1] += 1

    def _box(self, kind, taking):
        row, at = self.here
        box, slot = Box(kind), 0
        if taking:
            end = group_after(row, at)
            held = row[at:end]
            del row[at:end]
            box.slots[1 if kind in ("nroot", "logb") else 0] = held
        elif kind == "frac" and (start := group_before(row, at)) < at:
            box.slots[0], slot = row[start:at], 1
            del row[start:at]
            at = start
        row.insert(at, box)
        self.here[1] = at
        self._enter(box, slot, 0)

    def _enter(self, box, slot, at):
        self.frames.append([box.slots[slot], at])
        self.slots.append(slot)

    def _leave(self, after):
        self.frames.pop()
        self.slots.pop()
        self.here[1] += after

    def delete(self):
        row, at = self.here
        if not at:
            if len(self.frames) > 1:  # the box goes, and what is in it stays
                self._leave(0)
                row, at = self.here
                held = [i for s in row[at].slots for i in s]
                row[at:at + 1] = held
            elif row and self.over:
                del row[0]
            return
        before = row[at - 1]
        if isinstance(before, Box) and any(before.slots):
            self.here[1] -= 1
            slot = max(i for i, s in enumerate(before.slots) if s)
            self._enter(before, slot, len(before.slots[slot]))
            return
        del row[at - 1]
        self.here[1] -= 1

    # ---- moving -----------------------------------------------------------------------------------------

    def move(self, way):
        """Whether there was somewhere to go."""
        self.taking = False
        return {"left": self._left, "right": self._right, "up": lambda: self._across(UP), "down": lambda: self._across(DOWN)}[way]()

    def _right(self):
        row, at = self.here
        if at < len(row):
            if isinstance(row[at], Box):
                self._enter(row[at], 0, 0)
            else:
                self.here[1] += 1
            return True
        if len(self.frames) == 1:
            if not row:
                return False
            self.here[1] = 0  # off one end and in at the other
            return True
        slot = self.slots[-1] + 1
        self._leave(0)
        box = self.here[0][self.here[1]]
        if slot < len(box.slots):
            self._enter(box, slot, 0)
        else:
            self.here[1] += 1
        return True

    def _left(self):
        row, at = self.here
        if at:
            self.here[1] -= 1
            if isinstance(row[at - 1], Box):
                box = row[at - 1]
                self._enter(box, len(box.slots) - 1, len(box.slots[-1]))
            return True
        if len(self.frames) == 1:
            if not row:
                return False
            self.here[1] = len(row)
            return True
        slot = self.slots[-1] - 1
        self._leave(0)
        if slot >= 0:
            box = self.here[0][self.here[1]]
            self._enter(box, slot, len(box.slots[slot]))
        return True

    def _across(self, ways):
        """Up or down within the nearest box that has somewhere to go."""
        for deep in range(len(self.slots), 0, -1):
            outer = self.frames[deep - 1]
            box = outer[0][outer[1]]
            to = ways.get(box.kind, {}).get(self.slots[deep - 1])
            if to is not None:
                del self.frames[deep:], self.slots[deep - 1:]
                self._enter(box, to, len(box.slots[to]))
                return True
        return False

    def ends(self, start):
        """To one end of the whole line."""
        self.frames, self.slots = [[self.row, 0 if start else len(self.row)]], []

    def go(self, row, at):
        """To a place in one of its rows, wherever that row is."""
        self.frames, self.slots = [[self.row, 0]], []
        for i, slot in _way(self.row, row) or ():
            self.here[1] = i
            self._enter(self.here[0][i], slot, 0)
        self.here[1] = min(at, len(self.here[0]))


def _way(row, wanted):
    """The boxes to go through from one row to another: where each box is, and which of its places."""
    if row is wanted:
        return []
    for i, item in enumerate(row):
        if isinstance(item, Box):
            for s, slot in enumerate(item.slots):
                rest = _way(slot, wanted)
                if rest is not None:
                    return [(i, s), *rest]
    return None
