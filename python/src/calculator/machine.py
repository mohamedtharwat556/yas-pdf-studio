"""The calculator itself: its memory, its modes and its menus. Keys go in by `press`, and `view` says what is on the glass."""
from __future__ import annotations

import copy

from calculator import shown, written
from calculator.equations import ALL, inequality, linear, quadratic, cubic, turning
from calculator.grids import Mat, Vct
from calculator.keys import IN_BASE, IN_HEX, KEYS
from calculator.line import copied
from calculator.numbers import CalcError, Num, ONE, ZERO
from calculator.reader import LETTERS, Clock, Reader, holds
from calculator.screens import Answers, Ask, Entry, Formula, Grid, Menu, Notice, Numbered, Spoken
from calculator.shown import Setup
from calculator.stats import DISTRIBUTIONS, KINDS, Data

FIVE = Num.of(5)
MARKS = {"CMPLX": "CMPLX", "STAT": "STAT", "MATRIX": "MAT", "VECTOR": "VCT"}
IN_LINES = ("STAT", "BASE-N", "MATRIX", "VECTOR")  # nothing is written as on paper in these
SIZES = {"1": (3, 3), "2": (3, 2), "3": (3, 1), "4": (2, 3), "5": (2, 2), "6": (2, 1)}
MORE_SIZES = {"1": (1, 3), "2": (1, 2), "3": (1, 1)}


