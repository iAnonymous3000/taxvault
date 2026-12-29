"""The gate has to stay shut until people have signed, and shut again after a change."""

import json
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import release_gate  # noqa: E402

COMMIT = "0123456789abcdef0123456789abcdef01234567"
REVIEW = f'reviewer = "R. Example"\nqualification = "Enrolled agent"\nscope = "All of it"\ncommit = "{COMMIT}"\ndate = "2026-12-01"\n'
ROWS = "at,to\n0,1\n"
SOURCE = "# source=https://www.irs.gov/pub/irs-pdf/p1040.pdf\n"
# Documents the IRS had only posted as drafts. Take one out when its final edition is read in.
DRAFTS = [
    "Instructions for Form 1040 (2026)", "Instructions for Form 1040-NR (2026)", "Instructions for Schedule A (2026)",
    "Schedule A (Form 1040) 2026", "Form 8960 (2026) and instructions", "Form 8962 (2026) and instructions", "Form 8995 (2026)",
]


def records(commit=COMMIT):
    review = REVIEW.replace(COMMIT, commit)
    return f'[tax_review]\n{review}[privacy_review]\n{review}[approval]\napprover = "A. Example"\ncommit = "{commit}"\ndate = "2026-12-02"\n'


class Gate(unittest.TestCase):
    """The people here are invented, and their keys exist only while the tests run."""

    @classmethod
    def setUpClass(cls):
        holder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(holder.cleanup)
        cls.keys = {name: Path(holder.name) / name for name in ("reviewer", "approver", "stranger")}
        for key in cls.keys.values():
            subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", str(key)], check=True)

    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name)
        for folder in ("tax-table", "rules", "docs", "web/forms/2026"):
            (self.root / folder).mkdir(parents=True)
        self.signers(("R. Example", "tax_review", "reviewer"), ("R. Example", "privacy_review", "reviewer"),
                     ("R. Example", "table_review", "reviewer"), ("A. Example", "approval", "approver"))
        self.table("human_verified", "R. Example", "2026-12-01")
        (self.root / "rules/federal.toml").write_text('[a]\nsource = "x"\nstatus = "final"\n')
        self.forms("final")
        self.record(records())

    def signers(self, *people):
        lines = [f'"{name}" namespaces="{role}@taxvault" {self.keys[key].with_suffix(".pub").read_text()}' for name, role, key in people]
        (self.root / "docs/release-signers").write_text("# Invented people\n" + "".join(lines))

    def sign(self, name, role, key, content):
        words = ["ssh-keygen", "-q", "-Y", "sign", "-f", str(self.keys[key]), "-n", f"{role}@taxvault"]
        (self.root / name).write_bytes(subprocess.run(words, input=content, capture_output=True, check=True).stdout)

    def table(self, status, who, when, rows=ROWS, source=SOURCE, key="reviewer"):
        notes = {"status": status, "reviewed_by": who, "reviewed_at": when, "reviewed_rows": release_gate.fingerprint(SOURCE + ROWS)}
        path = self.root / "tax-table/x_table.csv"
        path.write_text(source + "".join(f"# verification.{key}={value}\n" for key, value in notes.items()) + rows)
        self.sign("tax-table/x_table.csv.sig", "table_review", key, path.read_bytes())

    def forms(self, status):
        (self.root / "web/forms/2026/maps.json").write_text(json.dumps({"forms": {"f1040": {"title": "Form 1040", "status": status}}}))

    def record(self, text, **keys):
        """Writes the records, and signs each one with the key of its person or with another key."""
        (self.root / "docs/release-signoff.toml").write_text(text)
        for section, entry in tomllib.loads(text).items():
            key = keys.get(section, "approver" if section == "approval" else "reviewer")
            self.sign(f"docs/release-signoff.{section}.sig", section, key, release_gate.statement(section, entry))

    def problems(self, changed=()):
        found = release_gate.check(self.root, lambda commit: None if changed is None else list(changed))
        return [problem for group in found.values() for problem in group]

    def test_opens_when_everything_is_signed(self):
        self.assertEqual(self.problems(), [])

    def test_a_table_needs_a_named_person(self):
        for status, who, when in (("machine_checked", "R", "2026-12-01"), ("human_verified", "", "2026-12-01"), ("human_verified", "R", "")):
            self.table(status, who, when)
            self.assertEqual(len(self.problems()), 1, (status, who, when))
        self.table("human_verified", "R. Example", "2026-12-01", "at,to\n0,2\n")
        self.assertIn("is not the table that was reviewed", self.problems()[0])
        self.table("human_verified", "R. Example", "2026-12-01", source="# source=https://example.com/table.pdf\n")
        self.assertIn("is not the table that was reviewed", self.problems()[0])

    def test_a_name_counts_only_with_the_signature_of_that_person(self):
        for section in release_gate.RECORDS:
            self.record(records(), **{section: "stranger"})
            self.assertEqual(len(self.problems()), 1, section)
            self.assertIn("is not signed by", self.problems()[0])
        # The reviewer is on the list, but not as the one who approves.
        self.record(records().replace("A. Example", "R. Example"), approval="reviewer")
        self.assertIn("an approval to publish is not signed by R. Example", self.problems())
        self.record(records())
        self.assertEqual(self.problems(), [])
        self.table("human_verified", "R. Example", "2026-12-01", key="stranger")
        self.assertEqual(self.problems(), ["x_table.csv is not signed by R. Example"])

    def test_a_signature_covers_every_word(self):
        text = (self.root / "docs/release-signoff.toml").read_text()
        for old, new in (("All of it", "Only the rates"), ("Enrolled agent", "CPA"), ("2026-12-01", "2026-12-03"), (COMMIT, COMMIT[::-1])):
            (self.root / "docs/release-signoff.toml").write_text(text.replace(old, new))
            self.assertIn("a tax professional's review is not signed by R. Example", self.problems(), old)
        (self.root / "docs/release-signoff.toml").write_text(text)
        self.assertEqual(self.problems(), [])
        table = self.root / "tax-table/x_table.csv"
        table.write_text(table.read_text().replace("2026-12-01", "2026-12-03"))
        self.assertEqual(self.problems(), ["x_table.csv is not signed by R. Example"])

    def test_nobody_counts_without_the_list_or_the_signature(self):
        for name in ("docs/release-signoff.approval.sig", "tax-table/x_table.csv.sig", "docs/release-signers"):
            path = self.root / name
            text = path.read_bytes()
            path.unlink()
            self.assertEqual(len(self.problems()), 4 if name.endswith("signers") else 1, name)
            path.write_bytes(text)
        self.assertEqual(self.problems(), [])

    def test_a_placeholder_is_not_a_record(self):
        for old in ("R. Example", "Enrolled agent", "All of it"):
            for new in ("", "TBD", "n/a", "-", "xxx", "Placeholder"):
                self.record(records().replace(old, new, 1))
                self.assertIn("a tax professional's review is not recorded", self.problems(), (old, new))
        self.record(records().replace("Enrolled agent", "Good with numbers", 1))
        self.assertIn("has to come from a CPA, an enrolled agent or a tax attorney", self.problems()[0])

    def test_a_commit_has_to_be_named_by_its_whole_id(self):
        for commit in ("main", "HEAD", "HEAD~1", "v1.0", COMMIT[:12], COMMIT.upper(), COMMIT + "0"):
            self.record(records(commit))
            self.assertEqual(len(self.problems()), 3, commit)
            self.assertIn("all 40 characters", self.problems()[0])

    def test_drafts_keep_it_shut(self):
        self.forms("draft")
        (self.root / "rules/federal.toml").write_text('[a]\nsource = "x"\nstatus = "draft"\n')
        self.assertEqual(len(self.problems()), 2)

    def test_every_signature_counts(self):
        self.record("")
        self.assertEqual(len(self.problems()), 3)
        (self.root / "docs/release-signoff.toml").unlink()
        self.assertEqual(len(self.problems()), 1)

    def test_a_later_change_shuts_it_again(self):
        self.assertEqual(len(self.problems(["web/app.js"])), 3)
        self.assertEqual(len(self.problems(None)), 3)

    def test_only_the_records_may_change_after_a_review(self):
        """Also in a copy whose Git data is damaged: no answer is not the same as no change."""
        def git(*words):
            who = ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false"]
            return subprocess.run(["git", *who, *words], cwd=self.root, check=True, capture_output=True, text=True).stdout.strip()

        def commit():
            git("add", "-A")
            git("commit", "--quiet", "-m", "x")
            return git("rev-parse", "HEAD")

        def later():
            return release_gate.signoff_problems(self.root, release_gate.git_changes(self.root))

        git("init", "--quiet")
        for name in ("tax-table/x_table.csv.sig", *(release_gate.signature_file(section) for section in release_gate.RECORDS)):
            (self.root / name).unlink()
        self.table("machine_checked", "", "")
        reviewed = commit()
        self.record(records(reviewed))
        self.table("human_verified", "R. Example", "2026-12-01")
        approved = commit()
        self.assertEqual(later(), [])
        # A new file counts as well, and so does a change to the list of those who may sign.
        for name in ("web/app.js", "docs/release-signers"):
            (self.root / name).write_text("new")
            self.assertEqual(len([problem for problem in later() if f"starting with {name}" in problem]), 3, "not committed yet")
            commit()
            self.assertEqual(len([problem for problem in later() if f"starting with {name}" in problem]), 3, name)
            git("reset", "--quiet", "--hard", approved)
        for change in ({"rows": "at,to\n0,2\n"}, {"source": "# source=https://example.com/table.pdf\n"}):
            self.table("human_verified", "R. Example", "2026-12-01", **change)
            self.assertEqual(len(later()), 3, "not committed yet")
            commit()
            self.assertIn("starting with tax-table/x_table.csv", later()[0])
            git("reset", "--quiet", "--hard", approved)
        self.assertEqual(later(), [])
        # The ID of something else in the history, here the tree of the commit.
        self.record(records(git("rev-parse", f"{reviewed}^{{tree}}")))
        self.assertEqual(len([problem for problem in later() if "is not in this history" in problem]), 3)
        git("reset", "--quiet", "--hard", approved)
        (self.root / ".git/index").write_text("damaged")
        self.assertEqual(len([problem for problem in later() if "Git cannot tell what changed" in problem]), 3)

    def test_rules_say_when_they_rest_on_a_draft(self):
        for path in sorted((ROOT / "rules").glob("*.toml")):
            for name, group in tomllib.loads(path.read_text()).items():
                if any(draft in group.get("source", "") for draft in DRAFTS):
                    self.assertEqual(group["status"], "draft", f"{path.name} [{name}]")

    def test_this_repository_is_not_ready(self):
        """Delete this test when a release has really been reviewed and approved."""
        self.assertTrue(any(release_gate.check(ROOT).values()))


if __name__ == "__main__":
    unittest.main()
