"""Teaches the board what the teacher's hand looks like, so that the hand itself wipes."""
import asyncio
import statistics

NUMBERS = "٠١٢٣"
TIP, BACK, HAND = "ارسم خط بسنّ القلم", "ارسم خط بضهر القلم", "امسح بضهر إيدك، زي ما بتمسح السبورة"


def told_apart(pens, hands):
    """(width of a contact, touches at once) from which it is the hand, each 0 when it tells nothing.

    Both are lists of [thinnest, widest, touches at once], one for each line or wipe.
    """
    pen, hand = max(p[0] for p in pens), statistics.median(h[1] for h in hands)
    # A pen that says it is a pen has no width, and then a finger has to stay clear of the hand too.
    size = 0 if hand <= max(pen * 1.4, 1) else (pen + hand) / 2 if pen else hand * 0.6
    most, many = max(p[2] for p in pens), statistics.median_low(h[2] for h in hands)
    return size, max(3, most + 1) if many >= 3 and many > most else 0


class Hand:
    PATIENCE = 30  # seconds without a wipe, before it is said that the board does not feel the hand

    def __init__(self, desk):
        self.desk, self.steps, self.seen, self.waiting = desk, [], [], None

    def begin(self):
        """Three lines with each end of the pen the board knows, then three wipes."""
        desk = self.desk
        desk.kit.hold(desk.board)
        desk.trial, desk.board.learning = [], True
        self.steps, self.seen = [TIP, *([BACK] if desk.kit.back_size else []), HAND], []
        self._ask()
        desk.refresh()

    @property
    def going(self):
        return self.desk.board.learning

    def _ask(self):
        step, done = divmod(len(self.seen), 3)
        self.desk.say_above(f"{self.steps[step]} ({NUMBERS[done + 1]} من ٣)")
        if self.steps[step] == HAND:
            if self.waiting:
                self.waiting.cancel()
            self.waiting = asyncio.create_task(self._wait())

    async def _wait(self):
        seen = self.seen
        await asyncio.sleep(self.PATIENCE)
        if self.going and seen is self.seen:
            self._end("السبورة دي مش حاسّة بإيدك. امسح بالممحاة اللي في البار.")

    def sample(self, e):
        if not self.going:
            return
        self.seen.append(e.data)
        if len(self.seen) < 3 * len(self.steps):
            self._ask()
            self.desk.page.update()
            return
        kit = self.desk.kit
        kit.hand_size, kit.hand_touches = told_apart(self.seen[:-3], self.seen[-3:])
        self._end("تمام. امسح بضهر إيدك في أي وقت، من غير ما تغيّر القلم." if kit.hand else
                  "السبورة دي مش بتفرّق بين إيدك والقلم. امسح بالممحاة اللي في البار.")

    def _end(self, text):
        self.desk.tools_changed()
        self.desk.app.say(text)

    def forget(self):
        self.desk.kit.hand_size, self.desk.kit.hand_touches = 0, 0
        self._end("المسح بضهر الإيد وقف. تقدر ترجّعه من نفس القايمة.")
