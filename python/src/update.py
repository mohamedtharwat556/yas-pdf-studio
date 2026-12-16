"""Looks for a newer version among the releases. Nothing about the board or its lessons is sent."""
from dataclasses import dataclass

import httpx

from version import VERSION

REPO = "mohamedtharwat556/yas-pdf-studio"
LATEST = f"https://api.github.com/repos/{REPO}/releases/latest"
FILES = f"https://github.com/{REPO}/releases/download/"


@dataclass
class Newer:
    version: str
    link: str  # its file for Android


def number(version):
    """(0, 6, 0) of "v0.6.0"."""
    return tuple(int(part) for part in version.lstrip("v").split("."))


def newer(release, than=VERSION):
    """What GitHub says of the last release, if it is worth downloading."""
    link = next((file["browser_download_url"] for file in release["assets"] if file["name"].endswith(".apk")), "")
    if link.startswith(FILES) and number(release["tag_name"]) > number(than):
        return Newer(release["tag_name"].lstrip("v"), link)
    return None


async def look():
    """(whether it could be found out, what is newer). Most boards have no internet most of the time."""
    try:
        async with httpx.AsyncClient(timeout=10, headers={"User-Agent": "YAS-PDF-Studio"}) as web:
            answer = await web.get(LATEST)
            answer.raise_for_status()
            return True, newer(answer.json())
    except (httpx.HTTPError, OSError, ValueError, KeyError, TypeError):
        return False, None
