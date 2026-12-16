"""Pictures of the sheets, drawn off the screen's thread and kept, so turning a page shows it at once."""
from base64 import b64decode
from collections import OrderedDict

# One clear dot, for a picture that is still being drawn. Flet shows a red box in place of an image with nothing in it.
BLANK = b64decode("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==")


class Pictures:
    def __init__(self, engine, kept=12, draw=lambda sheet, width: sheet.picture(width)):
        self.engine, self.most, self.draw, self.kept = engine, kept, draw, OrderedDict()

    def ready(self, sheet, width):
        return self.kept.get((sheet.id, width))

    def forget(self, sheet):
        """Its paper was changed."""
        for key in [k for k in self.kept if k[0] == sheet.id]:
            del self.kept[key]

    async def get(self, sheet, width) -> bytes:
        key = sheet.id, width
        if key not in self.kept:
            picture = await self.engine.run(self.draw, sheet, width)
            self.kept[key] = picture
            while len(self.kept) > self.most:
                self.kept.popitem(last=False)
            return picture
        self.kept.move_to_end(key)
        return self.kept[key]
