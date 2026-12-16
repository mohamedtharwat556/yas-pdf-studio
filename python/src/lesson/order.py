"""Putting the letters of an Arabic page in the order they are read. A PDF keeps them as they were drawn, which is often not it,
and where each one is printed tells."""
import re
import unicodedata
from itertools import groupby
from typing import NamedTuple

WORD = re.compile("[ؠ-ٰٟ-ۓﭐ-﷿ﹰ-ﻼ]+")
ARABIC = re.compile("[ؠ-يٱ-ۓﭐ-﷿ﹰ-ﻼ]")
FOREIGN = re.compile("[A-Za-z0-9À-ɏ](?:[^؀-ۿﭐ-﷿ﹰ-ﻼ]*[A-Za-z0-9À-ɏ])?")
ALEFS = "اأإآٱ"
BRACKETS = {one: pair for pair in ("()", "[]", "{}", "«»", "‹›") for one in pair}


class Letter(NamedTuple):
    text: str
    left: float  # across the page the way it is looked at
    right: float
    high: float
    at: int  # its place in the PDF


def read_order(letters: list[Letter]) -> list[Letter]:
    out = []
    for end, line in groupby(letters, lambda one: one.text in "\r\n"):
        line = list(line)
        if not end and any(ARABIC.match(one.text) for one in line):
            line = [one for one in line if one.text != " " or one.high < 0.5]  # a space with ink is a vowel mark nobody named
            line = _brackets(_marks(_foreign(_words(line))))
        out += line
    return out


def _words(line):
    for m in WORD.finditer("".join(one.text for one in line)):
        word = line[m.start():m.end()]
        if _backwards(word):
            word.reverse()
        # A vowel mark may have split a word in parts, each kept its own way.
        parts = [list(part) for _, part in groupby(word, lambda one: bool(ARABIC.match(one.text)))]
        word = [one for part in parts for one in (reversed(part) if _backwards(part) else part)]
        line[m.start():m.end()] = [one for _, joined in groupby(word, lambda one: (one.left, one.right)) for one in _joined(list(joined))]
    return line


def _backwards(word):
    """Whether it is kept last letter first: what comes later is printed further to the right."""
    letters = [one for one in word if ARABIC.match(one.text)]
    return bool(letters) and letters[0].left < letters[-1].left and letters[0].right < letters[-1].right


def _joined(some):
    """Letters that are drawn as one, like lam-alef, come out back to front when the word around them is put right."""
    some.reverse()
    if len(some) == 2 and some[0].text in ALEFS and some[1].text == "ل":
        some.reverse()
    return some


def _foreign(line):
    """English words inside an Arabic line are read from left to right, all of them together."""
    for m in FOREIGN.finditer("".join(one.text for one in line)):
        if any(c.isalpha() for c in m[0]):
            line[m.start():m.end()] = sorted(line[m.start():m.end()], key=lambda one: one.left)
    return line


def _marks(line):
    """A vowel mark comes after its letter. Some are kept before it, behind a space that is not there on the page."""
    at = 0
    while at < len(line):
        end = at
        while end < len(line) and unicodedata.category(line[end].text) == "Mn":
            end += 1
        if at < end < len(line) and ARABIC.match(line[end].text):
            mark, base = line[at], line[end]
            before = next((one for one in reversed(line[:at]) if one.text != " "), None)
            middle = (mark.left + mark.right) / 2
            if base.left <= middle <= base.right and not (before and before.left <= middle <= before.right):
                line[at:end + 1] = [base, *line[at:end]]
                if at > 1 and line[at - 1].text == " " and before and before.left - base.right < 0.15 * max(one.high for one in line):
                    del line[at - 1]
                    end -= 1
        at = end + 1
    return line


def _brackets(line):
    """A bracket may be kept the way it looks, which in Arabic is the other way round, and with its space on the wrong side.
    It opens if it touches what is on its left, and closes if it touches what is on its right."""
    wide, opened = 0.2 * max(one.high for one in line), 0
    for at, one in enumerate(line):
        inside = 0 < at < len(line) - 1 and all(c.text.isascii() and c.text.isalnum() for c in (line[at - 1], line[at + 1]))
        if one.text not in BRACKETS or inside:
            continue
        ink = [other for other in line if other is not one and other.text != " "]
        right = min((other.left for other in ink if other.left > one.left), default=one.right + 2 * wide) - one.right
        left = one.left - max((other.right for other in ink if other.right < one.right), default=one.left - 2 * wide)
        opens = left < right if not opened or (left < wide) != (right < wide) else False
        opened = opens
        line[at] = one._replace(text=BRACKETS[one.text][not opens])
        before, after = line[at - 1] if at else None, line[at + 1] if at + 1 < len(line) else None
        if opens and before and after and after.text == " " != before.text:
            line[at], line[at + 1] = line[at + 1], line[at]
        elif not opens and before and after and before.text == " " != after.text:
            line[at - 1], line[at] = line[at], line[at - 1]
    return line
