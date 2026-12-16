"""Prints the teacher's guide, guide.html, to the PDF that the app opens and the one that is sent to teachers: python guide/make.py"""
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
BROWSERS = ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe")
browser = next(p for root in ("C:/Program Files", "C:/Program Files (x86)") for b in BROWSERS if (p := Path(root, b)).exists())
guide = HERE.parent / "src" / "guide.pdf"
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
    subprocess.run([browser, "--headless=new", "--disable-gpu", f"--user-data-dir={profile}", "--no-pdf-header-footer",
                    "--virtual-time-budget=10000", f"--print-to-pdf={guide}", (HERE / "guide.html").as_uri()], check=True)
shutil.copyfile(guide, HERE.parents[1] / "دليل المدرس - YAS PDF Studio.pdf")
