"""What the glass can be showing: a sum, a menu, a question, a table. Each knows what the keys mean while it is there."""
from __future__ import annotations

from dataclasses import dataclass, field

from calculator import shown
from calculator.dots import WIDE, Layout, Table, View
from calculator.grids import Mat, Vct
from calculator.line import Line, copied
from calculator.numbers import CalcError, Cx, Num, ONE, ZERO
from calculator.reader import BaseReader, LETTERS, Reader, in_base, letters, within
from calculator.slopes import crossing
from calculator.tables import CONSTANTS, CONVERSIONS

KEPT = 25  # sums that ▲ goes back through
# What goes on from the last answer when it is pressed after it. Anything else starts a new sum.
GOES_ON = {"+", "−", "×", "÷", "÷R", "²", "³", "⁻¹", "!", "%", "pow", "nPr", "nCr", "∠", "•", "frac", "°", "ʳ", "ᵍ", "▸t", "▸r∠θ", "▸a+bi",
           "x̂", "ŷ", "x̂₁", "x̂₂", "and", "or", "xor", "xnor", "=", "≠", ">", "<", "≥", "≤"}
NOT_TYPED = {"calc", "solve", "sd", "mix", "eng", "gne", "factor", "m+", "m-", "equals", "decimal", "ac", "del", "ins", "up", "down",
             "left", "right", "Dec", "Hex", "Bin", "Oct", "on", "off", "sto", "rcl"}
IN_BASES = {*"0123456789", "xA", "xB", "xC", "xD", "xE", "xF", "+", "−", "×", "÷", "(", ")", "neg", "Ans", "and", "or", "xor", "xnor",
            "Not(", "Neg(", "d:", "h:", "b:", "o:", *LETTERS}


