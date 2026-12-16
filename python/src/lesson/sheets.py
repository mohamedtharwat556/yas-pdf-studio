"""The kinds of sheet a teacher writes on, and the lesson that holds them in order."""
from __future__ import annotations

import io
import os
from abc import ABC, abstractmethod

from PIL import Image, ImageDraw

from lesson import paper
from lesson.ink import Ink
from lesson.pdf import PdfFile, PdfWriter, framed, jpeg
from lesson.things import Thing

WIDE = (960.0, 540.0)  # the shape of a board screen


class Sheet(ABC):
    size: tuple

    def __init__(self, id_):
        self.id = id_
        self.ink = Ink()
        self.questions: list[QuestionBoard] = []

    @abstractmethod
    def image(self, width_px) -> Image.Image:
        """What is printed under the ink. Runs on the PDF thread, as the two below do."""

    def picture(self, width_px) -> bytes:
        return jpeg(self.image(width_px))

    def glance(self, width_px, pictures) -> bytes:
        """The sheet with what is on it, small: enough to tell one from another. `pictures` are those of the lesson."""
        strokes, things = self.ink.strokes, self.ink.things
        if not strokes and not things:
            return self.picture(width_px)
        image = self.image(2 * width_px).convert("RGB")  # drawn twice as large, for smooth lines
        ratio = image.width / self.size[0]
        for thing in things:
            x, y, w, h = (round(v * ratio) for v in thing.box)
            if thing.picture:
                small = Image.open(io.BytesIO(pictures[thing.picture])).convert("RGBA").resize((max(1, w), max(1, h)))
                image.paste(small, (x, y), small)
        draw = ImageDraw.Draw(image, "RGBA")
        for thing in things:
            lines = thing.text.splitlines()
            x, y, w, h = (v * ratio for v in thing.box)
            for i, line in enumerate(lines):  # too small to be read: a bar stands for each line
                if line.strip():
                    top = y + h * (i + 0.3) / len(lines)
                    draw.rectangle((x, top, x + w, top + h * 0.4 / len(lines)), fill=_colour(thing.argb))
        for s in strokes:
            points, thick = [(x * ratio, y * ratio) for x, y in s.pairs], max(3, round(s.width * ratio))
            if len(points) > 1:
                draw.line(points, _colour(s.argb), thick, "curve")
            else:
                (x, y), r = points[0], thick / 2
                draw.ellipse((x - r, y - r, x + r, y + r), fill=_colour(s.argb))
        return jpeg(image.reduce(2))

    def copy(self):
        """Another of the same, with the same writing, that can be written on by itself."""
        twin = self._twin()
        twin.ink = Ink(self.ink.strokes, self.ink.things)
        return twin

    def export(self, writer, index, pictures):
        """`pictures` are the things on the sheet, drawn: (image, box) each."""
        writer.draw(index, self.ink.strokes, pictures)


class Board(Sheet):
    """A sheet the teacher added, on the paper of their choice."""

    size, paper = WIDE, "plain"

    def image(self, width_px):
        return paper.picture(self.paper, self.size, width_px)

    def export(self, writer, index, pictures):
        writer.print(index, *paper.marks(self.paper, self.size), paper.LABEL)
        super().export(writer, index, pictures)


class BlankSheet(Board):
    def _twin(self):
        twin = BlankSheet(new_id("b"))
        twin.paper = self.paper
        return twin


class BookPage(Sheet):
    """A page of a file. `number` is where it is in that file, whatever its place in the lesson."""

    def __init__(self, id_, pdf: PdfFile, number, like=None):
        super().__init__(id_)
        self.pdf, self.number = pdf, number
        self.like = like or id_  # the page this one is a copy of

    @property
    def size(self):
        return self.pdf.sizes[self.number]

    def _twin(self):
        return BookPage(new_id("c"), self.pdf, self.number, self.like)

    def turn(self):
        """After its page was turned to the right: what is on it goes with it."""
        high = self.size[0]  # it was this high before
        self.ink = Ink([s.turned(high) for s in self.ink.strokes], [t.turned(high) for t in self.ink.things])
        for question in self.questions:
            x, y, w, h = question.box
            question.box = high - y - h, x, h, w

    def image(self, width_px):
        return self.pdf.picture(self.number, width_px)


