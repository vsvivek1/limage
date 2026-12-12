"""Spec self-consistency tests: every example must give the expected result.

Valid examples: no error codes.
Invalid examples: file name starts with the expected error code, e.g.
`E031-rect-overflows-image.json` must report E031.

Run: python3 -m unittest discover -s tools -p 'test_*.py'
"""
import json
import unittest
from pathlib import Path

from check_manifest import SCHEMA, check_text
from jsonschema import Draft202012Validator

EXAMPLES = Path(__file__).resolve().parent.parent / "spec" / "examples"


class SchemaIsValid(unittest.TestCase):
    def test_schema_is_valid_2020_12(self):
        Draft202012Validator.check_schema(SCHEMA)


class Examples(unittest.TestCase):
    def test_valid_examples(self):
        files = sorted((EXAMPLES / "valid").glob("*.json"))
        self.assertTrue(files)
        for f in files:
            with self.subTest(f.name):
                errors = [r for r in check_text(f.read_text()) if r[0].startswith("E")]
                self.assertEqual(errors, [])

    def test_invalid_examples(self):
        files = sorted((EXAMPLES / "invalid").glob("*.json"))
        self.assertTrue(files)
        for f in files:
            expected = f.name.split("-")[0]
            with self.subTest(f.name):
                codes = {c for c, _ in check_text(f.read_text())}
                self.assertIn(expected, codes, f"got {sorted(codes)}")

    def test_duplicate_keys_rejected(self):
        text = '{"format":"LIMG","format":"LIMG"}'
        self.assertEqual(check_text(text)[0][0], "E010")

    def test_future_minor_version_warns_not_errors(self):
        codes = {c for c, _ in check_text((EXAMPLES / "valid" / "future-minor-version.json").read_text())}
        self.assertIn("W001", codes)
        self.assertIn("W006", codes)

    def test_scene_cycles_allowed_and_all_reachable(self):
        results = check_text((EXAMPLES / "valid" / "library-scenes.json").read_text())
        self.assertEqual([r for r in results if r[0] in ("E034", "W007")], [])

    def test_unreachable_scene_warns(self):
        m = json.loads((EXAMPLES / "valid" / "library-scenes.json").read_text())
        m["regions"] = [r for r in m["regions"] if r["id"] != "shelfB"]
        codes = [c for c, _ in check_text(json.dumps(m))]
        self.assertIn("W007", codes)
        self.assertFalse([c for c in codes if c.startswith("E")])


if __name__ == "__main__":
    unittest.main()
