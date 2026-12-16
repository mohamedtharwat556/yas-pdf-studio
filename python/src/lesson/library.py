"""Lessons kept on the device: one folder each, holding the book, the order of its sheets, and their ink."""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import time
from pathlib import Path

from lesson.ink import Ink, Stroke, floats, pack, unpack
from lesson.pdf import OpenError, PdfFile, bound, upright
from lesson.sheets import Lesson, new_id


def write(path: Path, data: bytes):
    """Written beside and swapped in, so a power cut never leaves half a file."""
    temp = path.with_name(path.name + ".tmp")
    with open(temp, "wb") as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())
    os.replace(temp, path)


class Library:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        for name in self.root.glob("*.name"):
            self._adopt(name)

    def _adopt(self, name: Path):
        """Moves a file saved by version 0.1, which kept everything side by side, into a folder of its own."""
        key, stamp = name.stem, name.stat().st_mtime
        old_pdf, old_ink, folder = self.root / f"{key}.pdf", self.root / f"{key}.ink", self.root / key
        folder.mkdir(exist_ok=True)
        if old_pdf.exists():
            os.replace(old_pdf, folder / "book.pdf")
        for page, strokes in json.loads(old_ink.read_bytes()).items() if old_ink.exists() else ():
            kept = [Stroke(i + 1, round(s["alpha"] * 255) << 24 | int(s["color"][1:], 16), s["width"], floats(s["points"]))
                    for i, s in enumerate(strokes)]
            write(folder / f"p{page}.ink", pack(kept))
        write(folder / "lesson.json", json.dumps({"name": name.read_text("utf-8")}, ensure_ascii=False).encode())
        os.utime(folder / "lesson.json", (stamp, stamp))
        old_ink.unlink(missing_ok=True)
        name.unlink()

    @property
    def settings(self) -> dict:
        path = self.root / "settings.json"
        return json.loads(path.read_text("utf-8")) if path.exists() else {}

    def save_settings(self, values):
        write(self.root / "settings.json", json.dumps(values).encode())

    def recent(self):
        """(key, name) of every lesson, last used first."""
        files = sorted(self.root.glob("*/lesson.json"), key=lambda f: f.stat().st_mtime, reverse=True)
        return [(f.parent.name, json.loads(f.read_text("utf-8"))["name"]) for f in files]

    def date(self, key, stamp):
        """When the lesson was last used."""
        os.utime(self.root / key / "lesson.json", (stamp, stamp))

    def cover(self, key) -> bytes:
        path = self.root / key / "cover.jpg"
        return path.read_bytes() if path.exists() else b""

    def add_book(self, data, name) -> Lesson:
        """The same file opened twice is the same lesson, with the ink it already has."""
        pdf = PdfFile(data)
        key = hashlib.sha256(data).hexdigest()[:24]
        folder = self.root / key
        if (folder / "lesson.json").exists():
            return self.open(key)
        folder.mkdir(exist_ok=True)
        write(folder / "book.pdf", data)
        lesson = Lesson(key, name, pdf)
        write(folder / "cover.jpg", lesson.sheets[0].picture(360))
        self.save(key, lesson.state(), {})
        return lesson

    def add_board(self) -> Lesson:
        lesson = Lesson(new_id("w"), time.strftime("سبورة %d/%m - %H:%M"))
        (self.root / lesson.key).mkdir()
        self.save(lesson.key, lesson.state(), {})
        return lesson

    def open(self, key) -> Lesson:
        folder = self.root / key
        state = json.loads((folder / "lesson.json").read_text("utf-8"))
        book = folder / "book.pdf"
        added = {file.stem: PdfFile(file.read_bytes()) for file in sorted(folder.glob("f*.pdf"))}
        lesson = Lesson(key, state["name"], PdfFile(book.read_bytes()) if book.exists() else None, state, added)
        for file in folder.glob("*.ink"):
            sheet = lesson.find(file.stem)
            if sheet:
                sheet.ink = Ink(unpack(file.read_bytes()), sheet.ink.things)
        self._recall(lesson)
        # Pictures that were taken off a sheet stay until now, so that taking them off could be undone.
        used = {item[-1] for things in lesson.state()["things"].values() for item in things}
        for file in folder.glob("*.picture"):
            if file.stem in used:
                lesson.pictures[file.stem] = file.read_bytes()
            else:
                file.unlink()
        os.utime(folder / "lesson.json")
        return lesson

    def remember(self, lesson, page, words):
        """Keeps what was read off a scanned page, so that it is read only once."""
        page.pdf.read[page.number] = words
        line = {"page": page.like, "turn": lesson.turns.get(page.like, 0), "words": words}
        with open(self.root / lesson.key / "words.jsonl", "a", encoding="utf-8") as file:
            file.write(json.dumps(line, ensure_ascii=False) + "\n")

    def _recall(self, lesson):
        path = self.root / lesson.key / "words.jsonl"
        pages = {f"{name}p{i}": (file, i) for name, file in lesson.files.items() for i in range(len(file.sizes))}
        for line in path.read_text("utf-8").splitlines() if path.exists() else ():
            try:
                read = json.loads(line)
            except ValueError:  # the power was cut while it was written
                continue
            if read["turn"] == lesson.turns.get(read["page"], 0):
                file, number = pages[read["page"]]
                file.read[number] = read["words"]

    def add_picture(self, lesson, data, kind="i"):
        """Keeps a photo with the lesson, no larger than a board can show. Returns its name, width and height."""
        image = upright(data)
        clear, out = image.has_transparency_data, io.BytesIO()
        image.convert("RGBA" if clear else "RGB").save(out, "PNG" if clear else "JPEG", quality=88)
        name = new_id(kind)
        write(self.root / lesson.key / f"{name}.picture", out.getvalue())
        lesson.pictures[name] = out.getvalue()
        return name, *image.size

    def join(self, lesson, files, after):
        """Adds the pages of these files, PDFs and photos, after a sheet. Returns them. Runs on the PDF thread."""
        new = []
        for data in files:
            try:
                file = PdfFile(data)
            except OpenError:
                try:
                    data = bound(data)
                except OSError:
                    raise OpenError from None
                file = PdfFile(data)
            name = new_id("f")
            write(self.root / lesson.key / f"{name}.pdf", data)
            new += lesson.join(name, file, new[-1] if new else after)
        return new

    def save(self, key, state, inks: dict[str, list]):
        folder = self.root / key
        for id_, strokes in inks.items():
            write(folder / f"{id_}.ink", pack(strokes))
        write(folder / "lesson.json", json.dumps(state, ensure_ascii=False).encode())

    def delete(self, key):
        shutil.rmtree(self.root / key)