class QuestionBoard(Board):
    """A question cut out of a book page, enlarged on a board of its own with room to solve it."""

    MARGIN, SIDE, LARGEST = 24, 60, 4  # SIDE keeps the question clear of the tools, which wait at the right edge

    def __init__(self, id_, page: BookPage, box):
        super().__init__(id_)
        self.page, self.box = page, tuple(box)

    @property
    def place(self):
        """Where the question sits on the board: across the top, or down the right side when it is tall."""
        (w, h), (bw, bh), m = self.box[2:], self.size, self.MARGIN
        across = min((bw - m - self.SIDE) / w, bh * 0.42 / h)
        beside = min(bw * 0.5 / w, (bh - 2 * m) / h)
        scale = min(self.LARGEST, max(across, beside))
        return bw - self.SIDE - w * scale, m, w * scale, h * scale

    def _question(self, pixels_per_point):
        scale = self.place[2] / self.box[2] * pixels_per_point
        return framed(self.page.pdf.crop(self.page.number, self.box, scale))

    def image(self, width_px):
        ratio = width_px / self.size[0]
        board = super().image(width_px)
        board.paste(self._question(ratio), (round(self.place[0] * ratio), round(self.place[1] * ratio)))
        return board

    def export(self, writer, index, pictures):
        super().export(writer, index, [(self._question(3), self.place), *pictures])


