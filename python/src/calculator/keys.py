"""The keys: what is on each of them, and what SHIFT and ALPHA make of it."""
from __future__ import annotations

# key: (on its own, after SHIFT, after ALPHA). Where there is nothing after one of them, the key does what it always does.
KEYS = {
    "calc": ("calc", "solve", "="), "int": ("int", "diff", ":"), "inverse": ("⁻¹", "!", None), "logb": ("logb", "sum", "prod"),
    "frac": ("frac", "mixed", "÷R"), "root": ("root", "cbrt", "recur"), "square": ("²", "³", None), "pow": ("pow", "nroot", None),
    "log": ("log(", "tenpow", None), "ln": ("ln(", "epow", None),
    "neg": ("neg", "∠", "A"), "dms": ("dms", "factor", "B"), "hyp": ("hyp", "abs", "C"), "sin": ("sin(", "asin(", "D"),
    "cos": ("cos(", "acos(", "E"), "tan": ("tan(", "atan(", "F"),
    "rcl": ("rcl", "sto", None), "eng": ("eng", "gne", "i"), "(": ("(", "%", None), ")": (")", ",", "X"), "sd": ("sd", "mix", "Y"),
    "m+": ("m+", "m-", "M"),
    "7": ("7", "const", None), "8": ("8", "conv", None), "9": ("9", "clr", None), "del": ("del", "ins", None), "ac": ("ac", "off", None),
    "4": ("4", "matrix", None), "5": ("5", "vector", None), "6": ("6", "verify", None), "×": ("×", "nPr", "GCD("), "÷": ("÷", "nCr", "LCM("),
    "1": ("1", "stat", None), "2": ("2", "cmplx", None), "3": ("3", "base", None), "+": ("+", "Pol(", "Int("), "−": ("−", "Rec(", "Intg("),
    "0": ("0", "Rnd(", None), ".": (".", "Ran#", "RanInt#("), "×10": ("×10", "π", "e"), "ans": ("Ans", "drg", "PreAns"),
    "=": ("equals", "decimal", None),
    "up": ("up", None, None), "down": ("down", None, None), "left": ("left", None, None), "right": ("right", None, None),
    "mode": ("mode", "setup", None), "on": ("on", None, None), "shift": ("shift", "shift", "shift"), "alpha": ("alpha", "alpha", "alpha"),
}
# In BASE-N some keys have a second life: they choose the base, and are the figures after 9.
IN_BASE = {"square": "Dec", "pow": "Hex", "log": "Bin", "ln": "Oct"}
IN_HEX = {"neg": "xA", "dms": "xB", "hyp": "xC", "sin": "xD", "cos": "xE", "tan": "xF"}