class Machine:
    def __init__(self):
        self.setup, self.mode, self.base, self.clock = Setup(), "COMP", "Dec", Clock()
        self.letters = dict.fromkeys(LETTERS, ZERO)
        self.ans = self.before = ZERO
        self.grids = {}  # MatA, VctA and the rest
        self.data = Data()
        self.shift = self.alpha = self.off = False
        self.waiting = ""  # "sto" or "rcl", until the letter comes
        self.screens = [Entry(self)]

    # ---- what the sums ask for -----------------------------------------------------------------------------

    @property
    def unit(self):
        return self.setup.angle

    @property
    def natural(self):
        return self.setup.display != "LineIO" and self.mode not in IN_LINES

    def tick(self):
        self.clock.tick()

    def grid(self, name):
        if name not in self.grids:
            raise CalcError("Dimension ERROR")
        return self.grids[name]

    def answered(self, value):
        if self.mode == "COMP":
            self.before = self.ans
        self.ans = Num(value.terms, value.value, value.look) if isinstance(value, Num) else value

    # ---- keys ----------------------------------------------------------------------------------------------

    @property
    def screen(self):
        return self.screens[-1]

    def open(self, screen):
        self.screens.append(screen)

    def leave(self, screen):
        if screen in self.screens[1:]:
            del self.screens[self.screens.index(screen):]

    def press(self, key):
        """One of the names in KEYS."""
        if self.off:
            self.off = key != "on"
            return
        if key in ("shift", "alpha"):
            self.shift, self.alpha = key == "shift" and not self.shift, key == "alpha" and not self.alpha
            self.waiting = ""
            return
        plain, shifted, lettered = KEYS[key]
        bare = not self.shift and not self.alpha
        name = (shifted if self.shift else lettered if self.alpha else plain) or plain
        self.shift = self.alpha = False
        if self.waiting:
            what, self.waiting = self.waiting, ""
            if lettered in LETTERS:
                self.screen.keep(what, lettered)
            return
        if bare and self.mode == "BASE-N" and isinstance(self.screen, Entry):
            name = IN_BASE.get(key) or (IN_HEX.get(key) if self.base == "Hex" else None) or name
        if bare and self.mode == "CMPLX" and key == "eng":
            name = "i"
        if name in ("i", "∠") and self.mode != "CMPLX":
            return
        if name == "off":
            self._on()
            self.off = True
        elif name == "on":
            self._on()
        elif name in ("sto", "rcl"):
            self.waiting = name
        elif name in self.MENUS:
            if isinstance(self.screen, (Menu, Numbered, Notice)) and not getattr(self.screen, "first", False):
                self.leave(self.screen)
            self.MENUS[name](self)
        else:
            self.screen.do(name)

    def _on(self):
        if isinstance(self.screens[0], Entry):
            self.screens = self.screens[:1]
            self.screens[0].renew()
        else:
            self.enter(self.mode)

    def type(self, *names):
        """Presses for what a menu gives."""
        for name in names:
            self.screen.do(name)

    # ---- menus ---------------------------------------------------------------------------------------------

    def _typed(self, lines, names):
        """A page whose numbers each type something."""
        return lines, {str(i): (lambda n=n: self.type(n)) for i, n in enumerate(names, 1)}

    def _modes(self):
        def to(*names):
            return {str(i): (lambda n=n: self.enter(n)) for i, n in enumerate(names, 1)}

        self.open(Menu(self, (["1:COMP  2:CMPLX", "3:STAT  4:BASE-N", "5:EQN   6:MATRIX", "7:TABLE 8:VECTOR"],
                              to("COMP", "CMPLX", "STAT", "BASE-N", "EQN", "MATRIX", "TABLE", "VECTOR")),
                       (["1:INEQ  2:VERIF", "3:DIST"], to("INEQ", "VERIF", "DIST"))))

    def _setup(self):
        def put(**what):
            def done():
                was = self.setup.display, self.setup.counts
                for name, value in what.items():
                    setattr(self.setup, name, value)
                first = self.screens[0]
                if self.setup.display != was[0]:
                    if isinstance(first, Entry):
                        self.screens = [first]
                        first.renew()
                    elif self.mode == "TABLE":
                        self.enter("TABLE")
                if self.setup.counts != was[1] and self.mode == "STAT":
                    self.data.lines = []
            return done

        def choose(*lines, **actions):
            return lambda: self.open(Menu(self, ([*lines], {k[1:]: v for k, v in actions.items()})))

        def count(title, kind):
            return lambda: self.open(Menu(self, ([title], {str(i): put(digits=(kind, i)) for i in range(10)})))

        def contrast():
            self.open(Contrast(self))

        self.open(Menu(
            self,
            (["1:MthIO 2:LineIO", "3:Deg   4:Rad", "5:Gra   6:Fix", "7:Sci   8:Norm"], {
                "1": choose("1:MathO 2:LineO", _1=put(display="MathO"), _2=put(display="LineO")), "2": put(display="LineIO"),
                "3": put(angle="deg"), "4": put(angle="rad"), "5": put(angle="gra"),
                "6": count("Fix 0~9?", "Fix"), "7": count("Sci 0~9?", "Sci"),
                "8": choose("Norm 1~2?", _1=put(digits=("Norm", 1)), _2=put(digits=("Norm", 2)))}),
            (["1:ab/c  2:d/c", "3:CMPLX 4:STAT", "5:TABLE 6:Rdec", "7:Disp  8:◂CONT▸"], {
                "1": put(mixed=True), "2": put(mixed=False),
                "3": choose("1:a+b𝐢", "2:r∠θ", _1=put(polar=False), _2=put(polar=True)),
                "4": choose("Frequency?", "1:ON    2:OFF", _1=put(counts=True), _2=put(counts=False)),
                "5": choose("Select Type?", "1:f(x)", "2:f(x),g(x)", _1=put(two=False), _2=put(two=True)),
                "6": choose("Recurring Dec?", "1:ON    2:OFF", _1=put(repeats=True), _2=put(repeats=False)),
                "7": choose("1:Dot", "2:Comma", _1=put(comma=False), _2=put(comma=True)), "8": contrast})))

    def _hyperbolic(self):
        self.open(Menu(self, self._typed(["1:sinh  2:cosh", "3:tanh  4:sinh^-^1", "5:cosh^-^1 6:tanh^-^1"],
                                         ("sinh(", "cosh(", "tanh(", "asinh(", "acosh(", "atanh("))))

    def _units(self):
        self.open(Menu(self, self._typed(["1:°     2:^r", "3:^g"], ("°", "ʳ", "ᵍ"))))

    def _constants(self):
        if self.mode != "BASE-N":
            self.open(Numbered(self, "CONSTANT", "const"))

    def _conversions(self):
        if self.mode not in ("BASE-N", "TABLE"):
            self.open(Numbered(self, "CONVERSION", "conv"))

    def _clearing(self):
        def ask(what, do):
            return lambda: self.open(Notice(self, [what, "", "[=]   :Yes", "[AC]  :Cancel"], do))

        def setup():
            self.setup = Setup()
            self.enter("COMP")

        def memory():
            self.letters = dict.fromkeys(LETTERS, ZERO)
            self.ans = self.before = ZERO
            self.grids = {}

        def everything():
            memory()
            setup()

        self.open(Menu(self, (["Clear?", "1:Setup 2:Memory", "3:All"], {
            "1": ask("Reset Setup?", setup), "2": ask("Clear Memory?", memory), "3": ask("Reset All?", everything)})))

    def _complex(self):
        if self.mode == "CMPLX":
            self.open(Menu(self, self._typed(["1:arg   2:Conjg", "3:▸r∠θ  4:▸a+b𝐢"], ("arg(", "Conjg(", "▸r∠θ", "▸a+bi"))))

    def _logic(self):
        if self.mode == "BASE-N":
            self.open(Menu(self, self._typed(["1:and   2:or", "3:xor   4:xnor", "5:Not   6:Neg"],
                                             ("and", "or", "xor", "xnor", "Not(", "Neg(")),
                           self._typed(["1:d     2:h", "3:b     4:o"], ("d:", "h:", "b:", "o:"))))

    def _relations(self):
        if self.mode == "VERIF":
            self.open(Menu(self, self._typed(["1:=     2:≠", "3:>     4:<", "5:≥     6:≤"], ("=", "≠", ">", "<", "≥", "≤"))))

    MENUS = {"mode": _modes, "setup": _setup, "hyp": _hyperbolic, "drg": _units, "const": _constants, "conv": _conversions,
             "clr": _clearing, "cmplx": _complex, "base": _logic, "verify": _relations}

    # ---- modes ---------------------------------------------------------------------------------------------

    def enter(self, mode):
        self.mode, self.waiting = mode, ""
        if mode != "COMP":
            self.before = ZERO
        if mode == "BASE-N":
            self.base = "Dec"
        if mode == "STAT":
            self.data = Data()
        if not isinstance(self.ans, Num) and mode != "CMPLX":
            self.ans = ZERO
        if mode in ("COMP", "CMPLX", "BASE-N", "VERIF", "STAT", "MATRIX", "VECTOR"):
            self.screens = [Entry(self)]
        start = {"STAT": self._stat_kinds, "EQN": self._equations, "MATRIX": lambda: self._which("Matrix?", self._matrix_size, "Mat"),
                 "VECTOR": lambda: self._which("Vector?", self._vector_size, "Vct"), "TABLE": self._table, "INEQ": self._inequalities,
                 "DIST": self._distributions}.get(mode)
        if start:
            start()

    # ---- statistics ----------------------------------------------------------------------------------------

    def _statistics(self):
        if self.mode == "DIST":
            self._list_menu()
            return
        if self.mode != "STAT":
            return
        editing = isinstance(self.screen, Lines)

        def data():
            if not isinstance(self.screen, Lines):
                self.open(Lines(self))

        if editing:
            def clear():
                self.data.lines = []
                self.screen.r = self.screen.first = 0

            change = Menu(self, (["1:Ins   2:Del-A"], {"1": lambda: self.screen.insert(), "2": clear}))
            self.open(Menu(self, (["1:Type  2:Data", "3:Edit"], {"1": self._stat_kinds, "2": data, "3": lambda: self.open(change)})))
            return
        self.open(Menu(self, (["1:Type  2:Data", "3:Sum   4:Var", f"5:{'Reg  ' if self.data.paired else 'Distr'} 6:MinMax"], {
            "1": self._stat_kinds, "2": data, "3": lambda: self._figures("sum"), "4": lambda: self._figures("var"),
            "5": lambda: self._figures("reg" if self.data.paired else "distr"), "6": lambda: self._figures("ends")})))

    def _stat_kinds(self):
        def to(kind):
            def done():
                if (kind == "1-VAR") == self.data.paired:
                    self.data.lines = []
                self.data.kind = kind
                self.screens = [self.screens[0], Lines(self)]
            return done

        self.open(Menu(self, (["1:1-VAR 2:A+BX", "3:‗+CX^2 4:ln X", "5:e↑X   6:A•B↑X", "7:A•X↑B 8:1/X"],
                              {str(i): to(kind) for i, kind in enumerate(KINDS, 1)})))

    def _figures(self, which):
        pair, square = self.data.paired, self.data.kind == "_+CX"
        lines, names = {
            "sum": (["1:Σx^2   2:Σx", "3:Σy^2   4:Σy", "5:Σxy   6:Σx^3", "7:Σx^2y  8:Σx^4"],
                    ("Σx²", "Σx", "Σy²", "Σy", "Σxy", "Σx³", "Σx²y", "Σx⁴")),
            "var": (["1:n     2:①", "3:σx    4:sx", "5:②     6:σy", "7:sy"], ("n", "x̄", "σx", "sx", "ȳ", "σy", "sy")),
            "ends": (["1:minX  2:maxX", "3:minY  4:maxY"], ("minX", "maxX", "minY", "maxY")) if pair else
                    (["1:minX  2:maxX", "3:Q1    4:med", "5:Q3"], ("minX", "maxX", "Q1", "med", "Q3")),
            "distr": (["1:P(    2:Q(", "3:R(    4:▸t"], ("Pn(", "Qn(", "Rn(", "▸t")),
            "reg": (["1:A     2:B", "3:C     4:③_1", "5:③_2    6:④"], ("A", "B", "C", "x̂₁", "x̂₂", "ŷ")) if square else
                   (["1:A     2:B", "3:r     4:③", "5:④"], ("A", "B", "r", "x̂", "ŷ")),
        }[which]
        if not pair and which in ("sum", "var"):
            lines, names = (lines[:1], names[:2]) if which == "sum" else (lines[:2], names[:4])
        self.open(Menu(self, self._typed(lines, [n if n in ("Pn(", "Qn(", "Rn(", "▸t", "x̂", "ŷ", "x̂₁", "x̂₂") else f"st:{n}" for n in names])))

    # ---- matrices and vectors ------------------------------------------------------------------------------

    def _which(self, title, then, kind):
        self.open(Menu(self, ([title, f"1:{kind}A  2:{kind}B", f"3:{kind}C"],
                              {str(i): (lambda n=f"{kind}{c}": then(n)) for i, c in enumerate("ABC", 1)})))

    def _matrix_size(self, name):
        def to(sizes):
            return {k: (lambda s=s: self._edit_matrix(name, Mat([[ZERO] * s[1] for _ in range(s[0])]))) for k, s in sizes.items()}

        self.open(Menu(self, ([f"{name}(m×n) m×n?", "1:3×3   2:3×2", "3:3×1   4:2×3", "5:2×2   6:2×1"], to(SIZES)),
                       ([f"{name}(m×n) m×n?", "1:1×3   2:1×2", "3:1×1"], to(MORE_SIZES))))

    def _edit_matrix(self, name, new=None):
        if new:
            self.grids[name] = new
        if self.guards(name):
            return
        self.screens = self.screens[:1]
        self.open(Stored(self, name, self.grids[name].rows, fixed=name.endswith("Ans")))

    def _vector_size(self, name):
        self.open(Menu(self, ([f"{name}(m) m?", "1:3     2:2"], {
            "1": lambda: self._edit_vector(name, Vct([ZERO] * 3)), "2": lambda: self._edit_vector(name, Vct([ZERO] * 2))})))

    def _edit_vector(self, name, new=None):
        if new:
            self.grids[name] = new
        if self.guards(name):
            return
        self.screens = self.screens[:1]
        self.open(Stored(self, name, [self.grids[name].parts], fixed=name.endswith("Ans")))

    def guards(self, name):
        """Nothing has been put in it yet."""
        if name in self.grids:
            return False
        self.open(Notice(self, ["Dimension ERROR", "", "[AC]  :Cancel"]))
        return True

    def show_grid(self, value):
        """An answer with many numbers in it."""
        if isinstance(value, Mat):
            self.grids["MatAns"] = value
            self._edit_matrix("MatAns")
        else:
            self.grids["VctAns"] = value
            self._edit_vector("VctAns")

    def _matrices(self):
        if self.mode != "MATRIX":
            return

        def use(name):
            self._typing_screen()
            self.type(name)

        first = {"1": lambda: self._which("Matrix?", self._matrix_size, "Mat"), "2": lambda: self._which("Matrix?", self._edit_matrix, "Mat")}
        for key, name in zip("345678", ("MatA", "MatB", "MatC", "MatAns", "det(", "Trn(")):
            first[key] = lambda n=name: use(n)
        self.open(Menu(self, (["1:Dim   2:Data", "3:MatA  4:MatB", "5:MatC  6:MatAns", "7:det   8:Trn"], first),
                       (["1:Ref   2:Rref"], {"1": lambda: use("Ref("), "2": lambda: use("Rref(")})))

    def _vectors(self):
        if self.mode != "VECTOR":
            return

        def use(name):
            self._typing_screen()
            self.type(name)

        first = {"1": lambda: self._which("Vector?", self._vector_size, "Vct"), "2": lambda: self._which("Vector?", self._edit_vector, "Vct")}
        for key, name in zip("34567", ("VctA", "VctB", "VctC", "VctAns", "•")):
            first[key] = lambda n=name: use(n)
        self.open(Menu(self, (["1:Dim   2:Data", "3:VctA  4:VctB", "5:VctC  6:VctAns", "7:Dot"], first)))

    def _typing_screen(self):
        """Back to the screen for sums, whichever table is over it."""
        self.screens = self.screens[:1]

    # ---- equations -----------------------------------------------------------------------------------------

    def _equations(self):
        def to(kind):
            return lambda: self._coefficients(kind)

        menu = Menu(self, (["1:a_nX+b_nY=c_n", "2:a_nX+b_nY+c_nZ=d_n", "3:aX^2+bX+c=0", "4:aX^3+bX^2+cX+d=0"],
                           {"1": to("two"), "2": to("three"), "3": to("square"), "4": to("cube")}), first=True)
        self.screens = [menu]

    def _coefficients(self, kind):
        high, wide = {"two": (2, 3), "three": (3, 4), "square": (1, 3), "cube": (1, 4)}[kind]
        grid = Coefficients(self, [*"abcd"[:wide]], [[ZERO] * wide for _ in range(high)], numbered=high > 1)
        grid.then = lambda: self._solve(grid, kind)
        self.screens = [grid]

    def _solve(self, grid, kind):
        answers = grid.guarded(lambda: self._roots(grid.cells, kind))
        if isinstance(answers, str):
            self.open(Notice(self, [answers]))
        elif answers:
            self.open(Answers(self, answers))

    @staticmethod
    def _roots(cells, kind):
        if kind in ("two", "three"):
            found = linear(cells)
            # Roots are never written in these answers.
            return found if isinstance(found, str) else [(f"{x}=", v if v.ratio is not None else Num.near(v.value)) for x, v in zip("XYZ", found)]
        found = (quadratic if kind == "square" else cubic)(*cells[0])
        out = [(f"X_{i}=" if len(found) > 1 else "X=", x) for i, x in enumerate(found, 1)]
        if kind == "square":
            word = "Minimum" if cells[0][0].value > 0 else "Maximum"
            out += [(f"{axis}-Value {word}=", v) for axis, v in zip("XY", turning(*cells[0]))]
        return out

    # ---- inequalities --------------------------------------------------------------------------------------

    def _inequalities(self):
        shapes = {"1": "aX^2+bX+c", "2": "aX^3+bX^2+cX+d"}

        def signs(shape):
            def to(sign):
                def done():
                    wide = 3 if shape == shapes["1"] else 4
                    grid = Coefficients(self, [*"abcd"[:wide]], [[ZERO] * wide], numbered=False, right=(f"{shape}{sign}0",))
                    grid.then = lambda: self._where(grid, sign)
                    self.screens = [grid]
                return done

            lines = [f"{i}:{shape}{sign}0" for i, sign in enumerate("><≥≤", 1)]
            return lambda: self.open(Menu(self, (lines, {str(i): to(sign) for i, sign in enumerate("><≥≤", 1)})))

        self.screens = [Menu(self, ([f"{k}:{v}" for k, v in shapes.items()], {k: signs(v) for k, v in shapes.items()}), first=True)]

    def _where(self, grid, sign):
        pieces = grid.guarded(lambda: inequality(grid.cells[0], sign))
        if pieces is None:
            return
        if pieces == ALL or not pieces:
            self.open(Spoken(self, "", [*(ALL if pieces else "No-Solution")]))
            return
        less = "≤" if sign in "≥≤" else "<"
        names, top, row = iter("ABCDEF"), [], []
        for low, high in pieces:
            for out, write in ((top, lambda v: [next(names)]), (row, self._edge)):
                if out:
                    out.append(",")
                if low is high:
                    out += ["X", "=", *write(low)]
                    continue
                out += [*([*write(low), less] if low else []), "X", *([less, *write(high)] if high else [])]
        self.open(Spoken(self, "".join(top), row))

    def _edge(self, value):
        ways = shown.ways(value, self.setup, self.setup.display == "MathO", self.unit)
        return ways.get("exact" if self.setup.display == "MathO" else "decimal") or ways["decimal"]

    # ---- TABLE ---------------------------------------------------------------------------------------------

    def _table(self, first=(), second=()):
        typed = {"f": [*first], "g": [*second]}

        def f_typed(work, row):
            typed["f"] = copied(row)
            if work is None:
                return
            if self.setup.two:
                self.open(Formula(self, "g", typed["g"], lambda w, r: g_typed(work, w, r), after=lambda: None))
            else:
                ask(work, None)

        def g_typed(f, g, row):
            typed["g"] = copied(row)
            self.leave(self.screen)
            ask(f, g)

        def ask(f, g, names=("Start", "End", "Step"), given=()):
            if len(given) == 3:
                self._list(f, g, *given)
                return
            default = (ONE, FIVE, ONE)[len(given)]
            self.open(Ask(self, f"{names[len(given)]}?", default, lambda v: ask(f, g, names, (*given, v))))

        self.screens = [Formula(self, "f", typed["f"], f_typed)]

    def _list(self, f, g, start, end, step):
        base = self.screens[0]

        def work():
            if any(not isinstance(v, Num) for v in (start, end, step)) or step.value <= 0 or end.value < start.value:
                raise CalcError("Argument ERROR")
            count = int((end.value - start.value) / step.value + 1e-9) + 1
            if count > (20 if self.setup.two else 30):
                raise CalcError("Insufficient MEM")
            rows = []
            for i in range(count):
                x = self.letters["X"] = start + step * Num.of(i)
                rows.append([x, *(value(of) for of in (f, g) if of)])
            return rows

        def value(of):
            try:
                out = of(self)
            except CalcError as error:
                if error.kind != "Math ERROR":
                    raise
                return "ERROR"
            return Num(out.terms, out.value, "") if isinstance(out, Num) else "ERROR"

        rows = base.guarded(work)
        if rows:
            grid = Grid(self, ["X", "F(X)", *(["G(X)"] if g else [])], rows, fixed=True, then=lambda: grid.move(1, 0))
            self.open(grid)

    # ---- DIST ----------------------------------------------------------------------------------------------

    def _distributions(self):
        def to(name):
            return lambda: self._distribution(name)

        names = [*DISTRIBUTIONS]
        pages = []
        for part in (names[:4], names[4:]):
            pages.append(([f"{i}:{n}" for i, n in enumerate(part, 1)], {str(i): to(n) for i, n in enumerate(part, 1)}))
        self.screens = [Menu(self, *pages, first=True)]

    def _distribution(self, name):
        asked, listed, of, mark = DISTRIBUTIONS[name]
        if not listed:
            self._parameters(name, asked)
            return
        self.screens = [Menu(self, (["1:List  2:Var"], {"1": lambda: self._sample(name), "2": lambda: self._parameters(name, asked)}), first=True)]

    def _parameters(self, name, asked, given=(), sample=None):
        """Asks for one after the other, and then says what comes out. Over again after that."""
        _, _, of, mark = DISTRIBUTIONS[name]

        def again():
            if sample:
                self.screens = [sample]
            else:
                self._parameters(name, asked)

        if len(given) == len(asked):
            if sample:
                sample.work(of, given)
                self.screens = [sample]
                return
            holder = self.screens[0]

            def out():
                return Num.near(of(*(v.value for v in given)))

            answer = holder.guarded(out)
            if answer is None:
                return
            self.answered(answer)
            self.screens = [Answers(self, [("xInv=" if name == "Inverse Normal" else "p=", answer.dressed("dec"))]), ]
            self.screens[0].after = again
            return
        letter = asked[len(given)]
        default = ONE if letter == "σ" else ZERO
        question = Ask(self, f"{name}:{letter}?" if len(name) < 12 else f"{name}:{letter}", default,
                       lambda v: self._parameters(name, asked, (*given, v), sample), after=again)
        self.screens = [question]

    def _sample(self, name):
        asked, _, _, mark = DISTRIBUTIONS[name]
        grid = Sample(self, mark)
        grid.then = lambda: grid.values and self._parameters(name, asked[1:], (), grid)
        self.screens = [grid]

    def _list_menu(self):
        def change():
            if not isinstance(self.screen, Sample):
                return
            grid = self.screen
            self.open(Menu(self, (["1:Ins   2:Del-A"], {"1": grid.insert, "2": grid.clear})))

        self.open(Menu(self, (["1:Type  2:Edit"], {"1": self._distributions, "2": change})))

    MENUS.update(stat=_statistics, matrix=_matrices, vector=_vectors)

    # ---- for the board -------------------------------------------------------------------------------------

    @property
    def typed(self):
        """The sum that is on the glass, if there is one."""
        screen = self.screen if isinstance(self.screen, (Entry, Formula)) else self.screens[0]
        return screen.line.row if isinstance(screen, (Entry, Formula)) and not screen.error else []

    @property
    def drawable(self):
        """What is typed, if it is a function of X: the row that says what Y is. None if it is not."""
        row = self.typed
        if "=" in row:  # Y = X², whatever stands before the sign
            row = row[row.index("=") + 1:]
        return row if self.mode in ("COMP", "TABLE") and holds(row, "X") else None

    def function(self):
        """The same as a function of numbers, with its angles in radians."""
        work = Reader(copied(self.drawable), "COMP").single()
        memory = copy.copy(self)
        memory.letters, memory.setup, memory.clock = dict(self.letters), copy.copy(self.setup), Clock(20)
        memory.setup.angle = "rad"
        memory.clock.start()

        def at(x):
            memory.letters["X"] = Num.near(x)
            out = work(memory)
            if not isinstance(out, Num):
                raise CalcError()
            return out.value

        return at

    def said(self):
        """What has come out, as rows to be put on the board: the sum and its answer, or the roots, or a matrix. None if nothing has."""
        screen = self.screen
        if isinstance(screen, Answers):
            return [[label[:-1], "=", *screen.row(value)] for label, value in screen.answers]
        if isinstance(screen, Spoken):
            return [screen.row]
        if isinstance(screen, Stored):
            cells = [[shown.ways(x, self.setup, True, self.unit) for x in line] for line in screen.cells]
            return [written.row([screen.name[3:], "="]).beside(written.table([[w.get("exact") or w["decimal"] for w in line] for line in cells]))]
        if not isinstance(screen, Entry) or not screen.result or screen.error:
            return None
        result, typed = screen.result, screen.line.row
        rows = result.rows(self)
        if result.labels:
            return [typed, [result.labels[0][:-1], "=", *rows[0]]]
        if self.mode == "VERIF":
            return [[*typed, " ", "→", " ", *rows[0]]]
        if self.mode == "BASE-N":
            base = {"Dec": "10", "Hex": "16", "Bin": "2", "Oct": "8"}[self.base]
            return [[*typed, "=", *("".join(rows[-1]).lstrip("0") or "0"), *(f"_{c}" for c in base)]]
        if result.value.pair and result.value.pair[0] != "R":
            return [[*typed, " ", "→", " ", *(x for i, r in enumerate(rows) for x in ([",", " "] if i else []) + [*r])]]
        if len(rows) == 2:  # the parts of a complex number, each on its line
            rows = [[*rows[0], *(["+"] if rows[1][0] != "neg" else []), *rows[1]]]
        return [[*typed, "=", *rows[0]]]

    # ---- on the glass --------------------------------------------------------------------------------------

    def view(self):
        view = self.screen.view()
        view.dark, view.contrast = self.off, self.setup.contrast
        setup, screen = self.setup, self.screen
        on = {MARKS.get(self.mode), {"deg": "D", "rad": "R", "gra": "G"}[setup.angle], {"Fix": "FIX", "Sci": "SCI"}.get(setup.digits[0]),
              self.waiting.upper() or None, "S" if self.shift else None, "A" if self.alpha else None,
              "M" if not (isinstance(self.letters["M"], Num) and self.letters["M"].is_zero) else None, "Math" if self.natural else None,
              "▲" if screen.up else None, "▼" if screen.down else None,
              "Disp" if isinstance(screen, Entry) and screen.waiting and screen.result else None}
        view.icons = tuple(sorted(filter(None, on)))
        return view


