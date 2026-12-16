"""What is printed on the back of the calculator: forty constants of physics (CODATA 2014) and forty conversions (NIST SP 811)."""
from fractions import Fraction as F

from calculator.numbers import Num


def _exact(text):
    return Num.of(F(text), "dec")


# number: (how it is shown, its value). In what is shown, _ lowers the letter after it and ^ raises it.
CONSTANTS = {n: (sign, _exact(value)) for n, (sign, value) in enumerate((
    ("m_p", "1.672621898e-27"), ("m_n", "1.674927471e-27"), ("m_e", "9.10938356e-31"), ("m_μ", "1.883531594e-28"),
    ("a_0", "0.52917721067e-10"), ("h", "6.626070040e-34"), ("μ_N", "5.050783699e-27"), ("μ_B", "927.4009994e-26"),
    ("ħ", "1.054571800e-34"), ("α", "7.2973525664e-3"), ("r_e", "2.8179403227e-15"), ("λ_c", "2.4263102367e-12"),
    ("γ_p", "2.675221900e8"), ("λ_c_p", "1.32140985396e-15"), ("λ_c_n", "1.31959090481e-15"), ("R_∞", "10973731.568508"),
    ("u", "1.660539040e-27"), ("μ_p", "1.4106067873e-26"), ("μ_e", "-928.4764620e-26"), ("μ_n", "-0.96623650e-26"),
    ("μ_μ", "-4.49044826e-26"), ("F", "96485.33289"), ("e", "1.6021766208e-19"), ("N_A", "6.022140857e23"),
    ("k", "1.38064852e-23"), ("V_m", "22.710947e-3"), ("R", "8.3144598"), ("C_0", "299792458"),
    ("C_1", "3.741771790e-16"), ("C_2", "1.43877736e-2"), ("σ", "5.670367e-8"), ("ε_0", "8.85418781762039e-12"),
    ("μ_0", "1.25663706143592e-6"), ("Φ_0", "2.067833831e-15"), ("g", "9.80665"), ("G_0", "7.7480917310e-5"),
    ("Z_0", "376.730313461"), ("t", "273.15"), ("G", "6.67408e-11"), ("atm", "101325")), 1)}

_PAIRS = (  # one of the first is so many of the second; each goes both ways
    ("in", "cm", "2.54"), ("ft", "m", "0.3048"), ("yd", "m", "0.9144"), ("mile", "km", "1.609344"), ("n mile", "m", "1852"),
    ("acre", "m^2", "4046.8564224"), ("gal(US)", "L", "3.785411784"), ("gal(UK)", "L", "4.54609"), ("pc", "km", "30856775813000"),
    ("km/h", "m/s", "5/18"), ("oz", "g", "28.349523125"), ("lb", "kg", "0.45359237"), ("atm", "Pa", "101325"),
    ("mmHg", "Pa", "133.322387415"), ("hp", "kW", "0.7456998715822702"), ("kgf/cm^2", "Pa", "98066.5"), ("kgf•m", "J", "9.80665"),
    ("lbf/in^2", "kPa", "6.894757293168"), None, ("J", "cal", "1/4.1858"))


def _conversions():
    out = {}
    for at, pair in enumerate(_PAIRS):
        if pair is None:
            out[2 * at + 1] = "°F▸°C", lambda t: (t - Num.of(32)) * Num.of(F(5, 9))
            out[2 * at + 2] = "°C▸°F", lambda t: t * Num.of(F(9, 5)) + Num.of(32)
            continue
        one, two, text = pair
        top, _, below = text.partition("/")
        rate = F(top) / F(below or 1)
        out[2 * at + 1] = f"{one}▸{two}", lambda x, r=rate: x * Num.of(r)
        out[2 * at + 2] = f"{two}▸{one}", lambda x, r=rate: x / Num.of(r)
    return out


CONVERSIONS = _conversions()
