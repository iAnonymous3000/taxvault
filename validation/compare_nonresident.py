#!/usr/bin/env python3
"""Compare Form 1040-NR with Tax-Calculator, after its rules are changed to those for nonresidents.

    python3 -m venv .venv && .venv/bin/pip install -r validation/requirements.txt
    cargo build -p taxvault-engine --examples
    .venv/bin/python validation/compare_nonresident.py --count 3000

Tax-Calculator does not know Form 1040-NR. The part that is taxed like a resident's income is still
the same law with a few pieces taken out, and those can be switched off in the model: the standard
deduction (except for students from India, whose treaty gives it to them), the earned income credit,
Social Security and self-employment tax, and the net investment income tax. The flat tax on investment
income is worked out here from the law, because the model has nothing like it.
Every return is synthetic, with a fixed seed. Nobody claims a treaty exemption, and everyone comes
from India or France.
"""

from __future__ import annotations

import collections
import random
import sys
from decimal import ROUND_HALF_UP, Decimal

from report import Report, arguments, evaluate, finish, pinned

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
        "residency": {"group": "visa", "exempt_group": "student", "exempt_years_before": 2, "exempt_all_year": "yes", "followed_rules": "yes", "days_current": 300 if long_stay else 150,
                      "days_prior1": 300, "days_prior2": 300, "prior1_exempt": "all", "prior2_exempt": "all", "resident_last_year": "no", "citizenship": country,
                      "tax_residence": country, "visa_type": "F-1", "india_article_21": "yes" if india else "no", "work_authorized": "yes", "took_green_card_steps": "no",
                      "public_benefit_eligible": "no", "spouse_election": "no"},
        "filing": {"status": status, "lived_apart_all_year": "no", "spouse_itemizes": "no", "married_during_year": "no"},
        "you": {"first_name": "Alex", "last_name": "Sample", "date_of_birth": "1990-06-15", "number_kind": "ssn_work", "claimed_as_dependent": "no"},
        "screening": {"answered": True},
        "digital_asset_answer": "no",
        "wash_sales": "no",
        "carryover": {"had_losses": "no"},
        "w2": [{"owner": "you", "employer": "University", "ein": "12-3456789", "box1": wages, "box2": int(wages * 0.1), "box3": 0, "box4": 0, "box5": 0, "box6": 0,
                "student_job": True, "box12": codes, "states": [{"state": "NY", "wages": wages, "withheld": state_tax}]}] if wages else [],
        "businesses": [{"owner": "you", "activity": "Translation", "code": "541930", "materially_participated": "yes", "cash_method": "yes", "made_1099_payments": "no",
                        "has_inventory": "no", "buys_equipment": "no", "started_this_year": "no", "receipts": [{"payer": "Client", "form": "1099-NEC", "amount": business}]}] if business else [],
        "interest": [{"payer": "Bank", "taxable": 100, "nonresident_kind": "deposit"}]
        + ([{"payer": "A friend", "taxable": lent, "nonresident_kind": "other"}] if lent else []),
        "dividends": [{"payer": "Fund", "ordinary": dividends, "qualified": 0, "capital_gain": distributions, "exempt_nonresident": 0}] if dividends or distributions else [],
        "sales": [{"description": f"Lot {i}", "kind": "security", "reporting": "basis_reported", "acquired": "2025-02-03", "sold": "2026-06-01",
                   "proceeds": max(gain, 0) + 10_000, "basis": 10_000 - min(gain, 0)} for i, gain in enumerate(sales)],
        "itemized": {"cash_gifts": gifts, "gifts_to_dafs": 0} if gifts else {},
        "other_income": [{"kind": "household", "description": "Au pair", "amount": household, "federal_withheld": 0}] if household else [],
        "california": {"status": "none", "other_state": "NY", "customers_there": "no"},
        "payments": {"prior_year_tax": 0, "joint_last_year": "no"},
        "choices": {"income_complete": True, "credit_denied": "no"},
        "nonresident": {"treaty_claim": "no", "us_tax_home": "yes", "worked_abroad": "no", "gains_treaty": "no", "ever_applied_green_card": "no", "ever_citizen": "no", "ever_green_card": "no",
                        "changed_status": "no", "filed_before": "yes", "last_return": "2025 Form 1040-NR", "trips": [{"entered": "2026-03-07" if long_stay else "2026-08-04", "left": ""}],
                        "school": "Example University", "school_contact": "Pat Adviser", "passport_country": country, "entry_date": "2026-03-07" if long_stay else "2026-08-04",
                        "visa_history": ["", "", "", "", "F-1", "F-1"], "dividend_rate": dividend_rate, "interest_rate": lent_rate},
    }
    row = {"FLPDYR": 2026, "MARS": STATUS[status], "XTOT": 1, "age_head": 36, "n21": 1, "e00200p": wages + household, "e00200": wages + household, "e00900p": business, "e00900": business,
           "e18400": state_tax, "e19800": gifts, "tip_income": tips, "overtime_income": overtime, "PT_SSTB_income": 1}
    # Sections 871(a)(1) and (2): dividends and other interest at the treaty rate, and net gains
    # at 30% for someone here 183 days or more. A distribution of gains counts as a gain.
    flat = Decimal(dividends) * dividend_rate / 100 + Decimal(lent) * lent_rate / 100
    if long_stay:
        flat += Decimal(max(0, sum(sales) + distributions)) * 30 / 100
    return facts, row, whole(flat), india