class Contrast(Notice):
    """How dark the dots are."""

    def __init__(self, m):
        super().__init__(m, ["CONTRAST", "", "LIGHT       DARK", " [◂]        [▸]"])

    def do(self, name):
        if name in ("left", "right"):
            self.m.setup.contrast = max(-3, min(3, self.m.setup.contrast + (1 if name == "right" else -1)))
        elif name == "ac":
            self.m.leave(self)


class Coefficients(Grid):
    """The numbers of an equation. AC puts them all back to nothing."""

    def __init__(self, m, heads, cells, **more):
        super().__init__(m, heads, cells, **more)
        self.after = self.wipe

    def wipe(self):
        self.cells[:] = [[ZERO] * self.wide for _ in self.cells]
        self.r = self.c = 0


class Stored(Grid):
    """A matrix or a vector of the memory. An answer can be looked at, copied, and gone on from, but not typed over."""

    def __init__(self, m, name, cells, fixed):
        super().__init__(m, [], cells, title=name[3:], framed=True, numbered=False, fixed=fixed)
        self.name = name

    def do(self, name):
        if self.fixed and name in ("+", "−", "×", "÷", "⁻¹", "²", "³"):
            self.m.leave(self)
            self.m.screen.clear()
            self.m.type(self.name, name)
        elif name == "ac" and not self.line.row:
            self.m.leave(self)
            self.m.screen.clear()
        else:
            super().do(name)

    def keep(self, what, letter):
        if what == "sto" and letter in "ABC" and not self.line.row:
            m, kind = self.m, self.name[:3]
            m.grids[kind + letter] = Mat(copied(r) for r in self.cells) if kind == "Mat" else Vct(self.cells[0])
            (m._edit_matrix if kind == "Mat" else m._edit_vector)(kind + letter)
        else:
            super().keep(what, letter)


