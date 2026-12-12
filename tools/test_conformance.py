"""Python validator against the conformance corpus.

Run: python3 -m unittest discover -s tools -p 'test_*.py'
"""
import json
import unittest
from pathlib import Path

from limg_validate import validate

CORPUS = Path(__file__).resolve().parent.parent / "conformance"


class Corpus(unittest.TestCase):
    def test_corpus(self):
        expected = json.loads((CORPUS / "expected.json").read_text())
        self.assertGreater(len(expected), 30)
        for name, codes in expected.items():
            with self.subTest(name):
                errors = {c for c, _ in validate((CORPUS / name).read_bytes()) if c.startswith("E")}
                if codes:
                    self.assertIn(codes[0], errors)
                else:
                    self.assertEqual(errors, set())


if __name__ == "__main__":
    unittest.main()