# Each output: the line it stands on, and the largest difference that counts as equal.
OUTPUTS = {
    "adjusted gross income": ("11a", 3),
    "additional deductions": ("13a", 3),
    "business income deduction": ("13b", 4),
    "taxable income": ("15", 8),
    "tax with alternative minimum": ("18", 13),
    "flat tax on investment income, worked out here": ("23a", 3),
    "total tax, with that flat tax": ("24a", 15),
}


def changed(table, rules):
    """Tax-Calculator with some of its rules changed."""
    import taxcalc

    policy = taxcalc.Policy()
    policy.implement_reform(rules)
    policy.set_year(2026)
    records = taxcalc.Records(data=table, start_year=2026, gfactors=None, weights=None, exact_calculations=True)
    calc = taxcalc.Calculator(policy=policy, records=records, verbose=False)
    calc.calc_all()
    return calc.array


def model(cases: list[tuple]) -> dict:
    """The amount of the model for each output, with the flat tax from this script."""
    import numpy as np
    import pandas as pd

    table = pd.DataFrame([case[1] for case in cases]).fillna(0)
    table.insert(0, "RECID", range(1, len(table) + 1))
    india = np.array([case[3] for case in cases])
    with_treaty, without = changed(table, TREATY), changed(table, NO_TREATY)
    get = lambda name: np.where(india, with_treaty(name), without(name))
    flat = np.array([case[2] for case in cases])
    return {
        "adjusted gross income": get("c00100"),
        "additional deductions": get("tip_income_deduction") + get("overtime_income_deduction"),
        "business income deduction": get("qbided"),
        "taxable income": get("c04800"),
        "tax with alternative minimum": get("c05800"),
        "flat tax on investment income, worked out here": flat,
        "total tax, with that flat tax": get("iitax") + flat,
    }


def compare(answers: list[dict], theirs: dict) -> Report:
    report = Report({name: limit for name, (_, limit) in OUTPUTS.items()})
    for index, answer in enumerate(answers):
        if not report.finished(answer):
            continue
        form = next(form for form in answer["federal"]["forms"] if form["id"] == "f1040nr")
        lines = collections.defaultdict(float, {line["id"]: float(line["value"]) for line in form["lines"] if line["kind"] == "money"})
        for name, (line, _) in OUTPUTS.items():
            report.compare(name, index, lines[line], theirs[name][index])
    return report


def main() -> int:
    args = arguments(__doc__, count=2000, seed=2026)
    version = pinned("taxcalc") + " with the rules for nonresidents"
    rng = random.Random(args.seed)
    cases = [visitor(rng) for _ in range(args.count)]
    facts = [case[0] for case in cases]
    report = compare(evaluate(facts), model(cases))
    return finish(report, args, version, facts, "total tax, with that flat tax")


if __name__ == "__main__":
    sys.exit(main())