class Lines(Grid):
    """The list of STAT: x, y and how many times."""

    def __init__(self, m):
        paired, counts = m.data.paired, m.setup.counts
        heads = ["X", *(["Y"] if paired else []), *(["FREQ"] if counts else [])]
        self.parts = [0, *([1] if paired else []), *([2] if counts else [])]  # which of the three each column is
        self.most = {1: 40, 2: 20, 3: 26}[len(heads)] if counts else 40
        super().__init__(m, heads, [])

    def move(self, down, across):
        """Off the end of the list and in at the top, which is the way from the last X to the first Y."""
        if down and not 0 <= self.r + down < self.high:
            self.r, down = (0 if down > 0 else self.high - 1), 0
        super().move(down, across)

    @property
    def high(self):
        return min(self.most, len(self.m.data.lines) + 1)

    def get(self, r, c):
        lines = self.m.data.lines
        return lines[r][self.parts[c]] if r < len(lines) else None

    def set(self, r, c, value):
        lines = self.m.data.lines
        if r >= len(lines):
            lines.append([ZERO, ZERO, ONE])
        lines[r][self.parts[c]] = value

    def forward(self):
        super().move(1, 0)

    def delete(self):
        if self.r < len(self.m.data.lines):
            del self.m.data.lines[self.r]
            self.move(0, 0)

    def insert(self):
        if len(self.m.data.lines) < self.most and self.r < len(self.m.data.lines):
            self.m.data.lines.insert(self.r, [ZERO, ZERO, ONE])


