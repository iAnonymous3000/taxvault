#!/usr/bin/env python3
"""Decide whether this copy of TaxVault may be published for other people.

    python3 scripts/release_gate.py                 is it ready?
    python3 scripts/release_gate.py tax_review      the text that a reviewer signs

It passes only when people, by name, have checked the tax tables, the tax logic and the
privacy of the app, when every rule and IRS form in the build is final, and when nothing has
changed since they looked. The names live in docs/release-signoff.toml and in the header of
each file in tax-table/. Only a person who did the review may fill them in, and that person
signs the record with an SSH key. docs/release-signers lists whose keys count, and for what.

Preparing your own return on your own computer does not need this. The app tells every user
what has not been reviewed.
"""

from __future__ import annotations

import hashlib
import json
import re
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
SIGNERS = "docs/release-signers"
RECORDS = {
    "tax_review": ("a tax professional's review", ("reviewer", "qualification", "scope", "commit")),
    "privacy_review": ("a privacy and security review", ("reviewer", "qualification", "scope", "commit")),
    "approval": ("an approval to publish", ("approver", "commit")),
}
TAX_PROFESSIONAL = re.compile(r"\b(CPA|certified public accountant|enrolled agent|EA|attorney)\b", re.I)
PLACEHOLDER = re.compile(r"\W*(tbd|tba|todo|to do|n/?a|none|unknown|placeholder|example|test|name|x+)?\W*", re.I)
# The lines in the header of a table that a review changes.
REVIEW_LINES = tuple(f"# verification.{key}=" for key in ("status", "reviewed_by", "reviewed_at", "reviewed_rows"))


class GitError(Exception):
    """Git gave no answer, so nobody knows what changed."""


def signature_file(section: str) -> str:
    return SIGNOFF.replace(".toml", f".{section}.sig")


def is_date(value: object) -> bool:
    try:
        return date.fromisoformat(str(value)) <= date.today()
    except ValueError:
        return False


def named(entry: dict, *keys: str) -> bool:
    return not any(PLACEHOLDER.fullmatch(str(entry.get(key, ""))) for key in keys)


def statement(section: str, entry: dict) -> bytes:
    """What the person signs: every field of the record, in the order of the file."""
    fields = {key: str(value) for key, value in entry.items()}
    return (json.dumps({"TaxVault release record": section, **fields}, indent=2, ensure_ascii=False) + "\n").encode()


def signed_by(root: Path, person: str, role: str, signature: str, content: bytes) -> bool:
    """Whether the person signed exactly this, with a key that docs/release-signers lists for the role."""
    signers, proof = root / SIGNERS, root / signature
    if not signers.is_file() or not proof.is_file():
        return False
    words = ["ssh-keygen", "-Y", "verify", "-f", str(signers), "-I", person, "-n", f"{role}@taxvault", "-s", str(proof)]
    return subprocess.run(words, input=content, capture_output=True).returncode == 0


def without_review(text: str) -> str:
    """A table without the header lines that record who checked it."""
    return "".join(line for line in text.splitlines(keepends=True) if not line.startswith(REVIEW_LINES))


def fingerprint(text: str) -> str:
    return hashlib.sha256(without_review(text).encode()).hexdigest()[:16]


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
        elif not named(notes, "verification.reviewed_by") or not is_date(notes.get("verification.reviewed_at")):
            out.append(f"{path.name} does not name its reviewer and date")
        elif notes.get("verification.reviewed_rows") != fingerprint(text):
            out.append(f"{path.name} is not the table that was reviewed. For this one, reviewed_rows is {fingerprint(text)}")
        elif not signed_by(root, notes["verification.reviewed_by"], "table_review", f"tax-table/{path.name}.sig", path.read_bytes()):
            out.append(f"{path.name} is not signed by {notes['verification.reviewed_by']}")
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
    for section, (words, keys) in RECORDS.items():
        entry = record.get(section, {})
        if not named(entry, *keys) or not is_date(entry.get("date")):
            out.append(f"{words} is not recorded")
            continue
        person, commit = str(entry[keys[0]]), str(entry["commit"])
        if section == "tax_review" and not TAX_PROFESSIONAL.search(str(entry["qualification"])):
            out.append(f"{words} has to come from a CPA, an enrolled agent or a tax attorney")
        if not signed_by(root, person, section, signature_file(section), statement(section, entry)):
            out.append(f"{words} is not signed by {person}")
        # A name such as main or HEAD moves on with every change, and would always look unchanged.
        if not re.fullmatch(r"[0-9a-f]{40}", commit):
            out.append(f"{words} has to name a commit by all 40 characters of its ID, not {commit}")
            continue
        try:
            changed = changed_since(commit)
        except GitError as error:
            out.append(f"Git cannot tell what changed after {words}: {error}")
            continue
        if changed is None:
            out.append(f"the commit of {words}, {commit}, is not in this history")
        elif changed:
            out.append(f"{len(changed)} file(s) changed after {words}, starting with {changed[0]}")
    return out


def git_changes(root: Path):
    signatures = {signature_file(section) for section in RECORDS}

    def git(*words: str, failure_is_no: bool = False) -> str | None:
        result = subprocess.run(["git", *words], cwd=root, capture_output=True, text=True)
        if result.returncode == 0:
            return result.stdout
        if failure_is_no:
            return None
        raise GitError(result.stderr.strip() or f"git {words[0]} failed")

    def only_records_a_review(commit: str, name: str) -> bool:
        if name == SIGNOFF or name in signatures or re.fullmatch(r"tax-table/[^/]+_table\.csv\.sig", name):
            return True
        if not re.fullmatch(r"tax-table/[^/]+_table\.csv", name):
            return False
        before, after = (git("show", f"{at}:{name}", failure_is_no=True) for at in (commit, "HEAD"))
        return before is not None and after is not None and without_review(before) == without_review(after)

    def changed_since(commit: str) -> list[str] | None:
        """Files that changed, except for what only records a review."""
        found = git("rev-parse", "--verify", "--quiet", f"{commit}^{{commit}}", failure_is_no=True)
        if found is None or found.strip() != commit or git("merge-base", "--is-ancestor", commit, "HEAD", failure_is_no=True) is None:
            return None
        changed = git("diff", "--name-only", "--no-renames", commit, "HEAD", "--").splitlines()
        # What is not committed yet would be published too.
        waiting = [line[3:] for line in git("status", "--porcelain").splitlines()]
        return [name for name in changed if not only_records_a_review(commit, name)] + waiting

    return changed_since


def check(root: Path, changed_since=None) -> dict[str, list[str]]:
    return {
        "Tax tables checked by a named person": table_problems(root),
        "Every rule comes from a final document": rule_problems(root),
        "Every IRS form is final": form_problems(root),
        "Reviews and approval recorded": signoff_problems(root, changed_since or git_changes(root)),
    }


def main() -> int:
    if len(sys.argv) > 1:
        if len(sys.argv) > 2 or sys.argv[1] not in RECORDS:
            sys.exit(f"The records to sign are {', '.join(RECORDS)}.")
        sys.stdout.buffer.write(statement(sys.argv[1], tomllib.loads((ROOT / SIGNOFF).read_text()).get(sys.argv[1], {})))
        return 0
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
