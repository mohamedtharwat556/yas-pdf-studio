"""The parts of the app that are not Python: the writing surface, and what the device itself has to do."""
from dataclasses import field
from typing import Optional

import flet as ft


@ft.control("YasBoard")
class Board(ft.LayoutControl):
    """The writing surface. It paints the pen and cuts with the eraser by itself, then tells Python what changed."""

    # What is on the glass. A new `sheet` starts with a fresh view; a new `ink_version` replaces the strokes.
    sheet: str = ""
    sheet_width: float = 960
    sheet_height: float = 540
    picture: bytes = b""
    ink: bytes = b""
    ink_version: int = 0
    ink_seq: int = 0  # the last change Python had heard of when it packed `ink`
    askable: bool = False  # a question can be circled on this sheet
    marks: list = field(default_factory=list)  # [id, x, y, width, height] of each question already taken
    things: list = field(default_factory=list)  # Thing.state() of what is put on the sheet; read with a new `ink_version`
    pictures: dict = field(default_factory=dict)  # the files of the pictures among them, by name
    found: list = field(default_factory=list)  # [x, y, width, height] of words to mark

    # What is in the hand.
    tool: str = "pen"  # pen, eraser, question, laser, select or shape
    shape: str = "line"  # line, arrow, rectangle, ellipse, triangle, pentagon, hexagon or angle;
    # or built on a line already drawn: parallel, perpendicular, bisector or midpoint
    argb: int = 0xFF111111
    back_argb: int = 0xFF43A047
    stroke_width: float = 3
    eraser: float = 16
    back_size: float = 0  # contacts this wide are the back of the pen; 0 when the board cannot tell
    hand_size: float = 0  # contacts this wide are the whole hand, which wipes; 0 until the board was taught
    hand_touches: int = 0  # and so are this many touches landing side by side
    learning: bool = False  # nothing is written: every touch is measured, and `on_sample` tells

    # What lies over the sheet.
    aids: list = field(default_factory=list)  # ruler, protractor
    veil: str = ""  # curtain or spotlight

    # What each event carries in `data`. `seq` numbers the changes to the ink, in order.
    on_stroke: Optional[ft.ControlEventHandler["Board"]] = None  # [sheet, seq, ink, width of the contact]
    on_sample: Optional[ft.ControlEventHandler["Board"]] = None  # [thinnest, widest, touches at once] of what moved
    on_erase: Optional[ft.ControlEventHandler["Board"]] = None  # [sheet, seq, [stroke id], [what is left of each]]
    on_moved: Optional[ft.ControlEventHandler["Board"]] = None  # [sheet, seq, [stroke id], [thing id], dx, dy, scale]
    on_select: Optional[ft.ControlEventHandler["Board"]] = None  # [[stroke id], [thing id], x, y, width, height on the glass]
    on_angle: Optional[ft.ControlEventHandler["Board"]] = None  # [sheet, points] of an angle drawn in one go
    on_miss: Optional[ft.ControlEventHandler["Board"]] = None  # there was no line where one was to be built on
    on_aid: Optional[ft.ControlEventHandler["Board"]] = None  # the aids left after one was put away
    on_question: Optional[ft.ControlEventHandler["Board"]] = None  # [x, y, width, height]
    on_mark: Optional[ft.ControlEventHandler["Board"]] = None  # id of the mark pressed
    on_hold: Optional[ft.ControlEventHandler["Board"]] = None  # [pointer, points]: the pen stopped without lifting
    on_zoom: Optional[ft.ControlEventHandler["Board"]] = None  # 1 is the whole sheet
    on_swipe: Optional[ft.ControlEventHandler["Board"]] = None  # 1 onwards, -1 back
    on_touch: Optional[ft.ControlEventHandler["Board"]] = None

    async def snap(self, pointer: int, points: bytes, sharp: bool):
        """Replaces the line still under the pen with a clean shape."""
        await self._invoke_method("snap", {"pointer": pointer, "points": points, "sharp": sharp})

    async def fit(self):
        """Shows the whole sheet."""
        await self._invoke_method("fit")

    async def seen(self) -> list:
        """The part of the sheet on the glass now, as [x, y, width, height]."""
        return await self._invoke_method("seen")

    async def select(self, strokes: list, things: list):
        """Picks these out, ready to be dragged."""
        await self._invoke_method("select", {"strokes": strokes, "things": things})

    async def measure_text(self, text: str, size: float, width: float) -> list:
        """[width, height] of words laid out no wider than `width`."""
        return await self._invoke_method("measure_text", {"text": text, "size": size, "width": width})

    async def text_picture(self, thing: list, scale: float) -> bytes:
        """The words of a thing as a clear PNG."""
        return await self._invoke_method("text_picture", {"thing": thing, "scale": scale})


@ft.control("YasDevice")
class Device(ft.Service):
    on_ended: Optional[ft.ControlEventHandler["Device"]] = None  # the film was stopped from outside the app: its name

    async def beep(self):
        await self._invoke_method("beep")

    async def identity(self) -> str:
        """What is always the same for this device, and for no other."""
        return await self._invoke_method("identity")

    async def first_day(self, tag: str, day: int) -> int:
        """The day kept under this name where uninstalling the app does not reach, or -1. A day of 0 or more is written."""
        return await self._invoke_method("first_day", {"tag": tag, "day": day})

    async def quit(self):
        """Closes the app."""
        await self._invoke_method("quit")

    async def keep(self, name: str, mime: str, path: str, folder: str = "") -> str:
        """Puts a copy of a file where the teacher finds it. Returns the place, or nothing where there is no such place."""
        return await self._invoke_method("keep", {"name": name, "mime": mime, "path": path, "folder": folder}, timeout=600)

    async def pick(self, path: str, mimes: list[str]) -> Optional[bool]:
        """Lets the teacher choose a file, beginning where `keep` puts them, and copies it to `path`. False when none was
        chosen, and None where there is no such screen."""
        return await self._invoke_method("pick", {"path": path, "mimes": mimes})

    async def print(self, name: str, path: str, pages: int, lying: bool) -> bool:
        """Opens the device's own print screen with a PDF; `lying` for pages wider than high. False where there is none."""
        return bool(await self._invoke_method("print", {"name": name, "path": path, "pages": pages, "lying": lying}))

    async def record(self, name: str) -> str:
        """Asks to film the screen: "voice", "silent" when the microphone was refused, or nothing when it did not begin."""
        return await self._invoke_method("record", {"name": name})

    async def stop(self) -> str:
        """Ends the film and returns its name, or nothing when there was nothing to keep."""
        return await self._invoke_method("stop")