class Lesson:
    """`files` are the PDFs it is made of, by name: the book it was opened from has no name, and the rest were added to it."""

    def __init__(self, key, name, pdf: PdfFile | None = None, state=None, files=None):
        self.key, self.name = key, name
        self.files: dict[str, PdfFile] = {**({"": pdf} if pdf else {}), **(files or {})}
        state = state or {}
        self.turns = state.get("turns", {})  # quarters to the right, by page
        pages = {f"{name}p{i}": (file, i) for name, file in self.files.items() for i in range(len(file.sizes))}
        for id_, quarters in self.turns.items():
            file, number = pages[id_]
            file.turn(number, quarters)
        copies = state.get("copies", {})

        def sheet(id_):
            like = copies.get(id_, id_)
            return BookPage(id_, *pages[like], like) if like in pages else BlankSheet(id_)

        self.sheets = [sheet(i) for i in state.get("order") or list(pages) or ["b0"]]
        self.away = [(after, sheet(i)) for after, i in state.get("away", ())]  # sheets taken out, and the one each came after
        for item in state.get("questions", ()):
            page = self.find(item["page"])
            page.questions.append(QuestionBoard(item["id"], page, item["box"]))
        for id_, things in state.get("things", {}).items():
            self.find(id_).ink = Ink(things=map(Thing.load, things))
        for id_, kind in state.get("papers", {}).items():
            self.find(id_).paper = kind
        self.at = self.find(state.get("at")) or self.sheets[0]
        self.pictures: dict[str, bytes] = {}  # the files of the pictures put on sheets, by name

    def close(self):
        for file in self.files.values():
            file.close()

    def state(self):
        run = [*self.sheets, *(s for _, s in self.away)]
        everything = [x for s in run for x in (s, *s.questions)]
        return {
            "name": self.name,
            "order": [s.id for s in self.sheets],
            "at": self.at.id,
            "away": [[after, s.id] for after, s in self.away],
            "copies": {s.id: s.like for s in run if isinstance(s, BookPage) and s.like != s.id},
            "turns": self.turns,
            "questions": [{"id": q.id, "page": s.id, "box": q.box} for s in run for q in s.questions],
            "things": {s.id: [t.state() for t in s.ink.things] for s in everything if s.ink.things},
            "papers": {s.id: s.paper for s in everything if isinstance(s, Board) and s.paper != "plain"},
        }

    def everything(self):
        """Every sheet in the order it is exported: each page followed by its questions."""
        return [x for sheet in self.sheets for x in (sheet, *sheet.questions)]

    def find(self, id_):
        """This sheet, also when it was taken out."""
        run = [*self.sheets, *(s for _, s in self.away)]
        return next((x for s in run for x in (s, *s.questions) if x.id == id_), None)

    @property
    def home(self) -> Sheet:
        """The sheet in the main run that is showing, or that the question showing belongs to."""
        return self.at.page if isinstance(self.at, QuestionBoard) else self.at

    @property
    def index(self):
        return self.sheets.index(self.home)

    @property
    def pages(self):
        return [s for s in self.sheets if isinstance(s, BookPage)]

    @property
    def counted(self):
        """The sheets that have a number: the pages, however many boards are between them. Only with no page are boards counted."""
        return self.pages or self.sheets

    def number(self, sheet):
        counted = self.counted
        return counted.index(sheet) + 1 if sheet in counted else None

    def numbered(self, number):
        """The sheet that has this number, if any."""
        counted = self.counted
        return counted[number - 1] if 0 < number <= len(counted) else None

    def add_question(self, box):
        """Adds a board for part of the page that is showing. Runs on the PDF thread."""
        board = QuestionBoard(new_id("q"), self.at, self.at.pdf.tidy(self.at.number, box))
        self.at.questions.append(board)
        return board

    def add_blank(self):
        sheet = BlankSheet(new_id("b"))
        self.sheets.insert(self.index + 1, sheet)
        return sheet

    def remove(self, question):
        """Takes a question off its page, and returns the page."""
        question.page.questions.remove(question)
        return question.page

    # ---- putting the sheets in order -------------------------------------------------------------------

    def take_out(self, sheets):
        """They are kept aside, and `bring_back` puts them where they were. One sheet at least has to stay."""
        assert len(sheets) < len(self.sheets)
        at, home = self.index, self.home
        for sheet in sheets:
            place = self.sheets.index(sheet)
            del self.sheets[place]
            self.away.append((self.sheets[place - 1].id if place else "", sheet))
        if home in sheets:
            self.at = self.sheets[max(0, min(at - 1, len(self.sheets) - 1))]

    def bring_back(self):
        while self.away:
            after, sheet = self.away.pop()
            # The last one out comes back first, so the one it came after is there already.
            self.sheets.insert(next((i + 1 for i, s in enumerate(self.sheets) if s.id == after), 0), sheet)

    def move(self, sheets, before=None):
        """Puts these before another one, or at the end, in the order they are in."""
        rest = [s for s in self.sheets if s not in sheets]
        at = rest.index(before) if before else len(rest)
        rest[at:at] = [s for s in self.sheets if s in sheets]
        self.sheets = rest

    def copy(self, sheets):
        """Puts a copy after each. Returns the copies."""
        twins = []
        for sheet in sheets:
            twins.append(sheet.copy())
            self.sheets.insert(self.sheets.index(sheet) + 1, twins[-1])
        return twins

    def turn(self, sheets):
        """Turns these pages to the right, with what is written on them. Returns every sheet that changed. Runs on the PDF thread."""
        changed = []
        for like in dict.fromkeys(s.like for s in sheets if isinstance(s, BookPage)):
            same = [s for s in (*self.sheets, *(s for _, s in self.away)) if isinstance(s, BookPage) and s.like == like]
            same[0].pdf.turn(same[0].number, 1)
            same[0].pdf.read.pop(same[0].number, None)  # what was read off it was read the other way up
            self.turns[like] = (self.turns.get(like, 0) + 1) % 4
            for sheet in same:
                sheet.turn()
            changed += [x for s in same for x in (s, *s.questions)]
        return changed

    def join(self, name, file: PdfFile, after):
        """Puts in the pages of another file. Returns them."""
        self.files[name] = file
        new = [BookPage(f"{name}p{i}", file, i) for i in range(len(file.sizes))]
        at = self.sheets.index(after) + 1
        self.sheets[at:at] = new
        return new

    def export(self, words: dict[str, bytes] = {}, sheets=None) -> bytes:
        """`words` are pictures of the typed texts, by the id of each: shaping Arabic is left to the screen. `sheets` are the
        ones wanted, or all of them."""
        sheets = sheets or self.everything()
        pages, book = [s for s in sheets if isinstance(s, BookPage)], self.files.get("")
        whole = [(s.pdf, s.number) for s in pages] == [(book, i) for i in range(len(book.sizes))] if book else not pages
        if whole and not any(self.turns.values()):
            writer = PdfWriter(book and book.data)  # as it was, with its links and its list of contents
        else:
            writer = PdfWriter()
            writer.gather([(s.pdf, s.number) for s in pages])
        for index, sheet in enumerate(sheets):
            if not isinstance(sheet, BookPage):
                writer.add_page(index, sheet.size)
            if sheet.ink.strokes or sheet.ink.things or isinstance(sheet, Board):
                pictures = [(Image.open(io.BytesIO(words[t.id] if t.text else self.pictures[t.picture])), t.box)
                            for t in sheet.ink.things]
                sheet.export(writer, index, pictures)
        return writer.finish()


def _colour(argb):
    return argb >> 16 & 255, argb >> 8 & 255, argb & 255, argb >> 24


def new_id(prefix):
    return prefix + os.urandom(5).hex()
