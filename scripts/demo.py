#!/usr/bin/env python3
"""Make the demo of TaxVault for the website: python3 scripts/demo.py <new folder>

The demo is a copy of the app that is locked in web/modules/demo.js: it shows the examples only, and
nobody can enter anything. The files in web/ stay as they are.

`npm run demo` shows the same demo on this computer and makes no folder.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
LOCKED = "export const demo = true;"
CHANGES = {
    "modules/demo.js": {"export const demo = false;": LOCKED},
    # The title and the description go to search engines, which do not see that the app is locked.
    "index.html": {
        "<title>TaxVault 2026</title>": "<title>TaxVault 2026 demo</title>",
        "Prepare a 2026 U.S. federal tax return on your own computer. Nothing you type leaves your device.":
            "A demo with the 2026 U.S. federal tax returns of made-up people. You cannot enter your own numbers, and nothing here can be filed.",
        "TaxVault runs entirely in this page and needs JavaScript. Nothing is sent anywhere.": "This demo of TaxVault runs in your browser and needs JavaScript.",
    },
}
LOCAL_SOURCE = r'<p id="source">.*</p>'
SOURCE = '<p><a href="pkg/taxvault-source.zip" download>Download the source code for this build (ZIP)</a></p>'


def changed(name: str, text: str) -> str:
    """One of the files in CHANGES, as it is in the demo."""
    for old, new in CHANGES[name].items():
        if text.count(old) != 1:
            raise ValueError(f"web/{name} has to say this once: {old}\nIf it has changed, change CHANGES in scripts/demo.py too.")
        text = text.replace(old, new)
    return text


def copy(folder: Path, web: Path = WEB) -> None:
    """Writes the demo into a new folder. Stops if the folder is already there."""
    if web.resolve() in folder.resolve().parents:
        raise ValueError("Choose a folder outside web/. All of web/ goes into the demo.")
    files = {name: changed(name, (web / name).read_text(encoding="utf-8")) for name in CHANGES}
    files["licenses.html"], found = re.subn(LOCAL_SOURCE, SOURCE, (web / "licenses.html").read_text(encoding="utf-8"))
    if found != 1:
        raise ValueError("web/licenses.html has no line about the source code that can be replaced.")
    shutil.copytree(web, folder)
    for name, text in files.items():
        (folder / name).write_text(text, encoding="utf-8")
    # Asks GitHub Pages to serve the files as they are.
    (folder / ".nojekyll").touch()


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1].startswith("-"):
        print(__doc__, file=sys.stderr)
        return 2
    folder = Path(sys.argv[1])
    if not (WEB / "pkg" / "taxvault_wasm_bg.wasm").exists():
        print("The calculation engine is not built yet. Run: npm run build", file=sys.stderr)
        return 1
    try:
        copy(folder)
    except (OSError, ValueError) as problem:
        print(problem, file=sys.stderr)
        return 1
    # The license asks for the source code of exactly this build.
    source = folder.resolve() / "pkg" / "taxvault-source.zip"
    subprocess.run(["git", "archive", "--format=zip", "--prefix=taxvault/", f"--output={source}", "HEAD"], cwd=ROOT, check=True)
    print(f"The demo is in {folder}. The source code that comes with it is the last commit.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
