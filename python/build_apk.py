"""Builds the Android app: python build_apk.py            -> YAS-PDF-Studio-<version>.apk in the project root, for boards
                           python build_apk.py --emulator -> emulator.apk in the tools folder, for testing here

Flutter, the Android SDK and every cache live in D:/android-build-tools, so drive C stays free.
"""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOLS = Path("D:/android-build-tools")
emulator = "--emulator" in sys.argv
VERSION = re.search(r'"(.+)"', (HERE / "src" / "version.py").read_text().splitlines()[1])[1]
assert f'version = "{VERSION}"' in (HERE / "pyproject.toml").read_text("utf-8"), "pyproject.toml has another version"
major, minor, patch = map(int, VERSION.split("."))

env = dict(os.environ)
env.update(
    USERPROFILE=str(TOOLS),  # flet installs Flutter under the user's folder
    APPDATA=str(TOOLS / "AppData" / "Roaming"),  # its own Flutter settings, not the ones saved on this computer
    LOCALAPPDATA=str(TOOLS / "AppData" / "Local"),
    ANDROID_HOME=str(TOOLS / "sdk"),
    GRADLE_USER_HOME=str(TOOLS / "gradle"),
    PUB_CACHE=str(TOOLS / "pub"),
    FLET_CACHE_DIR=str(TOOLS / "flet-cache"),
    PIP_CACHE_DIR=str(TOOLS / "pip"),
    TEMP=str(TOOLS / "tmp"),
    TMP=str(TOOLS / "tmp"),
    JAVA_HOME=os.environ.get("JAVA_HOME") or r"C:\Program Files\Eclipse Adoptium\jdk-17.0.20.101-hotspot",
    PYTHONUTF8="1",
    # Otherwise Gradle and Kotlin stay in memory after the build, holding several GB.
    GRADLE_OPTS="-Dorg.gradle.daemon=false -Dkotlin.compiler.execution.strategy=in-process",
)
for folder in ("APPDATA", "LOCALAPPDATA", "TEMP"):
    os.makedirs(env[folder], exist_ok=True)
env["PATH"] = str(TOOLS / "flutter" / "3.47.9" / "bin") + os.pathsep + env["PATH"]
command = [str(HERE / ".venv/Scripts/flet.exe"), "build", "apk", str(HERE), "--yes", "-vv",
           "--build-version", VERSION, "--build-number", str(major * 10000 + minor * 100 + patch)]
if emulator:
    # PyPI has no x86_64 build of pypdfium2, so the emulator gets one made from the same PDFium.
    env["PIP_FIND_LINKS"] = str(TOOLS / "emulator-wheels")
    command += ["--arch", "x86_64"]
# Signed like the first app, from the same file. Android gives a device's number by who signed the app, so the number and
# the activation codes of a board stay the same. An app signed by another key does not install over this one.
own = dict(line.split("=", 1) for line in (HERE.parent / "keystore.properties").read_text().splitlines() if "=" in line)
own = {name.strip(): value.strip() for name, value in own.items()}
env.update(
    FLET_ANDROID_SIGNING_KEY_STORE=str(HERE.parent / Path(own["storeFile"]).name),
    FLET_ANDROID_SIGNING_KEY_STORE_PASSWORD=own["storePassword"],
    FLET_ANDROID_SIGNING_KEY_PASSWORD=own["keyPassword"],
    FLET_ANDROID_SIGNING_KEY_ALIAS=own["keyAlias"],
)
# The secret behind the short activation codes goes into the app, but never stays in the source.
secret = HERE / "src" / "short_secret.py"
try:
    secret.write_text(f"SECRET = {(HERE.parent / 'license-short-secret.txt').read_text().strip()!r}\n")
    code = subprocess.run(command, cwd=HERE, env=env).returncode
finally:
    secret.unlink(missing_ok=True)
if code:
    sys.exit(code)
built = max((HERE / "build" / "apk").glob("*.apk"), key=lambda f: f.stat().st_mtime)
target = TOOLS / "emulator.apk" if emulator else HERE.parent / f"YAS-PDF-Studio-{VERSION}.apk"
target.parent.mkdir(exist_ok=True)
shutil.copyfile(built, target)
print(f"{target}  {target.stat().st_size / 1e6:.1f} MB")
