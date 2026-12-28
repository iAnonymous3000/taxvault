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

REVIEW = 'reviewer = "R. Example"\nqualification = "Enrolled agent"\nscope = "All of it"\ncommit = "abc"\ndate = "2026-12-01"\n'
ROWS = "at,to\n0,1\n"
# Documents the IRS had only posted as drafts. Take one out when its final edition is read in.
DRAFTS = [
    "Instructions for Form 1040 (2026)", "Instructions for Form 1040-NR (2026)", "Instructions for Schedule A (2026)",
    "Schedule A (Form 1040) 2026", "Form 8960 (2026) and instructions", "Form 8962 (2026) and instructions", "Form 8995 (2026)",
]


def signed(commit="abc"):
    review = REVIEW.replace("abc", commit)
    return f'[tax_review]\n{review}[privacy_review]\n{review}[approval]\napprover = "A"\ncommit = "{commit}"\ndate = "2026-12-02"\n'


class Gate(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name)
        for folder in ("tax-table", "rules", "docs", "web/forms/2026"):
            (self.root / folder).mkdir(parents=True)
        self.table("human_verified", "R. Example", "2026-12-01")
        (self.root / "rules/federal.toml").write_text('[a]\nsource = "x"\nstatus = "final"\n')
        self.forms("final")
        self.sign(signed())

    def table(self, status, who, when, rows=ROWS):
        notes = {"status": status, "reviewed_by": who, "reviewed_at": when, "reviewed_rows": release_gate.fingerprint(ROWS)}
        header = "".join(f"# verification.{key}={value}\n" for key, value in notes.items())
        (self.root / "tax-table/x_table.csv").write_text(header + rows)

    def forms(self, status):
        (self.root / "web/forms/2026/maps.json").write_text(json.dumps({"forms": {"f1040": {"title": "Form 1040", "status": status}}}))

    def sign(self, text):
        (self.root / "docs/release-signoff.toml").write_text(text)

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
        self.assertIn("other rows than the ones reviewed", self.problems()[0])

    def test_drafts_keep_it_shut(self):
        self.forms("draft")
        (self.root / "rules/federal.toml").write_text('[a]\nsource = "x"\nstatus = "draft"\n')
        self.assertEqual(len(self.problems()), 2)

    def test_every_signature_counts(self):
        self.sign("")
        self.assertEqual(len(self.problems()), 3)
        (self.root / "docs/release-signoff.toml").unlink()
        self.assertEqual(len(self.problems()), 1)

    def test_a_later_change_shuts_it_again(self):
        self.assertEqual(len(self.problems(["web/app.js"])), 3)
        self.assertEqual(len(self.problems(None)), 3)

    def test_only_the_records_may_change_after_a_review(self):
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
        self.table("machine_checked", "", "")
        reviewed = commit()
        self.sign(signed(reviewed))
        self.table("human_verified", "R. Example", "2026-12-01")
        commit()
        self.assertEqual(later(), [])
        self.table("human_verified", "R. Example", "2026-12-01", "at,to\n0,2\n")
        self.assertEqual(len(later()), 3, "not committed yet")
        commit()
        self.assertIn("starting with tax-table/x_table.csv", later()[0])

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
