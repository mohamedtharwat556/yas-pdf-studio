"""Runs the studio in a browser at http://localhost:8550, for testing while it is being built."""
import os
import sys
from pathlib import Path

os.environ["FLET_FORCE_WEB_SERVER"] = "true"
sys.path.insert(0, str(Path(__file__).parent / "src"))

import flet  # noqa: E402
import main  # noqa: E402

flet.run(main.main, port=8550, assets_dir=str(Path(main.__file__).parent / "assets"), no_cdn=True)
