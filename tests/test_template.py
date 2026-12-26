"""Validate the starter using Python's standard library."""

import json
import re
import shutil
import subprocess
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = ".github/workflows/pages.yml"
VALIDATE = ".github/workflows/validate.yml"
ISSUES = ".github/ISSUE_TEMPLATE"
REQUIRED_FILES = (
    "README.md", "CONTRIBUTING.md", "SECURITY.md", "PROJECT_STATE.md",
    "FEATURE_MATRIX.md", "EVIDENCE.md", "LICENSE", ".gitignore", ".nojekyll",
    "index.html", "styles.css", "app.js", PAGES, VALIDATE,
    ".github/PULL_REQUEST_TEMPLATE.md", ".github/RELEASE_CHECKLIST.md",
    f"{ISSUES}/config.yml", f"{ISSUES}/bug.yml", f"{ISSUES}/feature.yml",
    "docs/DEPLOYMENT.md", "docs/GITHUB_PROJECTS.md", "tests/test_template.py",
)
YAML_FILES = tuple(path for path in REQUIRED_FILES if path.endswith(".yml"))


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = {}
        self.text = []

    def handle_starttag(self, tag, attrs):
        self.tags.setdefault(tag, []).append(dict(attrs))

    def handle_data(self, data):
        self.text.append(data)


class TemplateTests(unittest.TestCase):
    def test_required_files(self):
        for path in REQUIRED_FILES:
            with self.subTest(path=path):
                self.assertTrue((ROOT / path).is_file(), path)

    def test_required_directories(self):
        for path in (".github", ".github/workflows", ISSUES, "docs", "tests"):
            with self.subTest(path=path):
                self.assertTrue((ROOT / path).is_dir(), path)

    def parse_page(self):
        page = PageParser()
        page.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        return page

    def test_page_landmark_and_viewport(self):
        page = self.parse_page()
        self.assertEqual(len(page.tags.get("main", [])), 1)
        viewports = [
            tag.get("content", "") for tag in page.tags.get("meta", [])
            if tag.get("name") == "viewport"
        ]
        self.assertTrue(any("width=device-width" in viewport for viewport in viewports))

    def test_local_assets(self):
        page = self.parse_page()
        styles = {
            tag.get("href") for tag in page.tags.get("link", [])
            if tag.get("rel") == "stylesheet"
        }
        scripts = {tag.get("src") for tag in page.tags.get("script", [])}
        self.assertTrue(styles & {"styles.css", "./styles.css"})
        self.assertTrue(scripts & {"app.js", "./app.js"})

    def test_project_placeholders_are_marked_as_examples(self):
        page = self.parse_page()
        visible_text = " ".join(page.text)
        self.assertFalse({"project_name", "project_purpose"} & page.tags.keys())
        placeholders = ("<PROJECT_NAME>", "<PROJECT_PURPOSE>")
        if any(marker in visible_text for marker in placeholders):
            self.assertTrue(all(marker in visible_text for marker in placeholders))
            self.assertIn("Static starter preview", visible_text)
            self.assertIn("Set up your project", visible_text)
            readme = (ROOT / "README.md").read_text(encoding="utf-8")
            for marker in placeholders:
                self.assertIn(marker, readme)

    def test_pages_actions_and_permissions(self):
        source = (ROOT / PAGES).read_text(encoding="utf-8")
        for action in (
            "checkout@v4", "configure-pages@v5",
            "upload-pages-artifact@v3", "deploy-pages@v4",
        ):
            with self.subTest(action=action):
                self.assertIn(f"uses: actions/{action}", source)
        permissions = re.search(r"(?m)^permissions:\n((?:  [^\n]+\n)+)", source)
        self.assertIsNotNone(permissions, "Missing workflow permissions")
        self.assertEqual(
            dict(line.strip().split(": ", 1) for line in permissions[1].splitlines()),
            {"contents": "read", "pages": "write", "id-token": "write"},
        )

    def test_pages_default_branch_gate(self):
        source = (ROOT / PAGES).read_text(encoding="utf-8")
        self.assertRegex(
            source,
            r"(?m)^    if: .*github\.ref_type == 'branch'.*"
            r"github\.ref_name == github\.event\.repository\.default_branch",
        )
        self.assertNotRegex(source, r"(?m)^[^\n#]*\b(?:main|master)\b")
        self.assertRegex(source, r"(?m)^    needs: build$")

    def test_pages_never_deploys_on_push(self):
        source = (ROOT / PAGES).read_text(encoding="utf-8")
        trigger = re.search(r"(?m)^'on':\n((?:  [^\n]+\n)+)", source)
        self.assertIsNotNone(trigger, "Missing workflow trigger")
        events = [line.strip() for line in trigger[1].splitlines() if not line.strip().startswith("#")]
        self.assertEqual(events, ["workflow_dispatch:"])

    def test_yaml_syntax_when_parser_available(self):
        ruby = shutil.which("ruby")
        if ruby is None:
            self.skipTest("YAML syntax: optional Ruby/Psych parser unavailable")
        probe = subprocess.run(
            [ruby, "-rpsych", "-rjson", "-e", ""], capture_output=True, text=True,
        )
        if probe.returncode != 0:
            self.skipTest("YAML syntax: optional Ruby/Psych parser unavailable")

        for path in YAML_FILES:
            with self.subTest(path=path):
                parsed = subprocess.run(
                    [ruby, "-rpsych", "-rjson", "-e",
                     "puts JSON.generate(Psych.safe_load_file(ARGV.fetch(0)))", path],
                    cwd=ROOT, capture_output=True, text=True,
                )
                self.assertEqual(parsed.returncode, 0, parsed.stderr)
                self.assertIsInstance(json.loads(parsed.stdout), dict)


if __name__ == "__main__":
    unittest.main()
