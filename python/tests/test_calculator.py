"""Presses the calculator's keys as its manual says, and reads the glass. Run: python tests/test_calculator.py

In a flow, keys stand with spaces between them, `s` before a key is SHIFT and `a` is ALPHA. 12 is the keys 1 and 2."""
import io
import math
import random
import sys
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from calculator import body  # noqa: E402
from calculator.dots import dots_of, look, paint  # noqa: E402
from calculator.keys import KEYS  # noqa: E402
from calculator.machine import Machine  # noqa: E402
from calculator.reader import Clock  # noqa: E402
from calculator.shown import flat  # noqa: E402
from calculator.written import picture  # noqa: E402

SHORT = {"-": "−", "*": "×", "/": "÷", "E": "×10", ">": "right", "<": "left", "^": "up", "v": "down",
         "A": "neg", "B": "dms", "X": ")", "Y": "sd"}  # the letters by the keys they are on


def press(machine, flow):
    for word in flow.split():
        if len(word) > 1 and word[0] in "sa" and word not in KEYS and (word[1:] in KEYS or word[1:] in SHORT):
            machine.press("shift" if word[0] == "s" else "alpha")
            word = word[1:]
        for key in [word] if word in KEYS or word in SHORT else word:
            machine.press(SHORT.get(key, key))
    return machine


def rows(view):
    """The answers on the glass as plain text."""
    return [(view.labels[i] if view.labels else "") + flat(r) for i, r in enumerate(view.answers)]


def glass(machine):
    view = machine.view()
    dots_of(view)
    if view.dark:
        return "off"
    return "; ".join(rows(view)) if view.answers else (view.words or [""])[0]


def after(flow, machine=None):
    return glass(press(machine or Machine(), flow))


