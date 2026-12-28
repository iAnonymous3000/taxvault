#!/usr/bin/env python3
"""Compare TaxVault with Tax-Calculator, an independent open-source federal model.

    python3 -m venv .venv && .venv/bin/pip install taxcalc
    cargo build -p taxvault-engine --examples
    .venv/bin/python validation/compare_taxcalc.py --count 3000

Every household is synthetic and random, with a fixed seed. Tax-Calculator uses the exact
rate schedule, while the IRS makes most people use tables printed in $50 rows, so small
differences are expected. The limits below are the largest differences the tables can cause.
"""

from __future__ import annotations

import argparse
import collections
import json
import random
import subprocess
import sys
from pathlib import Path

import pandas as pd
import taxcalc

ROOT = Path(__file__).resolve().parent.parent
RUNNER = ROOT / "target" / "debug" / "examples" / "evaluate"
FINAL_LIMIT = 15
STATUS = {"single": 1, "married_joint": 2, "married_separate": 3, "head_of_household": 4, "surviving_spouse": 5}


def money(rng, low, high, zero=0.0):
    return 0 if rng.random() < zero else rng.randint(low, high)


def household(rng: random.Random, kind: str) -> tuple[dict, dict]:
    """One random household as (TaxVault facts, Tax-Calculator row)."""
    status = rng.choices(list(STATUS), [38, 32, 10, 16, 4])[0]
    joint = status == "married_joint"
    top = {"low": 60_000, "middle": 250_000, "high": 1_600_000}[kind]
    age = rng.choice([rng.randint(25, 64), rng.randint(25, 64), rng.randint(65, 85)])
    spouse_age = rng.choice([rng.randint(25, 64), rng.randint(65, 85)]) if joint else 0
    kids = rng.choice([0, 0, 1, 2, 3, 4]) if status != "married_separate" else 0
    if status in ("head_of_household", "surviving_spouse"):
        kids = max(kids, 1)
    kid_ages = [rng.randint(0, 18) for _ in range(kids)]
    wages = [money(rng, 0, top, 0.1), money(rng, 0, top, 0.3) if joint else 0]
    business = [money(rng, 0, top // 3, 0.6), money(rng, 0, top // 3, 0.85) if joint else 0]
    interest, exempt = money(rng, 0, top // 20, 0.4), money(rng, 0, top // 40, 0.8)
    ordinary = money(rng, 0, top // 20, 0.4)
    qualified = rng.randint(0, ordinary) if ordinary else 0
    short, long = rng.randint(-20_000, top // 15), rng.randint(-20_000, top // 6)
    if rng.random() < 0.5:
        short = long = 0
    # Fund distributions with the two special long-term rates.
    fund_gain = fund_1250 = fund_28 = 0
    if rng.random() < 0.2:
        short, long = abs(short), abs(long)
        fund_gain = rng.randint(100, max(200, top // 10))
        fund_1250, fund_28 = rng.randint(0, fund_gain // 2), rng.randint(0, fund_gain // 4)
    foreign_tax = money(rng, 1, 300, 0.7) if ordinary else 0
    benefits = money(rng, 0, 45_000, 0.3) if age >= 65 else 0
    pension = money(rng, 0, top // 8, 0.4) if age >= 65 else 0
    unemployment = money(rng, 0, 12_000, 0.85)
    overtime = min(money(rng, 0, 30_000, 0.7), wages[0])
    tips = min(money(rng, 0, 40_000, 0.85), wages[0])
    car = money(rng, 0, 14_000, 0.8)
    medical, property_tax = money(rng, 0, 30_000, 0.7), money(rng, 0, 60_000, 0.5)
    mortgage, cash_gifts = money(rng, 0, 40_000, 0.5), 0
    state_tax = int(0.05 * sum(wages)) if rng.random() < 0.8 else 0
    care = money(rng, 0, 12_000, 0.5) if any(a < 13 for a in kid_ages) else 0
    under13 = sum(a < 13 for a in kid_ages)
    # Form 2441 instructions, line 3: a child without costs, or one who turned 13 during the year, raises the limit too.
    cared_for = min(2, sum(a <= 13 for a in kid_ages))

    def w2(owner, amount, index):
        oasdi = min(amount, 184_500)
        codes = []
        if owner == "you":
            codes = [{"code": c, "amount": v} for c, v in (("TT", overtime), ("TP", tips)) if v]
        return {
            "owner": owner, "employer": f"Employer {index}", "box1": amount, "box2": int(amount * 0.12),
            "box3": oasdi, "box4": round(oasdi * 0.062, 2), "box5": amount,
            "box6": round(amount * 0.0145 + max(0, amount - 200_000) * 0.009, 2), "box12": codes,
            "states": [{"state": "NY", "wages": amount, "withheld": state_tax if owner == "you" else 0}],
        }

    def person(first, years):
        return {"first_name": first, "last_name": "Sample", "date_of_birth": f"{2026 - years}-06-15",
                "number_kind": "ssn_work", "claimed_as_dependent": "no", "full_time_student": "no"}

    def company(owner, amount):
        return {"owner": owner, "activity": "Consulting", "code": "541600", "materially_participated": "yes", "cash_method": "yes",
                "made_1099_payments": "no", "has_inventory": "no", "buys_equipment": "no",
                "receipts": [{"payer": "Client", "form": "1099-NEC", "amount": amount}]}

    def sale(amount, term):
        return {"description": f"{term} lot", "kind": "security", "reporting": "basis_reported", "term": term,
                "acquired": "various", "sold": "2026-06-01",
                "proceeds": max(amount, 0), "basis": max(-amount, 0)}

    sep = rng.randint(0, business[0] // 6) if business[0] and rng.random() < 0.3 else 0
    premiums = rng.randint(0, 9_000) if business[0] > 20_000 and rng.random() < 0.3 else 0
    early = money(rng, 500, 30_000, 0.9) if age < 59 else 0
    gambling = money(rng, 100, 20_000, 0.9)
    care_people = [i for i, a in enumerate(kid_ages) if a < 13]
    facts = {
        "tax_year": 2026,
        "situations": {"answered": True},
        "residency": {"group": "citizen", "all_year": "yes", "spouse_work_authorized": "yes", "spouse_resident": "yes"},
        "filing": {"status": status, "community_state": "no", "us_home_over_half": "yes", "spouse_itemizes": "no",
                   # Tax-Calculator taxes the benefits of separate filers as if they lived apart.
                   "lived_apart_all_year": "yes", "hoh_marriage": "unmarried", "married_during_year": "no",
                   "paid_over_half_of_home": "yes", "spouse_death_year": 2025},
        "you": person("Alex", age),
        "spouse": person("Jordan", spouse_age or 40) if joint or status == "married_separate" else {},
        "dependents": [
            {"first_name": f"Kid{i}", "last_name": "Sample", "date_of_birth": f"{2026 - a}-03-01", "relationship": "child",
             "months_lived_with_you": 12, "since_birth": "whole", "lived_in_us": "yes", "citizen_or_resident": "yes", "number_kind": "ssn_work",
             "self_supporting": "no", "files_joint_return": "no", "other_claim": "nobody"}
            for i, a in enumerate(kid_ages)
        ],
        "screening": {"answered": True, "foreign_account": "no"},
        "w2": [w2(o, a, i) for i, (o, a) in enumerate(zip(("you", "spouse"), wages)) if a],
        "interest": [{"payer": "Bank", "taxable": interest, "tax_exempt": exempt}] if interest or exempt else [],
        "dividends": [{"payer": "Fund", "ordinary": ordinary, "qualified": qualified, "capital_gain": fund_gain,
                       "section_1250": fund_1250, "collectibles": fund_28, "foreign_tax": foreign_tax}] if ordinary or fund_gain else [],
        "other_income": [{"kind": "gambling", "description": "Casino", "amount": gambling}] if gambling else [],
        "sales": [sale(a, t) for a, t in ((short, "short"), (long, "long")) if a],
        "carryover": {"had_losses": "no"},
        "collectibles_sold": "no",
        "digital_asset_answer": "no",
        "businesses": [{**company(o, a), **({"sep_contribution": sep, "health_premiums": premiums, "health_is_marketplace": "no"} if o == "you" else {})}
                       for o, a in zip(("you", "spouse"), business) if a],
        "government_payments": [{"payer": "State", "unemployment": unemployment, "from_california": "no"}] if unemployment else [],
        "social_security": [{"net_benefits": benefits, "federal_withheld": 0}] if benefits else [],
        "retirement": ([{"owner": "you", "payer": "Plan", "gross": pension, "taxable": pension, "codes": "7", "is_ira": "no", "federal_withheld": 0}] if pension else [])
        + ([{"owner": "you", "payer": "401(k)", "gross": early, "taxable": early, "codes": "1", "is_ira": "no", "federal_withheld": 0}] if early else []),
        "car_loans": [{"vin": "1FTFW1E50NFA00000", "interest": car, "new_vehicle": "yes", "us_assembled": "yes",
                       "personal_use": "yes", "loan_after_2024": "yes"}] if car else [],
        "itemized": {"medical": medical, "real_estate_tax": property_tax, "mortgage_interest": mortgage,
                     "mortgage_within_limit": "yes", "cash_gifts": cash_gifts},
        "care": {"providers": [{"name": "Care", "address": "1 Main", "city": "Troy", "state": "NY", "zip": "12180",
                                "household_employee": "no", "related": "no", "amount": care}],
                 "people": [{"dependent": i, "expenses": care / len(care_people)} for i in care_people],
                 "your_student_months": 0, "spouse_student_months": 0, "paid_last_year_expenses": "no"} if care else {},
        "california": {"status": "none", "other_state": "NY"},
        "payments": {"prior_year_tax": 0},
        "choices": {"income_complete": True, "skip_eic": False, "credit_denied": "no"},
    }
    row = {
        "FLPDYR": 2026, "MARS": STATUS[status], "XTOT": 1 + joint + kids, "EIC": min(3, kids),
        "age_head": age, "age_spouse": spouse_age, "n24": sum(a < 17 for a in kid_ages),
        "nu18": sum(a < 18 for a in kid_ages), "nu13": under13, "nu06": sum(a < 6 for a in kid_ages),
        "n21": 1 + joint, "n1820": sum(a >= 18 for a in kid_ages),
        "e00200p": wages[0], "e00200s": wages[1], "e00200": sum(wages),
        "e00900p": business[0], "e00900s": business[1], "e00900": sum(business),
        "e00300": interest, "e00400": exempt, "e00600": ordinary, "e00650": qualified,
        "p22250": short, "p23250": long + fund_gain, "e24515": fund_1250, "e24518": fund_28,
        "e02400": benefits, "e01500": pension + early, "e01700": pension + early, "e09900": 0.1 * early,
        "e03300": sep, "e03270": premiums, "e07300": foreign_tax,
        # Gambling winnings have no variable of their own, so they go in with other gains.
        "e01200": gambling,
        "e02300": unemployment, "overtime_income": overtime, "tip_income": tips, "auto_loan_interest": car,
        "e17500": medical, "e18400": state_tax if wages[0] else 0, "e18500": property_tax, "e19200": mortgage,
        "e19800": cash_gifts, "e32800": care, "f2441": cared_for if care else 0,
        # The service-business flag only matters above the income limit, where TaxVault stops.
        "PT_SSTB_income": 1,
    }
    return facts, row


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--show", type=int, default=6)
    args = parser.parse_args()
    rng = random.Random(args.seed)
    cases = [household(rng, rng.choice(["low", "low", "middle", "middle", "high"])) for _ in range(args.count)]
    lines = "\n".join(json.dumps(facts) for facts, _ in cases)
    result = subprocess.run([str(RUNNER)], input=lines, capture_output=True, text=True, check=True)
    ours = [json.loads(line) for line in result.stdout.splitlines()]

    table = pd.DataFrame([row for _, row in cases]).fillna(0)
    table.insert(0, "RECID", range(1, len(table) + 1))
    records = taxcalc.Records(data=table, start_year=2026, gfactors=None, weights=None, exact_calculations=True)
    policy = taxcalc.Policy()
    # The model assumes that some people never claim refundable credits. Turn that off.
    policy.implement_reform({"eitc_claim_prob_min": {2026: 1.0}, "actc_claim_prob_min": {2026: 1.0}})
    policy.set_year(2026)
    calc = taxcalc.Calculator(policy=policy, records=records, verbose=False)
    calc.calc_all()
    get = lambda name: calc.array(name)

    checks = {
        "adjusted gross income": (lambda e: e["f1040"]["11a"], get("c00100"), 3),
        "taxable benefits": (lambda e: e["f1040"]["6b"], get("c02500"), 2),
        "taxable income": (lambda e: e["f1040"]["15"], get("c04800"), 8),
        "senior deduction": (lambda e: e["f1040s1a"]["43"], get("senior_deduction"), 2),
        "tips deduction": (lambda e: e["f1040s1a"]["15"], get("tip_income_deduction"), 2),
        "overtime deduction": (lambda e: e["f1040s1a"]["27"], get("overtime_income_deduction"), 2),
        "car loan deduction": (lambda e: e["f1040s1a"]["36"], get("auto_loan_interest_deduction"), 2),
        "business income deduction": (lambda e: e["f1040"]["13b"], get("qbided"), 4),
        "tax before credits": (lambda e: e["f1040"]["18"], get("c05800"), 12),
        "self-employment tax": (lambda e: e["f1040s2"]["4"], get("setax"), 2),
        "additional Medicare tax": (lambda e: e["f1040s2"]["11"] + e["f1040s2"]["17b"], get("ptax_amc"), 2),
        "net investment income tax": (lambda e: e["f1040s2"]["6"], get("niit"), 2),
        # Often limited by the tax, so the tables matter here too.
        "care credit": (lambda e: e["f1040s3"]["2"], get("c07180"), 5),
        "child and dependent credits": (lambda e: e["f1040"]["19"] + e["f1040"]["28"], get("c07220") + get("odc") + get("c11070"), 15),
        "earned income credit": (lambda e: e["f1040"]["27a"], get("eitc"), 12),
    }
    # These depend on whether the household itemizes. When both deductions lead to the same
    # final tax, TaxVault takes the standard deduction and Tax-Calculator may not.
    after_choice = {"taxable income", "business income deduction", "tax before credits", "care credit",
                    "child and dependent credits"}
    summary = collections.defaultdict(lambda: [0, 0, 0.0, []])
    skipped = collections.Counter()
    used = ties = 0
    model_total = get("iitax") + get("setax") + get("ptax_amc")
    for index, (e, (facts, row)) in enumerate(zip(ours, cases)):
        if "error" in e:
            raise SystemExit(e["error"])
        stops = [i["code"] for i in e["issues"] if i["level"] in ("unsupported", "fix")]
        if stops:
            skipped.update(stops)
            continue
        used += 1
        lines_by_form = {}
        for form in e["federal"]["forms"]:
            lines_by_form.setdefault(form["id"], {line["id"]: float(line["value"]) for line in form["lines"] if line["kind"] == "money"})
        net = float(e["federal"]["summary"]["total_tax"]) - float(e["federal"]["summary"]["refundable_credits"])
        entry = summary["final federal tax"]
        entry[0] += 1
        gap = net - float(model_total[index])
        if abs(gap) > FINAL_LIMIT:
            entry[1] += 1
            entry[3].append((round(gap, 2), index, net, round(float(model_total[index]), 2)))
        else:
            entry[2] = max(entry[2], abs(gap))
        different = (e["federal"]["summary"]["deduction_kind"] == "itemized") != bool(get("c04470")[index] > 0)
        ties += different
        for name, (mine, theirs, limit) in checks.items():
            if different and name in after_choice:
                continue
            try:
                left = mine(collections.defaultdict(lambda: collections.defaultdict(float), {k: collections.defaultdict(float, v) for k, v in lines_by_form.items()}))
            except KeyError as error:
                raise SystemExit(f"{name}: missing {error}")
            gap = left - float(theirs[index])
            entry = summary[name]
            entry[0] += 1
            entry[2] = max(entry[2], abs(gap)) if abs(gap) <= limit else entry[2]
            if abs(gap) > limit:
                entry[1] += 1
                entry[3].append((round(gap, 2), index, left, round(float(theirs[index]), 2)))
    print(f"{used} households compared, {len(cases) - used} stopped by TaxVault on purpose: {dict(skipped)}")
    print(f"{ties} households use a different deduction in the two programs with the same final tax")
    failures = 0
    for name, (count, bad, largest, examples) in summary.items():
        failures += bad
        limit = FINAL_LIMIT if name == "final federal tax" else checks[name][2]
        print(f"{name:30} {count - bad:5}/{count} within ${limit}  largest accepted gap ${largest:.2f}")
        for gap, index, left, right in sorted(examples, key=lambda x: -abs(x[0]))[: args.show]:
            print(f"      case {index}: TaxVault {left:,.0f}  Tax-Calculator {right:,.2f}  gap {gap:,.2f}  {cases[index][0]['filing']['status']}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
