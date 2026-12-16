"""Finding words in a book the way they are typed, however the book spells them."""
import re
import unicodedata

SAME = str.maketrans({**dict.fromkeys("آأإٱ", "ا"), "ؤ": "و", "ئ": "ي", "ى": "ي", "ی": "ي", "ک": "ك", "ة": "ه"})


def fold(text):
    """The text as a search sees it, and for each of its letters the place in `text` it came from.

    Drops vowel marks, stretched lines and invisible direction marks, and makes one letter of all the forms of alef,
    yeh and teh marbuta, and one digit of both kinds of numerals.
    """
    out, places = [], []
    for at, letter in enumerate(text):
        for c in unicodedata.normalize("NFKC", letter).lower().translate(SAME):
            kind = unicodedata.category(c)
            if c == "\u0640" or kind in ("Mn", "Cf"):
                if kind == "Mn" and out and out[-1] == " ":  # a mark belongs to the letter before it, so this is no space
                    out.pop(), places.pop()
                continue
            if kind == "Nd":
                c = str(unicodedata.digit(c))
            elif c.isspace() or kind in ("Pd", "Cc") or c == "_":
                if not out or out[-1] == " ":
                    continue
                c = " "
            out.append(c)
            places.append(at)
    return "".join(out), places


def unjoined(folded, places):
    """The same with every alef put before the lams it touches.

    Books often keep the joined letter lam-alef back to front, as alef-lam. This makes both spellings one.
    """
    letters, at = list(zip(folded, places)), 0
    while at < len(letters):
        end = at
        while end < len(letters) and letters[end][0] in "ال":
            end += 1
        letters[at:end] = sorted(letters[at:end], key=lambda pair: pair[0] == "ل")
        at = end + 1
    return "".join(c for c, _ in letters), [place for _, place in letters]


def spans(text, query):
    """(start, end) in `text` of every place the words of `query` are found together."""
    wanted, page = fold(query.strip()), fold(text)
    if not wanted[0]:
        return []
    return _spans(page, wanted[0]) or _spans(unjoined(*page), unjoined(*wanted)[0])


def _spans(page, wanted):
    folded, places = page
    matches = (places[m.start():m.end()] for m in re.finditer(re.escape(wanted), folded))
    return [(min(here), max(here) + 1) for here in matches]
