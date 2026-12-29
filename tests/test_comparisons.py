"""The report of the comparisons in validation/, with invented answers. Neither of the two models is needed."""

import json
import sys
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "validation"))

import compare_policyengine
import compare_taxcalc
import report


def answer(tax=1000, deduction="standard", stop=None, **forms):
    """What TaxVault says about a return, with lines such as f1040s2={"1a": 50}."""
    lines = lambda values: [{"id": line, "kind": "money", "value": str(value)} for line, value in values.items()]
    summary = {"total_tax": str(tax), "refundable_credits": "0", "deduction_kind": deduction}
    return {
        "issues": [{"level": "unsupported", "code": stop}, {"level": "review", "code": "look"}] if stop else [],
        "federal": {"summary": summary, "forms": [{"id": name, "lines": lines(values)} for name, values in forms.items()]},
        "california": {"summary": {"agi": "0", "taxable_income": "0", "total_tax": "0"}},
    }


def amounts(count, **known):
    """The model's side: nothing but zeros, except for the outputs that are given."""
    return defaultdict(lambda: [0] * count, known)


class Comparisons(unittest.TestCase):
    def test_every_output_accounts_for_every_return(self):
        answers = [answer(), answer(stop="qbi.threshold"), answer(deduction="itemized")]
        result = compare_taxcalc.compare(answers, amounts(3, **{compare_taxcalc.FINAL: [1000, 0, 1000]}), [False] * 3)
        text = result.text("model", 6, compare_taxcalc.FINAL)
        self.assertIn("3 returns made, 2 finished by TaxVault, 1 stopped on purpose {'qbi.threshold': 1}", text)
        self.assertIn("final federal tax: 2 of 3 compared, 2 within 15, 0 different", text)
        self.assertIn("taxable income: 1 of 3 compared", text)
        self.assertIn("1 with another deduction than the model", text)
        self.assertEqual(result.result(), 0)

    def test_two_deductions_are_equal_only_when_the_tax_is(self):
        answers = [answer(1000, "itemized"), answer(1000, "itemized")]
        result = compare_taxcalc.compare(answers, amounts(2, **{compare_taxcalc.FINAL: [1010, 1100]}), [False, False])
        text = result.text("model", 6, compare_taxcalc.FINAL)
        self.assertIn("2 returns use another deduction than the model. final federal tax: 1 equal, 1 different, 0 not compared", text)
        self.assertIn("return 1: TaxVault 1,000.00  model 1,100.00  gap -100.00", text)
        self.assertEqual(result.result(), 1)

    def test_a_repaid_premium_credit_leaves_the_federal_tax_out(self):
        answers = [answer(f8962={"5": 250}), answer(f8962={"5": 250}, f1040s2={"1a": 300}), answer(f8962={"5": 401}), answer()]
        result = compare_policyengine.compare(answers, amounts(4, **{compare_policyengine.FEDERAL: [1000] * 4, compare_policyengine.POVERTY: [250] * 4}), [False] * 4)
        left_out = lambda name: {index: why for index, why in result.left_out[name].items()}
        self.assertEqual(left_out(compare_policyengine.FEDERAL), {1: "with advance payments to repay"})
        self.assertEqual(left_out(compare_policyengine.PREMIUM), {2: "outside 100% to 400% of the poverty line", 3: "without Form 8962"})
        self.assertEqual(left_out("California income tax before refundable credits"), {})

    def test_another_version_of_a_model_is_refused(self):
        wanted = dict(line.split("==") for line in report.VERSIONS.read_text().split())
        self.assertEqual(set(wanted), {"taxcalc", "policyengine-us"})
        for package, version in wanted.items():
            with mock.patch("importlib.metadata.version", return_value=version):
                self.assertEqual(report.pinned(package), f"{package} {version}")
            with mock.patch("importlib.metadata.version", return_value="0.1"), self.assertRaises(SystemExit):
                report.pinned(package)
            with mock.patch("importlib.metadata.version", side_effect=report.importlib.metadata.PackageNotFoundError), self.assertRaises(SystemExit):
                report.pinned(package)

    def test_the_saved_file_has_both_results_or_the_reason(self):
        answers = [answer(1000), answer(stop="qbi.threshold")]
        result = compare_taxcalc.compare(answers, amounts(2, **{compare_taxcalc.FINAL: [990, 0]}), [False, False])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "run.jsonl"
            result.save(path, [{"tax_year": 2026}, {"tax_year": 2026}])
            first, second = map(json.loads, path.read_text().splitlines())
        self.assertEqual(first["outputs"][compare_taxcalc.FINAL], {"taxvault": 1000, "model": 990})
        self.assertEqual(second["outputs"][compare_taxcalc.FINAL], {"left_out": "stopped by TaxVault"})
        self.assertEqual((first["facts"], second["stops"]), ({"tax_year": 2026}, ["qbi.threshold"]))


if __name__ == "__main__":
    unittest.main()