class ManualTest(unittest.TestCase):
    """What the manual of the real one says comes out."""

    def check(self, flows):
        for flow, want in flows.items():
            with self.subTest(flow):
                self.assertEqual(after(flow), want)

    def steps(self, *steps):
        machine = Machine()
        for flow, want in steps:
            with self.subTest(flow):
                self.assertEqual(after(flow, machine), want)
        return machine

    def test_sums(self):
        self.check({
            "2 frac 3 > + 1 frac 2 =": "7/6", "4 − sfrac 3 > 1 v 2 =": "1/2", "frac 2 v 3 > + frac 1 v 2 = ssd": "1 1/6",
            "4 × sin 30 ) × ( 30 + 10 × 3 ) =": "120", "frac 2 + root 2 v 1 + root 2 =": "√(2)", "sE ÷ 6 = sd": "0.5235987756",
            "( root 2 > + 2 ) × root 3 =": "√(6)+2√(3)", "( root 2 > + 2 ) × root 3 = sd": "5.913591358", "150 × 20 s( =": "30",
            "660 ÷ 880 s( =": "75", "2 dms 20 dms 30 dms + 0 dms 39 dms 30 dms =": "3°0'0\"", "2 dms 15 dms 18 dms = dms": "2.255",
            "5 afrac 2 =": "2,R=1", "10 + 17 afrac 6 =": "12", "neg 5 afrac 2 =": "-5/2", "1 . aroot 021 > + 2 . aroot 312 = sd": "3.[3]",
            "1014 = sdms": "2×3×13^(2)", "4104676 = sdms": "2^(2)×(1026169)", "2 × ( 3 + 4 =": "14", "neg 2 square =": "-4",
            "0 . 1 + 0 . 2 = sd": "0.3", "1 ÷ 7 s=": "0.1428571429", "root 999 > × 99 =": "3129.089165", "2 pow 100 =": "1.2676506×10^(30)",
        })

    def test_powers_of_ten(self):
        self.steps(("1234 = eng", "1.234×10^(3)"), ("eng", "1234×10^(0)"))
        self.steps(("123 = seng", "0.123×10^(3)"), ("seng", "0.000123×10^(6)"))

    def test_functions(self):
        self.check({
            "log 2 s) 16 ) =": "4", "logb 2 > 16 =": "4", "logb 2 > 4 ssquare =": "6", "logb 2 > 4 > ssquare =": "8", "log 1000 ) =": "3",
            "ln 90 ) =": "4.49980967", "spow 5 > 32 =": "2", "sroot 5 > + sroot neg 27 =": "-1.290024053", "1 E 3 =": "1000",
            "( 3 inverse − 4 inverse ) inverse =": "12", "sin 30 ) =": "1/2", "ssin 0 . 5 ) =": "30", "hyp 1 1 ) =": "1.175201194",
            "hyp 5 1 ) =": "0", "smode 4 ( sE ÷ 2 ) sans 1 = smode 3 ( sE ÷ 2 ) sans 2 =": "90", "50 sans 3 =": "45",
            "s+ root 2 > s) root 2 > ) =": "r=2,θ=45", "s− root 2 > s) 45 ) =": "X=1,Y=1", "( 5 + 3 ) sinverse =": "40320",
            "shyp 2 − 7 > × 2 =": "10", "10 s× 4 =": "5040", "10 s÷ 4 =": "210", "a× 28 s) 35 ) =": "7", "a÷ 9 s) 15 ) =": "45",
            "a+ neg 3 . 5 ) =": "-3", "a− neg 3 . 5 ) =": "-4", "smode 6 3 10 ÷ 3 × 3 =": "10.000", "smode 6 3 s0 10 ÷ 3 ) × 3 = sd": "9.999",
        })

    def test_calculus(self):
        self.check({
            "smode 4 int ln aX ) > 1 > a×10 =": "1", "smode 2 int 1 ÷ aX square s) 1 s) 5 ) =": "0.8",
            "smode 4 int ( sin aX ) + cos aX ) ) square > 0 ^ s×10 =": "π", "smode 4 sint sin aX ) > frac s×10 v 2 =": "0",
            "sint 3 aX square − 5 aX + 2 > 2 =": "7", "slogb aX + 1 > 1 > 5 =": "20", "alogb aX + 1 > 1 > 5 =": "720",
        })

    def test_memory(self):
        machine = self.steps(("3 + 5 srcl A", "8"), ("aA × 10 =", "80"), ("rcl A", "8"), ("0 srcl A", "0"),
                             ("10 × 5 m+", "50"), ("10 + 5 sm+", "15"), ("rcl m+", "35"))
        self.assertIn("M", machine.view().icons)
        self.steps(("1 = 1 = ans + aans =", "2"), ("=", "3"), ("=", "5"))
        self.assertEqual(after("5 m+ s9 2 = rcl m+"), "0")

    def test_calc_and_solve(self):
        self.steps(("3 aA + aB calc 5 = 10 =", "25"), ("= 7 = 20 =", "41"))
        self.steps(("aY acalc aA aX square + aB scalc 0 = 1 = neg 2 = 1 =", "X=1.414213562; L−R=0"))
        self.steps(("aY acalc aX square − aX + 1 scalc 3 = 1 =", "X=2; L−R=0"), ("= 7 = =", "X=3; L−R=0"), ("= 13 = =", "X=4; L−R=0"))
        self.assertEqual(after("aX square + 1 scalc ="), "Can't Solve")
        self.assertEqual(after("2 aY scalc"), "Variable ERROR")

    def test_complex(self):
        self.check({"mode 2 " + k: v for k, v in {
            "( 2 + 6 eng ) ÷ ( 2 eng ) =": "3−i", "2 sneg 45 =": "√(2)+√(2)i", "( 1 − eng ) inverse =": "1/2+1/2i", "s2 2 2 + 3 eng ) =": "2−3i",
            "shyp 1 + eng =": "√(2)", "s2 1 1 + eng ) =": "45", "root 2 > + root 2 > eng s2 3 =": "2∠45", "aA + aB eng s2 3 calc root 3 ) = 1 =": "2∠30",
        }.items()})

    def test_statistics(self):
        self.steps(("smode v 4 1 mode 3 1 1 = 2 = 3 = 4 = 5 = v > 1 = 2 = 3 = 2 = ac s1 4 2 =", "3"), ("s1 4 3 =", "1.154700538"))
        self.steps(("mode 3 2 170 = 173 = 179 = v > 66 = 68 = 75 = ac s1 5 2 =", "1.023809524"), ("180 s1 5 5 =", "75.80952381"))
        self.steps(("smode 6 3 mode 3 2 20 = 110 = 200 = 290 = v > 3150 = 7310 = 8800 = 9310 = ac s1 5 3 =", "0.923"), ("s1 1 4 ac s1 5 3 =", "0.998"),
                   ("s1 5 1 =", "-3857.984"), ("s1 5 2 =", "2357.532"), ("neg 130 s1 5 4 =", "4.861"))
        self.steps(("smode v 4 1 smode 6 3 mode 3 1 0 = 1 = 2 = 3 = 4 = 5 = 6 = 7 = 9 = 10 = v > 1 = 2 = 1 = 2 = 2 = 2 = 3 = 4 = 2 = 1 = ac 3 s1 5 4 =",
                    "-0.762"), ("s1 5 1 ans ) =", "0.223"))

    def test_bases(self):
        self.check({"mode 4 " + k: v for k, v in {
            "log 11 + 1 =": "Bin; 0000000000000100", "pow 1 tan + 1 =": "Hex; 00000020", "ln 7 + 1 =": "Oct; 00000000010", "15 × 37 = pow": "Hex; 0000022B",
            "s3 v 1 10 + s3 v 2 10 + s3 v 3 10 + s3 v 4 10 =": "Dec; 36", "log 1010 s3 1 1100 =": "Bin; 0000000000001000",
            "log 1011 s3 2 11010 =": "Bin; 0000000000011011", "log 1010 s3 3 1100 =": "Bin; 0000000000000110",
            "log 1111 s3 4 101 =": "Bin; 1111111111110101", "log s3 5 1010 ) =": "Bin; 1111111111110101", "log s3 6 101101 ) =": "Bin; 1111111111010011",
        }.items()})

    def test_equations(self):
        self.steps(("mode 5 1 1 = 2 = 3 = 2 = 3 = 4 = =", "-1"), ("=", "2"))
        self.steps(("mode 5 2 1 = neg 1 = 1 = 2 = 1 = 1 = neg 1 = 0 = neg 1 = 1 = 1 = 4 = =", "1"), ("=", "2"), ("=", "3"))
        self.steps(("mode 5 3 2 = neg 3 = neg 6 = =", "(3+√(57))/4"), ("=", "(3−√(57))/4"), ("=", "3/4"), ("=", "-57/8"))
        self.steps(("mode 5 4 1 = neg 2 = neg 1 = 2 = =", "-1"), ("=", "2"), ("=", "1"))
        self.assertEqual(after("mode 5 1 1 = 1 = 1 = 2 = 2 = 3 = ="), "No-Solution")

    def test_inequalities(self):
        self.check({"mode v 1 1 2 1 = 2 = neg 3 = =": "-3<X<1", "mode v 1 2 3 2 = neg 3 = =": "X=0,3/2≤X", "mode v 1 1 3 1 = 0 = 0 = =": "All Real Numbers"})

    def cells(self, flow):
        return press(Machine(), flow).view().table.cells

    def test_matrices(self):
        two = "mode 6 1 5 2 = 1 = 1 = 1 = s4 1 2 5 2 = neg 1 = neg 1 = 2 = ac "
        self.assertEqual(self.cells(two + "s4 3 × s4 4 ="), [["3", "0"], ["1", "1"]])
        self.assertEqual(self.cells(two + "s4 3 + s4 4 ="), [["4", "0"], ["0", "3"]])
        self.assertEqual(self.cells(two + "s4 3 inverse ="), [["1", "-1"], ["-1", "2"]])
        self.assertEqual(self.cells(two + "s4 3 ssquare ="), [["13", "8"], ["8", "5"]])
        self.assertEqual(after(two + "s4 7 s4 3 ) ="), "1")

    def test_vectors(self):
        two = "mode 8 1 2 1 = 2 = s5 1 2 2 3 = 4 = ac "
        self.assertEqual(self.cells(two + "s5 3 + s5 4 ="), [["4", "6"]])
        self.assertEqual(self.cells(two + "s5 3 × s5 4 ="), [["0", "0", "-2"]])
        self.assertEqual(after(two + "s5 3 s5 7 s5 4 ="), "11")
        self.assertEqual(after("smode 6 3 " + two + "( s5 3 s5 7 s5 4 ) ÷ ( shyp s5 3 ) shyp s5 4 ) ) = scos ans ) ="), "10.305")

    def test_tables(self):
        cells = self.cells("mode 7 aX square + frac 1 v 2 > = aX square − frac 1 v 2 > = neg 1 = 1 = 0 . 5 =")
        self.assertEqual(cells[0] + cells[2], ["-1", "3⌟2", "1⌟2", "0", "1⌟2", "-1⌟2"])
        self.assertEqual(after("smode v 5 1 mode 7 aX = 1 = 50 = 1 ="), "Insufficient MEM")

    def test_verify(self):
        self.check({"mode v 2 " + k: v for k, v in {
            "4 root 9 > s6 1 12 =": "TRUE", "0 s6 4 ( 8 frac 9 > ) square − 8 frac 9 =": "FALSE", "log 2 ) s6 4 log 3 ) s6 4 log 4 ) =": "TRUE",
            "4 s6 4 6 s6 2 8 =": "Syntax ERROR"}.items()})

    def test_distributions(self):
        self.assertEqual(after("mode v 3 1 36 = 2 = 35 ="), "0.1760326634")
        cells = self.cells("mode v 3 4 1 10 = 11 = 12 = 13 = 14 = = 15 = 0 . 6 =")
        self.assertEqual([c[1] for c in cells[:5]], ["0.1859", "0.1268", "0.0634", "0.0219", "4.7ᴇ-3"])

    def test_constants_and_units(self):
        self.check({"s7 28 =": "299792458", "5 s8 02 =": "1.968503937", "100 s8 22 =": "3.527396195", "neg 31 s8 38 =": "-23.8"})
        self.assertEqual(after("smode 2 1 ÷ root s7 32 s7 33 ) ="), "299792458")

    def test_errors(self):
        machine = self.steps(("14 ÷ 0 × 2 =", "Math ERROR"), ("> < 1 =", "14/5"), ("ac 2 + × 3 =", "Syntax ERROR"))
        press(machine, ">")
        self.assertEqual(machine.screen.line.here[1], 2)
        self.check({"root neg 1 =": "Math ERROR", "70 sinverse =": "Math ERROR", "tan 90 ) =": "Math ERROR", "sint =": "Syntax ERROR", "1 . aroot 1 square =": "Syntax ERROR"})
        machine = Machine()
        machine.clock = Clock(0.2)
        self.assertEqual(after("slogb aX > 1 > 999999999 =", machine), "Time Out")

    def test_off_and_on(self):
        self.steps(("sac", "off"), ("5", "off"), ("on 12 =", "12"))
        self.assertEqual(after("mode 6 1 5 2 = 1 = 1 = 1 = ac s4 3 inverse = sac on 12 ="), "12")


