"""The trial and the codes. Run: python tests/test_license.py"""
import base64
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from license import DAY, MADE, TRIAL, Till, _number, device_id, opens, short_code, step  # noqa: E402

# Made by the seller's own scripts (scripts/license-keygen.mjs) with a key thrown away afterwards.
DEVICE, SECRET, SHORT = "ABCD-EFGH-JKLM-NPQR", "00112233445566778899aabbccddeeff", "YAS-SSP3-KW7C-MCVE-E3WC"
PUBLIC = _number("4Qru2acPnUxB4xse6WH8RbWayZmdawp4AXenCRzl8jE"), _number("ycwgV-2NwgHTjntmuqsUzsCboTI5yUuGDw2F6ylodCU")
LONG = "YAS-z9OELylvOt83OxSLliYOcUODpf-Sws4s9Yfd-gCJu1VrEF3EURfV0B-DSN-m_ZGm08PfiYPyW-7pcQj8kbafoQ"
HOUR, START, OLD = 3600, MADE + 10 * DAY + 5000, 1577836800  # OLD is 2020-01-01


class Device:
    """Keeps the mark as the board does: one bit at a time, and never changed again."""

    def __init__(self):
        self.day = -1

    async def identity(self):
        return "android:0123456789abcdef"

    async def first_day(self, tag, day):
        assert tag == "XC5FDKPG"
        if day >= 0 > self.day:
            self.day = day
        return self.day


class LicenseTest(unittest.IsolatedAsyncioTestCase):
    def test_codes_agree_with_the_sellers_scripts(self):
        self.assertEqual(device_id("android:0123456789abcdef"), "XC5F-DKPG-4IH5-KAF6")
        self.assertEqual(short_code(DEVICE, SECRET), SHORT)
        for typed in (SHORT, SHORT.lower().replace("-", " "), SHORT[4:].replace("O", "0").replace("I", "1")):
            self.assertTrue(opens(DEVICE, typed, SECRET))
        for device, code, secret in (("ABCD-EFGH-JKLM-NPQS", SHORT, SECRET), (DEVICE, SHORT[:-1] + "A", SECRET), (DEVICE, "", SECRET),
                                     (DEVICE, "YAS-1234", SECRET), (DEVICE, "كود", SECRET), (DEVICE, SHORT, "")):
            self.assertFalse(opens(device, code, secret))
        self.assertTrue(opens(DEVICE, f" {LONG[:30]}\n{LONG[30:]} ", public=PUBLIC))
        self.assertFalse(opens("ABCD-EFGH-JKLM-NPQS", LONG, public=PUBLIC))
        self.assertFalse(opens(DEVICE, LONG[:-4] + "AAAA", public=PUBLIC))
        self.assertFalse(opens(DEVICE, LONG))
        self.assertFalse(opens(DEVICE, "YAS-" + base64.urlsafe_b64encode(bytes(64)).decode(), public=PUBLIC))

    @staticmethod
    def left(*times):
        kept = {}
        for now in times:
            kept = step(kept, now)
        return TRIAL - kept["used"]

    def test_three_days_open_or_closed(self):
        self.assertGreater(self.left(START, START + 2 * DAY), 0)
        self.assertLessEqual(self.left(START, START + 3 * DAY + HOUR), 0)

    def test_wrong_clock(self):
        self.assertGreater(self.left(START, START + 2 * HOUR, OLD), 2 * DAY)  # an old date does not end the trial
        self.assertLessEqual(self.left(START, START + HOUR, *(OLD + h * HOUR for h in range(81))), 0)  # or stretch it
        self.assertAlmostEqual(self.left(START, START + HOUR, OLD, OLD + 5 * HOUR, START + 7 * HOUR) / HOUR, 72 - 10, delta=3)
        self.assertEqual(self.left(OLD, OLD + 2 * HOUR, START, START + HOUR), TRIAL - 3 * HOUR)  # set right after the first visit
        self.assertLessEqual(self.left(*(OLD + h * HOUR for h in range(81))), 0)

    async def test_reinstalling_does_not_start_again(self):
        device = Device()
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            till = Till(Path(first), device)
            self.assertEqual((await till.look(now=START)).days, 3)
            await till.mark()
            self.assertEqual(device.day, 10)
            till = Till(Path(first), device)
            self.assertAlmostEqual((await till.look(now=START + DAY)).left, 2 * DAY, delta=2)
            await till.mark()
            self.assertEqual(device.day, 10)
            found = await Till(Path(second), device).look(now=START + 4 * DAY)
            self.assertFalse(found.open)
            # Reinstalled at once, or while the clock is wrong, the rest of the trial is still there.
            for now, days in ((START + 60, 3), (START + DAY, 2), (OLD, 3)):
                with tempfile.TemporaryDirectory() as third:
                    self.assertEqual((await Till(Path(third), device).look(now=now)).days, days)
            self.assertFalse((await till.look("YAS-1234", START + 4 * DAY)).open)

    async def test_code_is_remembered(self):
        with tempfile.TemporaryDirectory() as root:
            till = Till(Path(root), Device())
            await till.look(now=START)
            with mock.patch("license.opens", lambda device, code: "".join(code.split()) == "GOOD"):
                self.assertTrue((await till.look("GO OD", START + 9 * DAY)).active)
                self.assertTrue((await Till(Path(root), Device()).look(now=START + 90 * DAY)).open)
            self.assertFalse((await till.look(now=START + 90 * DAY)).open)


if __name__ == "__main__":
    unittest.main()
