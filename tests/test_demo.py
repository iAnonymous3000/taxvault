"""The demo for the website is a locked copy of the app, and the workflow publishes this copy and nothing else."""

import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import demo  # noqa: E402


def workflow(name):
    """Without the comments, because a step in a comment does not run."""
    return re.sub(r"(?m)^ *#.*\n| +# .*$", "", (ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8"))


class Copy(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        # The engine is built later than these tests run, so this app has a stand-in for it.
        self.web = Path(holder.name) / "web"
        shutil.copytree(demo.WEB, self.web, ignore=shutil.ignore_patterns("pkg", "forms", "vendor"))
        (self.web / "pkg").mkdir()
        (self.web / "pkg" / "taxvault_wasm_bg.wasm").write_bytes(b"\0asm")
        self.folder = Path(holder.name) / "site" / "taxvault"

    def files(self, folder):
        return {path.relative_to(folder).as_posix(): path.read_bytes() for path in folder.rglob("*") if path.is_file()}

    def test_only_the_lock_the_first_page_and_the_line_about_the_source_differ(self):
        before = self.files(self.web)
        demo.copy(self.folder, self.web)
        made = self.files(self.folder)
        self.assertEqual(self.files(self.web), before)
        self.assertEqual({name for name in made if made[name] != before.get(name)}, {"modules/demo.js", "index.html", "licenses.html", ".nojekyll"})
        self.assertEqual(before.keys() - made.keys(), set())
        self.assertEqual(made["modules/demo.js"], before["modules/demo.js"].replace(b"export const demo = false;", b"export const demo = true;"))
        self.assertIn(b"<title>TaxVault 2026 demo</title>", made["index.html"])
        for words in (b"Prepare a 2026", b"Nothing is sent"):
            self.assertIn(words, before["index.html"])
            self.assertNotIn(words, made["index.html"])
        self.assertIn(b'href="pkg/taxvault-source.zip"', made["licenses.html"])

    def test_never_writes_into_a_folder_that_is_there(self):
        self.folder.mkdir(parents=True)
        with self.assertRaises(FileExistsError):
            demo.copy(self.folder, self.web)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_never_writes_into_the_app(self):
        before = self.files(self.web)
        for folder in (self.web / "demo", self.web / "modules" / ".." / "modules" / "demo"):
            with self.assertRaises(ValueError):
                demo.copy(folder, self.web)
        self.assertEqual(self.files(self.web), before)

    def test_stops_when_a_file_that_it_changes_is_another_one(self):
        for name in demo.CHANGES:
            page = (self.web / name).read_text(encoding="utf-8")
            for other in (page.replace("2026", "2027").replace("false", "0"), demo.changed(name, page), page + page):
                (self.web / name).write_text(other, encoding="utf-8")
                with self.assertRaises(ValueError):
                    demo.copy(self.folder, self.web)
                self.assertFalse(self.folder.exists())
            (self.web / name).write_text(page, encoding="utf-8")


class Workflow(unittest.TestCase):
    app = workflow("pages.yml")
    demo = workflow("demo.yml")

    def test_starts_by_hand_and_from_main_only(self):
        self.assertIn("\non:\n  workflow_dispatch:\n\npermissions: {}\n", self.demo)
        # No other condition, and nothing that may fail, uses another shell or takes another version of the files.
        special = re.findall(r"\n[ -]+((?:if|continue-on-error|shell|defaults|ref|env):.*)", self.demo)
        self.assertEqual(special, ["if: github.ref == 'refs/heads/main'"])

    def test_only_the_last_job_may_publish(self):
        build, deploy = self.demo.split("\n  deploy:\n    needs: build\n")
        rights = r"(?m)^ *(permissions: .+|[a-z-]+: (?:read|write)\b.*)$"
        self.assertEqual(re.findall(rights, build), ["permissions: {}", "contents: read"])
        self.assertEqual(re.findall(rights, deploy), ["pages: write", "id-token: write"])
        self.assertIn("persist-credentials: false\n", build)

    def test_runs_the_same_tests_as_the_workflow_of_the_app(self):
        steps = r"- uses: actions/setup-node.*?(?=\n +- name: (?:Include the corresponding source|Make the demo))"
        app, demo = (re.search(steps, text, re.S)[0] for text in (self.app, self.demo))
        for command in ("npm run check:vendor", "npm run test:unit", "npm run test:browser"):
            self.assertIn(command, app)
        self.assertEqual(demo, app)

    def test_uses_the_same_actions_and_waits_for_the_other_workflow(self):
        actions = set(re.findall(r"uses: .+", self.app))
        self.assertEqual(set(re.findall(r"uses: .+", self.demo)) - actions, set())
        self.assertIn("group: pages\n", self.app)
        self.assertIn("group: pages\n", self.demo)

    def test_publishes_the_folder_that_was_made_tested_and_checked(self):
        self.assertIn('scripts/demo.py "$RUNNER_TEMP/site/taxvault"\n', self.demo)
        self.assertIn('DEMO_SITE="$RUNNER_TEMP/site" npx playwright test tests/browser/demo.spec.js --fail-on-flaky-tests\n', self.demo)
        self.assertEqual(re.findall(r"\n +path: (.+)", self.demo), ["${{ runner.temp }}/site/taxvault"])
        check, upload = self.demo.index(f"run: grep -Fxq '{demo.LOCKED}' \"$RUNNER_TEMP/site/taxvault/modules/demo.js\"\n"), self.demo.index("uses: actions/upload-pages-artifact")
        self.assertLess(self.demo.index("demo.spec.js"), check)
        # Nothing comes between the check and the upload.
        self.assertEqual(self.demo[check:upload].count("\n"), 1)

    def test_the_app_still_waits_for_the_release_gate(self):
        self.assertLess(self.app.index("python3 scripts/release_gate.py"), self.app.index("npm ci"))
        self.assertNotIn("scripts/demo.py", self.app)


if __name__ == "__main__":
    unittest.main()
