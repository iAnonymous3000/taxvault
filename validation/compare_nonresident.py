#!/usr/bin/env python3
"""Compare Form 1040-NR with Tax-Calculator, after its rules are changed to those for nonresidents.

    .venv/bin/pip install taxcalc
    cargo build -p taxvault-engine --examples
    .venv/bin/python validation/compare_nonresident.py --count 3000

Tax-Calculator does not know Form 1040-NR. The part that is taxed like a resident's income is still
the same law with a few pieces taken out, and those can be switched off in the model: the standard
deduction (except for students from India, whose treaty gives it to them), the earned income credit,
Social Security and self-employment tax, and the net investment income tax. The flat tax on investment
income is worked out here from the law, because the model has nothing like it.
Every return is synthetic, with a fixed seed.
"""

from __future__ import annotations

import argparse
import collections
import json
import random
import subprocess
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import numpy as np
import pandas as pd
import taxcalc

ROOT = Path(__file__).resolve().parent.parent
RUNNER = ROOT / "target" / "debug" / "examples" / "evaluate"
STATUS = {"single": 1, "married_separate": 3}
NO_FICA = {f"FICA_{part}_trt_{who}": {2026: 0.0} for part in ("ss", "mc") for who in ("employee", "employer")}
NOTHING = [0.0] * 5
TREATY = {"EITC_c": {2026: NOTHING[:4]}, "AMEDT_rt": {2026: 0.0}, "NIIT_rt": {2026: 0.0}, **NO_FICA}
NO_TREATY = {"STD": {2026: NOTHING}, **TREATY}


def pick(rng, low, high, zero=0.0):
    return 0 if rng.random() < zero else rng.randint(low, high)


def whole(value) -> int:
    return int(Decimal(str(value)).quantize(Decimal(1), ROUND_HALF_UP))


def visitor(rng: random.Random):
    """One nonresident, once as TaxVault's input and once as a row for the model."""
    status = rng.choices(list(STATUS), [75, 25])[0]
    india = status == "single" and rng.random() < 0.3
    country = "India" if india else "France"
    wages = pick(rng, 2_000, rng.choice([25_000, 80_000, 190_000, 900_000]), 0.05)
    state_tax = int(wages * rng.choice([0, 0.03, 0.05, 0.09]))
    business, household = pick(rng, 200, 60_000, 0.7), pick(rng, 500, 14_000, 0.8)
    gifts = pick(rng, 20, 3_000, 0.5)
    tips, overtime = (min(pick(rng, 100, 30_000, 0.85), wages), min(pick(rng, 100, 20_000, 0.8), wages)) if status == "single" else (0, 0)
    dividends, dividend_rate = pick(rng, 1, 9_000, 0.4), rng.choice([10, 15, 25, 30])
    distributions = pick(rng, 1, 3_000, 0.7)
    lent, lent_rate = pick(rng, 1, 4_000, 0.7), rng.choice([10, 15, 30])
    sales = [pick(rng, -6_000, 9_000) for _ in range(rng.choice([0, 0, 1, 3]))]
    long_stay = rng.random() < 0.7
    codes = [{"code": code, "amount": amount} for code, amount in (("TP", tips), ("TT", overtime)) if amount]
    facts = {
        "tax_year": 2026,
        "situations": {"answered": True},
        "residency": {"group": "visa", "exempt_group": "student", "exempt_years_before": 2, "exempt_all_year": "yes", "days_current": 300 if long_stay else 150,
                      "days_prior1": 300, "days_prior2": 300, "prior1_exempt": "all", "prior2_exempt": "all", "resident_last_year": "no", "citizenship": country,
                      "tax_residence": country, "visa_type": "F-1", "india_article_21": "yes" if india else "no", "work_authorized": "yes", "took_green_card_steps": "no",
                      "public_benefit_eligible": "no", "spouse_election": "no"},
        "filing": {"status": status, "lived_apart_all_year": "no", "spouse_itemizes": "no", "married_during_year": "no"},
        "you": {"first_name": "Alex", "last_name": "Sample", "date_of_birth": "1990-06-15", "number_kind": "ssn_work", "claimed_as_dependent": "no"},
        "screening": {"answered": True},
        "digital_asset_answer": "no",
        "carryover": {"had_losses": "no"},
        "w2": [{"owner": "you", "employer": "University", "box1": wages, "box2": int(wages * 0.1), "box3": 0, "box4": 0, "box5": 0, "box6": 0,
                "student_job": True, "box12": codes, "states": [{"state": "NY", "wages": wages, "withheld": state_tax}]}] if wages else [],
        "businesses": [{"owner": "you", "activity": "Translation", "code": "541930", "materially_participated": "yes", "cash_method": "yes", "made_1099_payments": "no",
                        "has_inventory": "no", "buys_equipment": "no", "receipts": [{"payer": "Client", "form": "1099-NEC", "amount": business}]}] if business else [],
        "interest": [{"payer": "Bank", "taxable": 100, "nonresident_kind": "deposit"}]
        + ([{"payer": "A friend", "taxable": lent, "nonresident_kind": "other"}] if lent else []),
        "dividends": [{"payer": "Fund", "ordinary": dividends, "qualified": 0, "capital_gain": distributions, "exempt_nonresident": 0}] if dividends or distributions else [],
        "sales": [{"description": f"Lot {i}", "kind": "security", "reporting": "basis_reported", "acquired": "2025-02-03", "sold": "2026-06-01",
                   "proceeds": max(gain, 0) + 10_000, "basis": 10_000 - min(gain, 0)} for i, gain in enumerate(sales)],
        "itemized": {"cash_gifts": gifts} if gifts else {},
        "other_income": [{"kind": "household", "description": "Au pair", "amount": household, "federal_withheld": 0}] if household else [],
        "california": {"status": "none", "other_state": "NY"},
        "payments": {"prior_year_tax": 0},
        "choices": {"income_complete": True, "credit_denied": "no"},
        "nonresident": {"treaty_claim": "no", "us_tax_home": "yes", "worked_abroad": "no", "gains_treaty": "no", "ever_applied_green_card": "no", "ever_citizen": "no", "ever_green_card": "no",
                        "changed_status": "no", "filed_before": "yes", "last_return": "2025 Form 1040-NR", "trips": [{"entered": "2026-03-07" if long_stay else "2026-08-04", "left": ""}],
                        "school": "Example University", "school_contact": "Pat Adviser", "passport_country": country, "entry_date": "2026-03-07" if long_stay else "2026-08-04",
                        "visa_history": ["F-1", "F-1", "", "", "", ""], "dividend_rate": dividend_rate, "interest_rate": lent_rate},
    }
    row = {"FLPDYR": 2026, "MARS": STATUS[status], "XTOT": 1, "age_head": 36, "n21": 1, "e00200p": wages + household, "e00200": wages + household, "e00900p": business, "e00900": business,
           "e18400": state_tax, "e19800": gifts, "tip_income": tips, "overtime_income": overtime, "PT_SSTB_income": 1}
    # Sections 871(a)(1) and (2): dividends and other interest at the treaty rate, and net gains
    # at 30% for someone here 183 days or more. A distribution of gains counts as a gain.
    flat = Decimal(dividends) * dividend_rate / 100 + Decimal(lent) * lent_rate / 100
    if long_stay:
        flat += Decimal(max(0, sum(sales) + distributions)) * 30 / 100
    return facts, row, whole(flat), india