def beyond(row):
    """How many signs of a row do not go on the glass."""
    return -(-max(0, Layout().row(row).wide - 1 - WIDE) // 6)


class Screen:
    up = down = False  # whether there is more above and below

    def __init__(self, m):
        self.m = m

    def do(self, name):
        """A key was pressed."""

    def keep(self, what, letter):
        """STO or RCL, and then a letter."""

    def view(self) -> View:
        raise NotImplementedError


class Menu(Screen):
    """Lines to choose from with the number keys. `pages` are ([lines], {key: what it does})."""

    def __init__(self, m, *pages, first=False):
        super().__init__(m)
        self.pages, self.at, self.first = pages, 0, first  # `first`: there is nothing under it to go back to

    @property
    def up(self):
        return self.at > 0

    @property
    def down(self):
        return self.at < len(self.pages) - 1

    def do(self, name):
        if name in ("up", "down"):
            self.at = max(0, min(len(self.pages) - 1, self.at + (1 if name == "down" else -1)))
        elif name == "ac" and not self.first:
            self.m.leave(self)
        elif name in self.pages[self.at][1]:
            if not self.first:
                self.m.leave(self)
            self.pages[self.at][1][name]()

    def view(self):
        return View(words=self.pages[self.at][0])


class Numbered(Screen):
    """Two figures for one of forty."""

    def __init__(self, m, title, kind):
        super().__init__(m)
        self.title, self.kind, self.typed = title, kind, ""

    def do(self, name):
        if name == "ac":
            self.m.leave(self)
        elif name == "del":
            self.typed = self.typed[:-1]
        elif len(name) == 1 and name in "0123456789":
            self.typed += name
            if len(self.typed) == 2:
                number, self.typed = int(self.typed), ""
                if number in (CONSTANTS if self.kind == "const" else CONVERSIONS):
                    self.m.leave(self)
                    self.m.screen.do(f"{self.kind}:{number}")

    def view(self):
        return View(words=[self.title, "Number 01~40?", "", f"{'':10}[{self.typed:‗<2}]"])


class Notice(Screen):
    """A few words. `=` does what they ask about, if they ask."""

    def __init__(self, m, words, yes=None):
        super().__init__(m)
        self.words, self.yes = words, yes

    def do(self, name):
        if name in ("ac", "equals"):
            self.m.leave(self)
            if name == "equals" and self.yes:
                self.yes()

    def view(self):
        return View(words=self.words)


class Typing(Screen):
    """Anything with a line to type in. Keeps the error until it is cleared or gone to."""
    natural = False

    def __init__(self, m):
        super().__init__(m)
        self.line, self.error = Line(self.natural), None

    def guarded(self, work):
        """Does it, or keeps what went wrong and gives None."""
        self.m.clock.start()
        try:
            return work()
        except CalcError as error:
            self.error = error
        except RecursionError:
            self.error = CalcError("Stack ERROR")
        return None

    def handled(self, name):
        """The keys that do the same on every line."""
        line = self.line
        if self.error:
            if name == "ac":
                self.error = None
                return False
            if name in ("left", "right"):
                if self.error.at:
                    line.go(*self.error.at)
                self.error = None
            return True
        if name in ("left", "right", "up", "down"):
            if not line.move(name) and not line.natural and name in ("up", "down"):
                line.ends(name == "up")
        elif name == "del":
            line.delete()
        elif name == "ins":
            if line.natural:
                line.taking = not line.taking
            else:
                line.over = not line.over
        elif name in NOT_TYPED:
            return False
        else:
            line.type(name)
        return True

    @property
    def cursor(self):
        row, at = self.line.here
        return row, at, "take" if self.line.taking else "over" if self.line.over else "bar"

    def trouble(self):
        """The screen that says what went wrong."""
        return View(words=[self.error.kind, "", "[AC]  :Cancel", "[◂][▸]:Goto"])

    def value(self):
        """What is typed, worked out on its own."""
        out = Reader(self.line.row, "CMPLX" if self.m.mode == "CMPLX" else "COMP").single()(self.m)
        if not isinstance(out, (Num, Cx)):
            raise CalcError()
        return out


@dataclass
class Result:
    """An answer on the screen, and the way it is being shown."""
    value: object
    natural: bool
    way: str = ""
    tail: list = field(default_factory=list)  # →A or M+ after the sum
    power: int | None = None  # of ENG
    sixty: bool = False  # in degrees, minutes and seconds
    factored: bool = False
    mixed: bool = False
    polar: bool = False
    shift: int = 0
    labels: tuple = ()  # for SOLVE: what stands before each of its rows
    fixed: list | None = None  # rows that do not change, such as TRUE
    again: object = None  # what `=` does, after CALC and SOLVE

    def ways(self, m):
        return shown.ways(self.value, m.setup, self.natural, m.unit, self.mixed, self.polar)

    def rows(self, m):
        if self.fixed is not None:
            return self.fixed
        x, setup = self.value, m.setup
        if m.mode == "BASE-N":
            return [[*m.base], [*in_base(within(x.whole(), m.base), m.base)]]
        if self.factored:
            return [shown.factors(shown.check_whole(x))]
        if x.pair:
            if x.pair[0] == "R":
                return [[*self._one(m, Num(x.terms, x.value)), ",", *"R=", *self._one(m, x.pair[1])]]
            first, a, second, b = x.pair
            parts = [*first, *self._one(m, a)], [*second, *self._one(m, b)]
            return [[*parts[0], ",", *parts[1]]] if self.natural else [*parts]
        if self.power is not None:
            return [shown.engineering(x, self.power, setup)]
        if self.sixty:
            return [shown.degrees(x, setup)]
        ways = self.ways(m)
        row = ways.get(self.way) or ways["decimal"]
        if isinstance(x, Cx) and not self.natural and not self.polar and not x.re.is_zero:
            at = next(i for i, c in enumerate(row) if i and c in ("+", "−"))
            return [row[:at], [*(["neg"] if row[at] == "−" else []), *row[at + 1:]]]  # the two parts on lines of their own
        return [row]

    def _one(self, m, x):
        ways = shown.ways(x, m.setup, self.natural, m.unit, self.mixed)
        return ways.get("exact" if self.way != "decimal" else "decimal") or ways["decimal"]


class Entry(Typing):
    """The screen for sums, in every mode that has one."""

    def __init__(self, m):
        self.natural = m.natural
        super().__init__(m)
        self.result, self.kept, self.at, self.waiting = None, [], 0, []

    @property
    def up(self):
        return self.at > 0

    @property
    def down(self):
        return self.at < len(self.kept) - 1

    def clear(self):
        """AC."""
        self.line, self.result, self.error, self.waiting, self.at = Line(self.natural), None, None, [], len(self.kept)

    def renew(self):
        """ON, and whenever the mode or the way of writing changes."""
        self.natural, self.kept = self.m.natural, []
        self.clear()

    # ---- keys --------------------------------------------------------------------------------------------

    def do(self, name):
        m = self.m
        if self.error:
            if not self.handled(name):
                self.clear()
        elif name == "ac":
            self.clear()
        elif name in ("equals", "decimal"):
            if self.result and self.result.again and not self.waiting:
                self.result.again()
            else:
                self.work(name == "decimal")
        elif name in ("calc", "solve"):
            if m.mode == "COMP" or m.mode == "CMPLX" and name == "calc":
                self.guarded(self.ask_letters if name == "calc" else self.solve)
        elif name in ("Dec", "Hex", "Bin", "Oct"):
            m.base = name
            if self.result and self.guarded(lambda: self.result.rows(m)) is None:
                self.result = None
        elif name in ("m+", "m-"):
            self._remember(name)
        elif name in ("up", "down") and (self.result or not self.line.row):
            self._replay(-1 if name == "up" else 1)
        elif self.result:
            self._after(name)
        elif name in ("eng", "gne"):
            if self.line.row:
                self.work()
                if self.result:
                    self._after(name)
        elif m.mode != "BASE-N" or name in IN_BASES or name in NOT_TYPED:
            self.handled(name)

    def _after(self, name):
        """With an answer on the screen."""
        result, x, m = self.result, self.result.value, self.m
        steady = result.fixed is not None or m.mode == "BASE-N"
        plain = isinstance(x, Num) and not x.pair and not steady
        if name in ("left", "right"):
            if name == "right" and result.shift < max(map(beyond, result.rows(m))) or name == "left" and result.shift:
                result.shift += 1 if name == "right" else -1
            else:
                self._edit(name == "right")
        elif name == "del":
            self._edit(False)
            self.line.delete()
        elif name == "sd":
            self._other_way()
        elif name == "mix":
            if plain and "exact" in result.ways(m):
                result.mixed = not result.mixed if result.way == "exact" else result.mixed
                result.way, result.power, result.sixty = "exact", None, False
        elif name in ("eng", "gne"):
            if plain:
                three, usual = shown.first_power(x, m.setup)
                if result.power is None:
                    result.power = three if name == "eng" else (0 if usual else three) + 3
                else:
                    result.power += -3 if name == "eng" else 3
                result.factored = result.sixty = False
        elif name == "dms":
            if plain:
                result.sixty = not result.sixty and not result.factored
                result.power, result.factored, result.way = None, False, "decimal"
        elif name == "factor":
            if result.factored:
                result.factored = False
            elif m.mode == "COMP" and plain and self.guarded(lambda: shown.check_whole(x)) is not None:
                result.factored, result.power, result.sixty = True, None, False
        elif name not in NOT_TYPED and (m.mode != "BASE-N" or name in IN_BASES):
            self.clear()
            if name in GOES_ON or name.startswith("conv:"):
                self.line.type("Ans")
            self.line.type(name)

    def _other_way(self):
        """S⇔D."""
        result, x = self.result, self.result.value
        if result.fixed is not None or self.m.mode == "BASE-N" or x.pair and x.pair[0] == "R":
            return
        result.shift = 0
        if result.power is not None or result.sixty or result.factored:
            result.power, result.sixty, result.factored, result.way = None, False, False, "decimal"
            return
        ways = ["exact", "decimal"] if x.pair else [*result.ways(self.m)]
        at = ways.index(result.way) if result.way in ways else len(ways) - 1
        result.way = ways[(at + 1) % len(ways)]

    def _edit(self, at_start):
        self.result, self.waiting, self.at = None, [], len(self.kept)
        self.line.ends(at_start)

    def _replay(self, by):
        if not 0 <= self.at + by < len(self.kept):
            return
        self.at += by
        row, self.result = self.kept[self.at]
        self.line, self.waiting = Line(self.natural, copied(row)), []

    # ---- working out -------------------------------------------------------------------------------------

    def read(self):
        row = self.line.row
        return (BaseReader(row, self.m.base) if self.m.mode == "BASE-N" else Reader(row, self.m.mode)).read()

    def work(self, as_decimal=False, again=None):
        """`=`: the next sum of those between the colons."""
        if not self.waiting:
            if not self.line.row:
                return
            self.waiting = self.guarded(self.read) or []
            if self.error:
                return
        one = self.waiting.pop(0)
        value = self.guarded(lambda: self._value(one))
        if self.error:
            self.waiting = []
            return
        self._settle(one, value, as_decimal, again)

    def _value(self, one):
        m = self.m
        if one.relations:
            sides = [s(m) for s in one.sides]
            return all(_holds(a, sign, b) for a, sign, b in zip(sides, one.relations, sides[1:]))
        if m.mode == "VERIF":
            return one.sides[0](m)
        out = one.work(m)
        return Num.of(out) if isinstance(out, int) else out

    def _settle(self, one, value, as_decimal, again):
        m = self.m
        if isinstance(value, (Mat, Vct)):
            m.show_grid(value)
            return
        if isinstance(value, bool):
            result, value = Result(None, self.natural, fixed=[["TRUE" if value else "FALSE"]]), ONE if value else ZERO
        else:
            measured = any(isinstance(i, str) and i.startswith(("const:", "conv:")) for i in one.row)
            result = self._written(value, as_decimal or measured)  # 1.97 inches are never 250/127
            if one.form:
                result.polar = one.form == "▸r∠θ"
        m.answered(value)
        result.again = again
        self._keep(result)

    def _written(self, value, as_decimal):
        """The way an answer is first written."""
        setup, look = self.m.setup, value.look
        on_paper = self.natural and setup.display == "MathO"
        result = Result(value, on_paper, "decimal", mixed=setup.mixed, polar=setup.polar)
        if self.m.mode == "BASE-N":
            return result
        if value.pair:
            result.way = "decimal" if as_decimal or not on_paper else "exact"
            return result
        result.sixty = look == "dms"
        if not as_decimal and (on_paper or look == "frac") and "exact" in result.ways(self.m):
            result.way = "exact"
        return result

    def _keep(self, result):
        self.result = result
        self.kept = [*self.kept, (copied(self.line.row), result)][-KEPT:]
        self.at = len(self.kept) - 1

    def _ready(self):
        """The answer there is, worked out first if it has not been. For STO and M+."""
        if self.result is None:
            self.work()
        return self.result.value if self.result and not (self.result.fixed is not None and self.result.value is None) else None

    def keep(self, what, letter):
        m = self.m
        if self.error:
            return
        if what == "rcl":
            self.clear()
            self.line.type(letter)
            self.work()
            return
        fresh = self.result is not None
        value = self._ready()
        if value is not None and not self.error:
            m.letters[letter] = value if isinstance(value, Cx) else Num(value.terms, value.value, value.look)
            self._tail(["→", letter], fresh)

    def _remember(self, name):
        fresh = self.result is not None
        value = self._ready()
        if value is None or self.error:
            return
        memory = self.guarded(lambda: self.m.letters["M"] + (value if name == "m+" else -value))
        if memory is not None:
            self.m.letters["M"] = memory
            self._tail(["M+" if name == "m+" else "M−"], fresh)

    def _tail(self, tail, fresh):
        if fresh:
            self.line = Line(self.natural, ["Ans"])
        self.result.tail = tail

    # ---- CALC and SOLVE ----------------------------------------------------------------------------------

    def ask_letters(self):
        """CALC: a value for each letter, and then the answer. Over again for as long as `=` is pressed."""
        if not self.line.row:
            return
        names = []
        for one in self.read():
            row = one.row[one.row.index("=") + 1:] if one.left else one.row
            names += [x for x in letters(row) if x not in names]

        def answer():
            self.result, self.waiting = None, []
            self.work(again=again)

        def again():
            self.guarded(self.ask_letters)

        self.waiting = []
        self._ask([(f"{x}?", x) for x in names], answer)

    def _ask(self, questions, then):
        m = self.m

        def following(left):
            if not left:
                then()
                return
            (title, letter), *rest = left

            def answered(value):
                m.letters[letter] = value
                following(rest)

            m.open(Ask(m, title, m.letters[letter], answered))

        following(questions)

    def solve(self):
        if not self.line.row:
            return
        m, (one, *more) = self.m, self.read()
        if more:
            raise CalcError("Syntax ERROR")
        equation, wanted = letters(one.row[:-2] if one.wanted else one.row), one.wanted or "X"
        if wanted not in equation:
            raise CalcError("Variable ERROR")
        left, right = one.left or one.work, one.work if one.left else lambda m: ZERO

        def gap(x):
            m.tick()
            m.letters[wanted] = Num.near(x)
            a, b = left(m), right(m)
            if not isinstance(a, Num) or not isinstance(b, Num):
                raise CalcError()
            return a.value - b.value

        def find():
            start = m.letters[wanted]
            try:
                found = crossing(gap, start.value)
            except CalcError:
                m.letters[wanted] = start
                raise
            for count in (12, 10):  # 2 rather than 1.999999999999, when 2 itself does it
                neat = float(f"{found:.{count - 1}e}")
                if abs(gap(neat)) <= abs(gap(found)):
                    found = neat
            return Num.near(found), Num.near(gap(found))

        def answer():
            self.result = None
            found = self.guarded(find)
            if found is None:
                return
            m.answered(found[0])
            m.letters[wanted] = found[0]
            self._keep(Result(found[0], False, "decimal", labels=(f"{wanted}=", "L−R="), fixed=[shown.decimal(x, m.setup) for x in found],
                              again=lambda: self.guarded(self.solve)))

        self.waiting = []
        self._ask([*((f"{x}?", x) for x in equation if x != wanted), (f"Solve for {wanted}", wanted)], answer)

    # ---- on the glass ------------------------------------------------------------------------------------

    def view(self):
        m, result = self.m, self.result
        if self.error:
            return self.trouble()
        if result:
            return View(typed=[*self.line.row, *result.tail], answers=result.rows(m), labels=result.labels, shift=result.shift)
        out = View(typed=self.line.row, cursor=self.cursor)
        if m.mode == "BASE-N":
            out.answers = [[*m.base], [*in_base(0, m.base)]]
        elif m.mode == "VERIF" and not self.line.row:
            out.answers = [[*"TRUE/FALSE"]]
        elif not self.natural:
            out.answers = [["0"]]
        return out


def _holds(a, sign, b):
    gap = a - b
    if isinstance(gap, Cx):
        if sign not in "=≠":
            raise CalcError()
        same = False
    elif not isinstance(gap, Num):
        raise CalcError()
    else:
        same = gap.is_zero or gap.terms is None and abs(gap.value) <= 1e-13 * max(abs(a.value), abs(b.value))
    if sign in "=≠":
        return same == (sign == "=")
    return same and sign in "≥≤" or not same and (gap.value > 0) == (sign in ">≥")


class Ask(Typing):
    """A question with one number for an answer. `=` on its own keeps the number that is there."""

    def __init__(self, m, title, value, then, after=None):
        super().__init__(m)
        self.title, self.kept, self.then, self.after = title, value, then, after

    def do(self, name):
        if self.error:
            if not self.handled(name):
                self.line = Line(False)
        elif name == "equals":
            value = self.guarded(self.value) if self.line.row else self.kept
            if value is not None:
                self.m.leave(self)
                self.then(value)
        elif name == "ac":
            self.m.leave(self)
            if self.after:
                self.after()
        elif self.line.row or name not in ("left", "right", "up", "down", "del"):
            self.handled(name)

    def keep(self, what, letter):
        if what == "rcl" and not self.error:
            self.handled(letter)

    def view(self):
        if self.error:
            return self.trouble()
        out = View(typed=[self.title])
        if self.line.row:
            out.below, out.cursor = self.line.row, self.cursor
        else:
            ways = shown.ways(self.kept, self.m.setup, False, self.m.unit)
            out.answers = [ways["exact" if self.kept.look == "frac" and "exact" in ways else "decimal"]]
        return out


class Grid(Typing):
    """A table of numbers to fill in, or only to look at."""

    def __init__(self, m, heads, cells, title="", framed=False, numbered=True, fixed=False, then=None, after=None, right=()):
        super().__init__(m)
        self.heads, self.cells, self.title, self.right = heads, cells, title, right  # cells: rows of Nums, None where nothing is yet
        self.framed, self.numbered, self.fixed, self.then, self.after = framed, numbered, fixed, then, after
        self.r = self.c = self.first = 0
        self.plain = False  # the number shown in figures though it is a fraction

    def get(self, r, c):
        return self.cells[r][c]

    def set(self, r, c, value):
        self.cells[r][c] = value

    @property
    def high(self):
        return len(self.cells)

    @property
    def wide(self):
        return len(self.heads) or len(self.cells[0])

    def delete(self):
        """DEL with nothing typed."""

    def do(self, name):
        typed = bool(self.line.row)
        if self.error:
            if not self.handled(name):
                self.line = Line(False)
        elif name in ("equals", "decimal"):
            if typed:
                self._take()
            elif self.then:
                self.then()
            else:
                self.forward()
        elif name == "ac":
            if typed:
                self.line = Line(False)
            else:
                (self.after or (lambda: self.m.leave(self)))()
        elif not typed and name in ("up", "down", "left", "right"):
            self.move(*{"up": (-1, 0), "down": (1, 0), "left": (0, -1), "right": (0, 1)}[name])
        elif not typed and name == "del":
            self.delete()
        elif not typed and name == "sd":
            self.plain = not self.plain
        elif not self.fixed and name not in (":", "=", "÷R", "Pol(", "Rec("):
            self.handled(name)

    def _take(self):
        """What is typed goes into the cell."""
        def put():
            value = self.value()
            if not isinstance(value, Num):
                raise CalcError()
            self.set(self.r, self.c, value)
            return True

        if self.guarded(put):
            self.line = Line(False)
            self.forward()

    def keep(self, what, letter):
        if what == "rcl" and not self.fixed and not self.error:
            self.handled(letter)

    def move(self, down, across):
        self.r, self.c = max(0, min(self.high - 1, self.r + down)), max(0, min(self.wide - 1, self.c + across))
        self.first = max(min(self.first, self.r), self.r - 2)
        self.plain = False

    def forward(self):
        if self.c < self.wide - 1:
            self.move(0, 1)
        elif self.r < self.high - 1:
            self.move(1, -self.wide)

    @property
    def up(self):
        return self.first > 0

    @property
    def down(self):
        return self.first + 3 < self.high

    def view(self):
        if self.error:
            return self.trouble()
        setup, room = self.m.setup, 5 if self.wide > 3 else 6

        def text(x):
            return "" if x is None else x if isinstance(x, str) else shown.cell(x, setup, room)

        cells = [[text(self.get(r, c)) for c in range(self.wide)] for r in range(self.high)]
        out = View(table=Table(self.heads, cells, (self.r, self.c), self.first, self.title, self.numbered, self.framed, self.right))
        here = self.get(self.r, self.c)
        if self.line.row:
            out.below, out.cursor = self.line.row, self.cursor
        elif isinstance(here, str):
            out.answers = [[*here]]
        elif here is not None:
            ways = shown.ways(here, setup, False, self.m.unit)
            out.answers = [ways["exact" if "exact" in ways and here.look != "dec" and not self.plain else "decimal"]]
        return out


class Answers(Screen):
    """One answer after another, each with its name: the roots of an equation."""

    def __init__(self, m, answers, after=None):
        super().__init__(m)
        self.answers, self.after, self.at, self.way, self.shift = answers, after, 0, "", 0

    @property
    def up(self):
        return self.at > 0

    @property
    def down(self):
        return self.at < len(self.answers) - 1

    def _ways(self, value=None):
        value = value or self.answers[self.at][1]
        natural = self.m.setup.display == "MathO"
        ways = {k: w for k, w in shown.ways(value, self.m.setup, natural, self.m.unit).items() if k != "repeats"}
        return {"decimal": ways["decimal"], **ways} if getattr(value, "look", "") == "dec" else ways

    def _row(self):
        ways = self._ways()
        return ways.get(self.way) or next(iter(ways.values()))

    def row(self, value):
        """One of the answers as it is first shown."""
        return next(iter(self._ways(value).values()))

    def do(self, name):
        if name == "ac" or name == "equals" and not self.down:
            self.m.leave(self)
            if self.after:
                self.after()
        elif name in ("equals", "down", "up"):
            self.at = max(0, min(len(self.answers) - 1, self.at + (-1 if name == "up" else 1)))
            self.way, self.shift = "", 0
        elif name == "sd":
            ways = [*self._ways()]
            self.way, self.shift = ways[(ways.index(self.way or ways[0]) + 1) % len(ways)], 0
        elif name in ("left", "right"):
            self.shift = max(0, min(beyond(self._row()), self.shift + (1 if name == "right" else -1)))

    def keep(self, what, letter):
        value = self.answers[self.at][1]
        if what == "sto" and isinstance(value, Num):
            self.m.letters[letter] = value

    def view(self):
        return View(typed=[self.answers[self.at][0]], answers=[self._row()], shift=self.shift)


class Spoken(Screen):
    """A row with another over it, to be read and left: the answer of an inequality."""

    def __init__(self, m, top, row, after=None):
        super().__init__(m)
        self.top, self.row, self.after, self.shift = top, row, after, 0

    def do(self, name):
        if name in ("ac", "equals"):
            self.m.leave(self)
            if self.after:
                self.after()
        elif name in ("left", "right"):
            self.shift = max(0, min(beyond(self.row), self.shift + (1 if name == "right" else -1)))

    def view(self):
        return View(typed=[self.top], answers=[self.row], shift=self.shift)


class Formula(Typing):
    """f(X)= of TABLE."""

    def __init__(self, m, name, row, then, after=None):
        self.natural = m.natural
        super().__init__(m)
        self.name, self.then, self.after = name, then, after
        self.line = Line(self.natural, copied(row))

    def do(self, name):
        if self.error:
            if not self.handled(name):
                self.line = Line(self.natural)
        elif name == "equals":
            work = None
            if self.line.row:
                work = self.guarded(Reader(self.line.row, "COMP").single)
            if not self.error:
                self.then(work, self.line.row)
        elif name == "ac":
            if not self.line.row and self.after:
                self.m.leave(self)
                self.after()
            self.line = Line(self.natural)
        elif name not in (":", "=", "÷R", "Pol(", "Rec("):
            self.handled(name)

    def keep(self, what, letter):
        if what == "rcl" and not self.error:
            self.handled(letter)

    def view(self):
        return self.trouble() if self.error else View(label=f"{self.name}(X)=", typed=self.line.row, cursor=self.cursor)