class GlassTest(unittest.TestCase):
    def test_editing(self):
        line = press(Machine(), "1 + 7 frac 6 < < < < sdel root =")
        self.assertEqual(rows(line.view()), ["(6+√(42))/6"])
        again = press(Machine(), "4 × 3 + 2 = < del del − 7 =")
        self.assertEqual(rows(again.view()), ["5"])
        self.assertEqual(rows(press(again, "^").view()), ["14"])

    def test_every_key_is_under_a_finger(self):
        for name in KEYS:
            left, top, wide, high = body.place(name)
            self.assertEqual(body.key_at(left + wide / 2, top + high / 2), name)
            self.assertTrue(left > 0 and top > 160 and left + wide < body.WIDE and top + high < body.HIGH)
        self.assertIsNone(body.key_at(body.WIDE / 2, 100))
        with Image.open(Path(body.__file__).parents[1] / "assets" / "calculator.png") as drawn:
            self.assertEqual(drawn.size, (body.WIDE * 3, body.HIGH * 3))

    def test_functions_of_x(self):
        for flow, x, want in (("aX square − 4", 3, 5), ("aY acalc 2 aX + 1", 4, 9), ("sin 2 aX )", math.pi / 4, 1), ("frac 1 v aX − 1", 3, 0.5),
                              ("mode 7 aX ssquare", 2, 8)):
            machine = press(Machine(), flow)
            self.assertAlmostEqual(machine.function()(x), want, msg=flow)
        self.assertIsNone(press(Machine(), "2 + 3").drawable)
        self.assertEqual(machine.letters["X"].value, 0)

    def test_written_on_the_board(self):
        for flow in ("frac 2 v 1 + root 2 =", "int aX square > 0 > 3 =", "mode 5 3 2 = neg 3 = neg 6 = =", "mode 6 1 5 2 = 1 = 1 = 3 = ac s4 3 inverse =",
                     "mode v 1 1 3 1 = 2 = neg 5 = =", "s7 10 =", "mode 4 log 11 + 1 =", "smode 2 mode 2 2 − 3 eng =", "s+ 1 s) 1 ) =", "mode 3 2 1 = 2 = v > 1 = 4 = ac s1 5 2 ="):
            data, wide, high = picture(press(Machine(), flow).said(), "#c62828")
            image = Image.open(io.BytesIO(data))
            self.assertTrue(image.mode == "RGBA" and image.getpixel((0, 0))[3] == 0 and image.getbbox() and wide > high / 5, flow)
        self.assertIsNone(Machine().said())

    def test_nothing_breaks_it(self):
        """Keys by chance, thousands of them: whatever is pressed, there is something to show and it can be drawn."""
        names, chance = [k for k in KEYS if k != "on"], random.Random(5)
        for start in ("", "mode 2", "mode 3 1", "mode 3 3", "mode 4", "mode 5 2", "mode 5 4", "mode 6 1 1", "mode 7", "mode 8 1 1", "mode v 1 2 1", "mode v 2",
                      "mode v 3 4", "mode v 3 1", "smode 2"):
            machine, pressed = press(Machine(), start), []
            machine.clock = Clock(0.05)
            for _ in range(1200):
                key = chance.choice(names)
                if machine.shift and key in ("ac", "9"):
                    continue
                pressed.append(key)
                with self.subTest(start, last=" ".join(pressed[-30:])):
                    machine.press(key)
                    dots_of(machine.view())
                    lines = machine.said()
                    if lines and chance.random() < 0.02:
                        picture(lines)
            self.assertTrue(paint(machine.view()))
        self.assertEqual(look("X"), "X")


if __name__ == "__main__":
    unittest.main()
