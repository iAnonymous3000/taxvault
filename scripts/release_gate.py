#!/usr/bin/env python3
"""Decide whether this copy of TaxVault may be published for other people.

    python3 scripts/release_gate.py

It passes only when people, by name, have checked the tax tables, the tax logic and the
privacy of the app, when every rule and IRS form in the build is final, and when nothing has
changed since they looked. The names live in docs/release-signoff.toml and in the header of
each file in tax-table/. Only a person who did the review may fill them in.

Preparing your own return on your own computer does not need this. The app tells every user
what has not been reviewed.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

try:
    import tomllib
except ModuleNotFoundError:  # Python 3.10 and older
    sys.exit("The release gate needs Python 3.11 or newer.")

ROOT = Path(__file__).resolve().parent.parent
SIGNOFF = "docs/release-signoff.toml"


def is_date(value: object) -> bool:
    try:
        return date.fromisoformat(str(value)) <= date.today()
    except ValueError:
        return False


def named(entry: dict, *keys: str) -> bool:
    return all(str(entry.get(key, "")).strip() for key in keys)


def rows_of(text: str) -> str:
    """The rows of a table, without the header lines that record who checked it."""
    return "".join(line for line in text.splitlines(keepends=True) if not line.startswith("#"))


def fingerprint(text: str) -> str:
    return hashlib.sha256(rows_of(text).encode()).hexdigest()[:16]


def table_problems(root: Path) -> list[str]:
    out = []
    tables = sorted((root / "tax-table").glob("*_table.csv"))
    if not tables:
        return ["no tax tables found"]
    for path in tables:
        text = path.read_text()
        notes = dict(line[2:].split("=", 1) for line in text.splitlines() if line.startswith("# ") and "=" in line)
        if notes.get("verification.status") != "human_verified":
            out.append(f"{path.name} is {notes.get('verification.status') or 'unverified'}, not human_verified")
        elif not notes.get("verification.reviewed_by", "").strip() or not is_date(notes.get("verification.reviewed_at")):
            out.append(f"{path.name} does not name its reviewer and date")
        elif notes.get("verification.reviewed_rows") != fingerprint(text):
            out.append(f"{path.name} has other rows than the ones reviewed. For these rows, reviewed_rows is {fingerprint(text)}")
    return out


def rule_problems(root: Path) -> list[str]:
    out = []
    for path in sorted((root / "rules").glob("*.toml")):
        for name, group in tomllib.loads(path.read_text()).items():
            if isinstance(group, dict) and group.get("status", "final") != "final":
                out.append(f"{path.name} [{name}] rests on a draft or an earlier year: {group.get('source', '')}")
    return out


def form_problems(root: Path) -> list[str]:
    out = []
    for path in sorted((root / "web" / "forms").glob("*/maps.json")):
        for form in json.loads(path.read_text())["forms"].values():
            if form["status"] != "final":
                out.append(f"{form['title']} is an IRS draft")
    return out or ([] if list((root / "web" / "forms").glob("*/maps.json")) else ["no IRS forms found"])


def signoff_problems(root: Path, changed_since) -> list[str]:
    path = root / SIGNOFF
    if not path.exists():
        return [f"{SIGNOFF} is missing"]
    record = tomllib.loads(path.read_text())
    out = []
    for section, words, keys in (
        ("tax_review", "a tax professional's review", ("reviewer", "qualification", "scope", "commit")),
        ("privacy_review", "a privacy and security review", ("reviewer", "qualification", "scope", "commit")),
        ("approval", "an approval to publish", ("approver", "commit")),
    ):
        entry = record.get(section, {})
        if not named(entry, *keys) or not is_date(entry.get("date")):
            out.append(f"{words} is not recorded")
            continue
        changed = changed_since(str(entry["commit"]))
        if changed is None:
            out.append(f"the commit of {words}, {entry['commit']}, is not in this history")
        elif changed:
            out.append(f"{len(changed)} file(s) changed after {words}, starting with {changed[0]}")
    return out


def git_changes(root: Path):
    def git(*words: str) -> str | None:
        result = subprocess.run(["git", *words], cwd=root, capture_output=True, text=True)
        return result.stdout if result.returncode == 0 else None

    def same_rows(commit: str, name: str) -> bool:
        before, after = git("show", f"{commit}:{name}"), git("show", f"HEAD:{name}")
        return before is not None and after is not None and rows_of(before) == rows_of(after)

    def changed_since(commit: str) -> list[str] | None:
        """Files that changed, except for the lines that only record a review."""
        if git("merge-base", "--is-ancestor", commit, "HEAD") is None:
            return None
        names = git("diff", "--name-only", commit, "HEAD", "--") or ""
        changed = [name for name in names.splitlines() if name != SIGNOFF]
        # What is not committed yet would be published too.
        waiting = [line[3:] for line in (git("status", "--porcelain", "--untracked-files=no") or "").splitlines()]
        return [name for name in changed if not (name.startswith("tax-table/") and same_rows(commit, name))] + waiting

    return changed_since


def check(root: Path, changed_since=None) -> dict[str, list[str]]:
    return {
        "Tax tables checked by a named person": table_problems(root),
        "Every rule comes from a final document": rule_problems(root),
        "Every IRS form is final": form_problems(root),
        "Reviews and approval recorded": signoff_problems(root, changed_since or git_changes(root)),
    }


def main() -> int:
    blocked = False
    for title, problems in check(ROOT).items():
        print(f"{'BLOCKED' if problems else 'ok     '}  {title}")
        for problem in problems:
            print(f"         - {problem}")
        blocked |= bool(problems)
    print("\nDo not publish this build." if blocked else "\nThis build may be published.")
    return int(blocked)


if __name__ == "__main__":
    sys.exit(main())
