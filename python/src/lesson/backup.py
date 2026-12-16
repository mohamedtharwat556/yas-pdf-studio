"""Every lesson on this device in one file, to be brought back here or on another device."""
import json
import re
import shutil
import time
import zipfile
import zlib

from lesson.library import write
from lesson.sheets import new_id

NAME, FORMAT = "yas.json", "yas-lessons"
# Nothing else is taken out of a file, whatever it says is in it.
OURS = re.compile(r"([0-9a-z]{3,64})/(lesson\.json|words\.jsonl|cover\.jpg|[0-9a-z]+\.(?:pdf|ink|picture))")


class NotOurs(Exception):
    """The file was not made here."""


def pack(library, path):
    """Returns how many lessons went in."""
    keys = [key for key, _ in library.recent()]
    # A clock that went back to 1970 gives times that a zip cannot hold.
    with zipfile.ZipFile(path, "w", strict_timestamps=False) as out:
        out.writestr(NAME, json.dumps({"format": FORMAT, "version": 1}))
        for key in keys:
            for file in sorted((library.root / key).iterdir()):
                if OURS.fullmatch(f"{key}/{file.name}"):
                    small = file.suffix in (".ink", ".json", ".jsonl")  # the rest is as small as it gets
                    out.write(file, f"{key}/{file.name}", zipfile.ZIP_DEFLATED if small else zipfile.ZIP_STORED)
    return len(keys)


def unpack(library, path):
    """Puts in the lessons that are not here. One that is here but looks different stays, and the other comes in beside it.
    Returns how many came in, and how many were here already."""
    try:
        with zipfile.ZipFile(path) as source:
            if json.loads(source.read(NAME)).get("format") != FORMAT:
                raise NotOurs
            lessons = {}
            for item in source.infolist():
                found = OURS.fullmatch(item.filename)
                if found:
                    lessons.setdefault(found[1], {})[found[2]] = item
            lessons = {key: files for key, files in lessons.items() if "lesson.json" in files}
            if sum(i.file_size for files in lessons.values() for i in files.values()) > shutil.disk_usage(library.root).free:
                raise OSError("no room")
            came = [_bring(library, source, key, files) for key, files in lessons.items()]
    except (zipfile.BadZipFile, KeyError, ValueError, zlib.error, EOFError) as error:
        raise NotOurs from error
    return sum(came), len(came) - sum(came)


def _bring(library, source, key, files):
    state, folder = json.loads(source.read(files["lesson.json"])), library.root / key
    if (folder / "lesson.json").exists():
        if _same(folder, state, files):
            return False
        key = new_id("r")
        folder, state["name"] = library.root / key, f"{state['name']} (من النسخة)"
    folder.mkdir(exist_ok=True)
    for name, item in files.items():
        if name != "lesson.json":
            with source.open(item) as data, open(folder / name, "wb") as to:
                shutil.copyfileobj(data, to)
    # Last, because a folder is a lesson only once it has this.
    write(folder / "lesson.json", json.dumps(state, ensure_ascii=False).encode())
    stamp = time.mktime((*files["lesson.json"].date_time, 0, 0, -1))
    library.date(key, stamp)
    return True


def _same(folder, state, files):
    """Whether a lesson here is the one in the file. Which of its sheets was open last does not matter."""
    here = json.loads((folder / "lesson.json").read_text("utf-8"))
    if {**here, "at": ""} != {**state, "at": ""}:
        return False
    return all(_sum(folder / name) == item.CRC for name, item in files.items() if name.endswith(".ink"))


def _sum(path):
    return zlib.crc32(path.read_bytes()) if path.exists() else None
