"""Out of the app: the lesson kept as a file, sent to the students, or printed."""
import os
import shutil
import tempfile
from pathlib import Path

import flet as ft

from lesson.pdf import PdfFile, jpeg
from ui.film import PLACE
from ui.floating import NAVY

WORDS = 4  # pixels to the point when typed words are drawn for the file


def scratch(name) -> Path:
    """A folder for files on their way out. What was in it from the last time is gone."""
    place = Path(os.getenv("FLET_APP_STORAGE_TEMP") or tempfile.gettempdir()) / "yas-pdf-studio" / name
    shutil.rmtree(place, ignore_errors=True)
    place.mkdir(parents=True)
    return place


class Send:
    MOST = 60  # pictures at a time
    LONG = 2000  # pixels along the longer side of a picture

    def __init__(self, desk):
        self.desk, self.app, self.lesson = desk, desk.app, desk.lesson
        self.which, self.kind = "all", "pdf"

    # ---- the box ---------------------------------------------------------------------------------------

    def open(self):
        everything = self.lesson.everything()
        explained = [s for s in everything if s.ink.strokes or s.ink.things]
        self.sheets = {"all": everything, "explained": explained, "this": [self.lesson.at]}
        if self.which == "explained" and not explained:
            self.which = "all"

        def choices(name, options):
            def choose(value):
                setattr(self, name, value)
                dress()

            chips = [ft.Container(ft.Text(label, size=20, weight=ft.FontWeight.BOLD), data=value, height=60, expand=True, border_radius=14,
                                  alignment=ft.Alignment.CENTER, on_click=lambda e: choose(e.control.data)) for value, label in options]
            rows.append((name, chips))
            return ft.Row(chips, spacing=12)

        def dress():
            for name, chips in rows:
                for chip in chips:
                    on = getattr(self, name) == chip.data
                    chip.bgcolor, chip.content.color = (NAVY, "#ffffff") if on else ("#eef3f9", NAVY)
            self.app.page.update()

        def act(icon, label, action):
            async def chosen():
                self.app.shut(box)
                await self.guarded(action)

            return ft.FilledButton(ft.Text(label, size=20), icon=icon, height=60, expand=True, bgcolor="#1a7f4b", on_click=chosen)

        rows = []
        options = [("all", f"الدرس كله ({len(everything)})"), ("explained", f"اللي عليها شرح ({len(explained)})"), ("this", "الصفحة دي بس")]
        box = ft.AlertDialog(rtl=True, title="احفظ أو ابعت أو اطبع", content=ft.Container(ft.Column([
            choices("which", [o for o in options if self.sheets[o[0]]]),
            choices("kind", [("pdf", "ملف PDF"), ("pictures", "صور")]),
            ft.Divider(height=14, color="#dfe6ee"),
            ft.Row([act(ft.Icons.SAVE_ALT, "احفظ", self.keep), act(ft.Icons.SHARE, "ابعت", self.share),
                    act(ft.Icons.PRINT, "اطبع", self.print)], spacing=12)], spacing=14, tight=True), width=720))
        dress()
        self.app.page.show_dialog(box)

    async def guarded(self, action):
        if self.kind == "pictures" and action != self.print and len(self.sheets[self.which]) > self.MOST:
            self.app.say(f"الصور بحد أقصى {self.MOST} صفحة في المرة. اختار «اللي عليها شرح»، أو ملف PDF.")
            return
        try:
            await action()
        except OSError:
            self.app.say("الملف متعملش: مفيش مساحة كفاية على الجهاز.")

    # ---- the files -------------------------------------------------------------------------------------

    @property
    def name(self):
        return "".join("-" if c in '\\/:*?"<>|' else c for c in Path(self.lesson.name).stem) + " (بالشرح)"

    async def pdf(self) -> Path:
        sheets = self.sheets[self.which]
        words = {t.id: await self.desk.board.text_picture(t.state(), WORDS) for s in sheets for t in s.ink.things if t.text}

        def work():
            path = scratch("send") / f"{self.name}.pdf"
            path.write_bytes(self.lesson.export(words, sheets))
            return path

        return await self.app.pdf.run(work)

    async def files(self) -> list[Path]:
        """The PDF, or a picture of each of its pages."""
        path = await self.pdf()
        if self.kind == "pdf":
            return [path]

        def work():
            file, made = PdfFile(path.read_bytes()), []
            try:
                for i, (sheet, (w, h)) in enumerate(zip(self.sheets[self.which], file.sizes)):
                    made.append(path.with_name(f"{i + 1:02} {self.label(sheet)}.jpg"))
                    made[-1].write_bytes(jpeg(file.picture(i, round(self.LONG * w / max(w, h)))))
            finally:
                file.close()
            return made

        return await self.app.pdf.run(work)

    def label(self, sheet):
        page = getattr(sheet, "page", sheet)  # a question goes by its page
        number = self.lesson.number(page)
        label = f"صفحة {number}" if number else "سبورة"
        return label if page is sheet else f"{label} سؤال {page.questions.index(sheet) + 1}"

    # ---- where they go ---------------------------------------------------------------------------------

    async def keep(self):
        files = await self.app.wait("بجهّز الملف…", self.files())
        folder, mime = (self.name, "image/jpeg") if self.kind == "pictures" else ("", "application/pdf")

        async def work():
            for file in files:
                if not await self.app.device.keep(file.name, mime, str(file), folder):
                    return False
            return True

        if await self.app.wait("بحفظ…", work()):
            self.app.say(f"اتحفظ في {PLACE}" + (f" ← {folder}" if folder else ""))
        elif self.app.page.platform.is_desktop():
            await self.keep_here(files)
        elif len(files) == 1:
            # An Android too old for the shared folder asks where to put it.
            path = await self.app.picker.save_file(file_name=files[0].name, src_bytes=files[0].read_bytes())
            if path:
                self.app.say("اتحفظ.")
        else:
            await self.share(files)

    async def keep_here(self, files):
        """On a computer the teacher says where."""
        if len(files) == 1:
            path = await self.app.picker.save_file(file_name=files[0].name, allowed_extensions=[files[0].suffix[1:]],
                                                   file_type=ft.FilePickerFileType.CUSTOM)
            places = [Path(path)] if path else []
        else:
            folder = await self.app.picker.get_directory_path()
            places = [Path(folder) / f.name for f in files] if folder else []
        for file, place in zip(files, places):
            shutil.copyfile(file, place)
        if places:
            self.app.say("اتحفظ.")

    async def share(self, files=None):
        files = files or await self.app.wait("بجهّز الملف…", self.files())
        await self.app.sharer.share_files([ft.ShareFile.from_path(str(file), name=file.name) for file in files])

    async def print(self):
        path = await self.app.wait("بجهّز الملف…", self.pdf())
        sheets = self.sheets[self.which]
        lying = sum(s.size[0] > s.size[1] for s in sheets) * 2 > len(sheets)
        if await self.app.device.print(self.name, str(path), len(sheets), lying):
            return
        if not hasattr(os, "startfile"):
            self.app.say("الجهاز ده مفيهوش طباعة. احفظ الملف واطبعه من جهاز تاني.")
            return
        os.startfile(path)  # Windows opens it in the program that shows PDFs, which has its own print button
        self.app.say("الملف اتفتح. اطبعه من البرنامج اللي فتحه.")
