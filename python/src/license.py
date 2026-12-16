"""Selling the app: three days to try it on the real board, then one activation code for each device.

The codes are the ones the first app uses, made by the same scripts, so a board that was activated stays activated.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import re
import time
from dataclasses import dataclass
from pathlib import Path

try:
    from short_secret import SECRET  # written by build_apk.py while it builds, and never kept in the source
except ImportError:
    SECRET = ""

TRIAL, DAY, SLACK = 3 * 86400, 86400, 2 * 3600
MADE = 1796083200  # 2026-12-01: a clock that says earlier than this is wrong, as after a power cut
MASTER = "18aebb4ba81daf616f4bfd612ee1946f9935ba222bb5f99a375c37c8a1d20984"  # fingerprint of the seller's own code

# The curve P-256, and the public half of the key that signs the long codes.
P = 2**256 - 2**224 + 2**192 + 2**96 - 1
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
     0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


def _number(text):
    return int.from_bytes(base64.urlsafe_b64decode(text + "=" * (-len(text) % 4)))


PUBLIC = _number("zzdFeP1Hf58CT1cTARzTUJk9QeNAeujtiKIdVENwBGM"), _number("OedLio1ocwo6CfK5VN5dtjX-lMKzek90qOjDqAsiQwI")


def _add(a, b):
    if a is None or b is None:
        return a or b
    (x1, y1), (x2, y2) = a, b
    if x1 == x2:
        if (y1 + y2) % P == 0:
            return None
        slope = (3 * x1 * x1 - 3) * pow(2 * y1, -1, P)
    else:
        slope = (y2 - y1) * pow(x2 - x1, -1, P)
    x = (slope * slope - x1 - x2) % P
    return x, (slope * (x1 - x) - y1) % P


def _times(k, point):
    out = None
    while k:
        if k & 1:
            out = _add(out, point)
        point, k = _add(point, point), k >> 1
    return out


def signed(message: bytes, signature: bytes, public=PUBLIC):
    """Whether the holder of the private key signed this."""
    if len(signature) != 64:
        return False
    r, s = int.from_bytes(signature[:32]), int.from_bytes(signature[32:])
    if not (0 < r < N and 0 < s < N):
        return False
    e, w = int.from_bytes(hashlib.sha256(message).digest()), pow(s, -1, N)
    at = _add(_times(e * w % N, G), _times(r * w % N, public))
    return at is not None and at[0] % N == r


def _letters(digest):
    return base64.b32encode(digest).decode()[:16]


def _groups(text):
    return "-".join(text[i:i + 4] for i in range(0, 16, 4))


def device_id(source):
    """Sixteen letters and digits, short enough to read out over the phone, and always the same for one device."""
    return _groups(_letters(hashlib.sha256(f"yas-device|{source}".encode()).digest()))


def short_code(device, secret):
    return "YAS-" + _groups(_letters(hmac.digest(bytes.fromhex(secret), f"YAS2|{device}".encode(), "sha256")))


def _plain(code):
    """A short code however it was typed: small letters, no dashes, 0 for O, 1 for I."""
    text = re.sub("[^A-Z0-9]", "", code.upper()).removeprefix("YAS")
    return text.translate(str.maketrans("018", "OIB"))


def opens(device, code, secret=SECRET, public=PUBLIC):
    """Whether this code activates this device."""
    code = "".join(code.split())
    if 0 < len(code) <= 64 and hashlib.sha256(f"yas-master|{code.lower()}".encode()).hexdigest() == MASTER:
        return True
    if secret and hmac.compare_digest(_plain(code).encode(), _plain(short_code(device, secret)).encode()):
        return True
    if not re.fullmatch("YAS-[A-Za-z0-9_-]{40,}", code):
        return False
    try:
        return signed(f"YAS1|{device}".encode(), base64.urlsafe_b64decode(code[4:] + "=" * (-len(code[4:]) % 4)), public)
    except binascii.Error:
        return False


def step(kept, now):
    """The trial after a visit at this time, counted so that a wrong clock can neither end it nor stretch it.

    `seen` is the latest time ever read, `clock` the reading of the last visit, `used` the seconds counted so far. A clock
    that jumps back counts nothing at the jump, and goes on counting from there. Days since the first visit are the least
    that can have been used, so leaving the app closed does not stop the trial.
    """
    first, seen = kept.get("first") or now, kept.get("seen", 0)
    clock, used = kept.get("clock") or seen or now, kept.get("used", 0)
    if seen < MADE <= now:  # only now is the clock right, so how long it has been since the last visit is not known
        first, clock = now - used, now
    if now >= clock:
        behind = clock < seen - SLACK
        used += now - (seen if behind and now > seen else clock)
    return {**kept, "first": first, "seen": max(seen, now), "clock": now, "used": max(used, now - first)}


@dataclass
class License:
    device: str
    active: bool
    left: float  # seconds of the trial

    @property
    def open(self):
        return self.active or self.left > 0

    @property
    def days(self):
        return int(-(-self.left // DAY))


class Till:
    """Keeps the state of the trial and the code. `device` also keeps the first day, counted from MADE, where uninstalling does not reach."""

    def __init__(self, root: Path, device):
        self.path, self.device, self.id, self.marked = root / "license.json", device, None, False

    @property
    def tag(self):
        return self.id.replace("-", "")[:8]

    def _read(self):
        try:
            kept = json.loads(self.path.read_text())
            return kept if isinstance(kept, dict) else {}
        except (OSError, ValueError):
            return {}

    async def look(self, code=None, now=None) -> License:
        """Where the trial stands. A code that fits this device is kept, and opens the app for good."""
        now = now or time.time()
        if not self.id:
            self.id = device_id(await self.device.identity())
        kept = self._read()
        if not kept:
            day = await self.device.first_day(self.tag, -1)
            if day >= 0:
                kept = {"first": MADE + day * DAY, "seen": MADE + day * DAY}
        kept = step(kept, now)
        if code and opens(self.id, code):
            kept["code"] = "".join(code.split())
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps(kept))
        temp.replace(self.path)
        return License(self.id, bool(kept.get("code")) and opens(self.id, kept["code"]), max(0, TRIAL - kept["used"]))

    async def mark(self):
        """Keeps the first day where uninstalling does not reach. It takes a moment, so it is done once the app is open."""
        first = self._read().get("first", 0)
        if not self.marked and first >= MADE:
            self.marked = True
            await self.device.first_day(self.tag, int((first - MADE) // DAY))