class Sample(Grid):
    """The list of x that DIST takes, and beside it what comes out for each."""

    def __init__(self, m, mark):
        self.values, self.found = [], []
        super().__init__(m, ["X", "Ans"], [], right=(mark,))

    high = property(lambda self: min(25, len(self.values) + 1))

    def get(self, r, c):
        held = self.found if c else self.values
        return held[r] if r < len(held) else None

    def set(self, r, c, value):
        if c:
            return
        self.values[r:r + 1] = [value]
        self.found = []

    def do(self, name):
        if self.c and not self.error and name not in ("up", "down", "left", "right", "equals", "ac", "sd", "del"):
            self.c = 0
        super().do(name)

    def forward(self):
        self.move(1, 0)

    def delete(self):
        del self.values[self.r:self.r + 1]
        self.found = []
        self.move(0, 0)

    def insert(self):
        if len(self.values) < 25:
            self.values.insert(self.r, ZERO)
            self.found = []

    def clear(self):
        self.values, self.found, self.r, self.c, self.first = [], [], 0, 0, 0

    def work(self, of, given):
        def one(x):
            try:
                return Num.near(of(x.value, *(v.value for v in given))).dressed("dec")
            except CalcError:
                return "ERROR"

        self.found, self.r, self.c, self.first = [one(x) for x in self.values], 0, 1, 0