def model(table, rules):
    """Tax-Calculator with some of its rules changed."""
    policy = taxcalc.Policy()
    policy.implement_reform(rules)
    policy.set_year(2026)
    records = taxcalc.Records(data=table, start_year=2026, gfactors=None, weights=None, exact_calculations=True)
    calc = taxcalc.Calculator(policy=policy, records=records, verbose=False)
    calc.calc_all()
    return calc.array


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--show", type=int, default=6)
    args = parser.parse_args()
    rng = random.Random(args.seed)
    cases = [visitor(rng) for _ in range(args.count)]
    lines = "\n".join(json.dumps(case[0]) for case in cases)
    result = subprocess.run([str(RUNNER)], input=lines, capture_output=True, text=True, check=True)
    ours = [json.loads(line) for line in result.stdout.splitlines()]

    table = pd.DataFrame([case[1] for case in cases]).fillna(0)
    table.insert(0, "RECID", range(1, len(table) + 1))
    india = np.array([case[3] for case in cases])
    with_treaty, without = model(table, TREATY), model(table, NO_TREATY)
    get = lambda name: np.where(india, with_treaty(name), without(name))
    flat = np.array([case[2] for case in cases])

    checks = {
        "adjusted gross income": (lambda f: f["f1040nr"]["11a"], get("c00100"), 3),
        "additional deductions": (lambda f: f["f1040nr"]["13a"], get("tip_income_deduction") + get("overtime_income_deduction"), 3),
        "business income deduction": (lambda f: f["f1040nr"]["13b"], get("qbided"), 4),
        "taxable income": (lambda f: f["f1040nr"]["15"], get("c04800"), 8),
        "tax with alternative minimum": (lambda f: f["f1040nr"]["18"], get("c05800"), 13),
        "flat tax on investment income": (lambda f: f["f1040nr"]["23a"], flat, 3),
        "total tax": (lambda f: f["f1040nr"]["24a"], get("iitax") + flat, 15),
    }
    stops, summary = collections.Counter(), {name: [0, 0.0, []] for name in checks}
    used = 0
    for index, entry in enumerate(ours):
        if "error" in entry:
            raise SystemExit(entry["error"])
        blockers = [i["code"] for i in entry["issues"] if i["level"] in ("unsupported", "fix")]
        if blockers:
            stops.update(blockers)
            continue
        used += 1
        forms = {form["id"]: collections.defaultdict(float, {l["id"]: float(l["value"]) for l in form["lines"] if l["kind"] == "money"}) for form in entry["federal"]["forms"]}
        for name, (mine, theirs, limit) in checks.items():
            left, right = mine(forms), float(theirs[index])
            row = summary[name]
            row[0] += 1
            if abs(left - right) > limit:
                row[2].append((round(left - right, 2), index, left, round(right, 2)))
            else:
                row[1] = max(row[1], abs(left - right))
    print(f"{used} returns compared, {len(cases) - used} stopped by TaxVault on purpose: {dict(stops)}")
    for name, (count, largest, wrong) in summary.items():
        print(f"{name:30} {count - len(wrong):5}/{count} within ${checks[name][2]}  largest accepted gap ${largest:.2f}")
        for gap, index, left, right in sorted(wrong, key=lambda x: -abs(x[0]))[: args.show]:
            print(f"      case {index}: TaxVault {left:,.0f}  model {right:,.2f}  gap {gap:,.2f}  {cases[index][0]['filing']['status']}")
    return 1 if any(wrong for _, _, wrong in summary.values()) else 0


if __name__ == "__main__":
    sys.exit(main())
