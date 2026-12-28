#!/usr/bin/env python3
"""Compare TaxVault with PolicyEngine US, an independent open-source tax model.

    .venv/bin/pip install policyengine-us
    cargo build -p taxvault-engine --examples
    .venv/bin/python validation/compare_policyengine.py --count 400

This run covers what Tax-Calculator does not work out itself: IRA and student loan
deductions, HSA, savers and education credits, gifts, the premium tax credit, and California
income tax for full-year residents. Every household is synthetic, with a fixed seed.
"""

from __future__ import annotations

import argparse
import collections
import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNNER = ROOT / "target" / "debug" / "examples" / "evaluate"
YEAR = "2026"
STATUS = {"single": "SINGLE", "married_joint": "JOINT", "head_of_household": "HEAD_OF_HOUSEHOLD"}


def pick(rng, low, high, zero=0.0):
    return 0 if rng.random() < zero else rng.randint(low, high)


def household(rng: random.Random, index: int):
    status = rng.choices(list(STATUS), [45, 35, 20])[0]
    joint = status == "married_joint"
    top = rng.choice([45_000, 90_000, 160_000, 420_000])
    age, spouse_age = rng.randint(26, 64), rng.randint(26, 64)
    if rng.random() < 0.15:
        age = rng.randint(65, 80)
    kids = rng.choice([0, 1, 2]) if status != "head_of_household" else rng.choice([1, 2])
    kid_ages = [rng.randint(2, 16) for _ in range(kids)]
    wages = [pick(rng, 8_000, top), pick(rng, 5_000, top, 0.4) if joint else 0]
    business = pick(rng, 500, 40_000, 0.7)
    interest = pick(rng, 1, 4_000, 0.4)
    ordinary = pick(rng, 1, 6_000, 0.5)
    qualified = rng.randint(0, ordinary) if ordinary else 0
    long, short = pick(rng, -9_000, 30_000, 0.6), pick(rng, -9_000, 9_000, 0.7)
    student_loan = pick(rng, 100, 4_000, 0.6)
    ira = pick(rng, 200, 7_500, 0.6)
    covered = rng.random() < 0.6
    deferral = min(pick(rng, 500, 24_500, 0.5), wages[0] // 2) if covered else 0
    hsa = pick(rng, 100, 4_400, 0.7)
    gifts = pick(rng, 50, 9_000, 0.4)
    property_tax, mortgage = pick(rng, 500, 16_000, 0.6), pick(rng, 1_000, 32_000, 0.6)
    tuition = pick(rng, 200, 9_000, 0.75)
    aotc = rng.random() < 0.5
    unemployment = pick(rng, 500, 9_000, 0.85)
    benefits = pick(rng, 4_000, 38_000, 0.2) if age >= 65 else 0
    renter = property_tax == 0 and mortgage == 0
    withheld_state = int(0.045 * sum(wages))

    def w2(owner, amount, extra):
        oasdi = min(amount, 184_500)
        return {"owner": owner, "employer": "Employer", "box1": amount, "box2": int(amount * 0.12), "box3": oasdi,
                "box4": round(oasdi * 0.062, 2), "box5": amount,
                "box6": round(amount * 0.0145 + max(0, amount - 200_000) * 0.009, 2), **extra}

    def person(first, years):
        return {"first_name": first, "last_name": "Sample", "date_of_birth": f"{2026 - years}-06-15",
                "number_kind": "ssn_work", "claimed_as_dependent": "no", "full_time_student": "no"}

    def sale(amount, term):
        return {"description": term, "kind": "security", "reporting": "basis_reported", "term": term, "acquired": "various",
                "sold": "2026-06-01", "proceeds": max(amount, 0), "basis": max(-amount, 0)}

    facts = {
        "tax_year": 2026,
        "situations": {"answered": True},
        "residency": {"group": "citizen", "all_year": "yes", "spouse_work_authorized": "yes", "spouse_resident": "yes"},
        "filing": {"status": status, "community_state": "no", "us_home_over_half": "yes", "paid_over_half_of_home": "yes",
                   "hoh_marriage": "unmarried", "married_during_year": "no"},
        "you": person("Alex", age),
        "spouse": person("Jordan", spouse_age) if joint else {},
        "dependents": [
            {"first_name": f"Kid{i}", "last_name": "Sample", "date_of_birth": f"{2026 - a}-03-01", "relationship": "child",
             "months_lived_with_you": 12, "since_birth": "whole", "lived_in_us": "yes", "citizen_or_resident": "yes", "number_kind": "ssn_work",
             "self_supporting": "no", "files_joint_return": "no", "other_claim": "nobody"} for i, a in enumerate(kid_ages)],
        "screening": {"answered": True, "foreign_account": "no"},
        "w2": [w2(o, a, {"retirement_plan": covered and o == "you",
                          "box12": ([{"code": "D", "amount": deferral}] if deferral and o == "you" else []),
                          "states": [{"state": "CA", "wages": a, "withheld": withheld_state if o == "you" else 0}]})
               for o, a in zip(("you", "spouse"), wages) if a],
        "interest": [{"payer": "Bank", "taxable": interest}] if interest else [],
        "dividends": [{"payer": "Fund", "ordinary": ordinary, "qualified": qualified}] if ordinary else [],
        "sales": [sale(a, t) for a, t in ((short, "short"), (long, "long")) if a],
        "carryover": {"had_losses": "no"},
        "collectibles_sold": "no",
        "digital_asset_answer": "no",
        "businesses": [{"owner": "you", "activity": "Consulting", "code": "541600", "materially_participated": "yes", "cash_method": "yes",
                        "made_1099_payments": "no", "has_inventory": "no", "buys_equipment": "no",
                        "receipts": [{"payer": "Client", "form": "none", "amount": business}]}] if business else [],
        "government_payments": [{"payer": "EDD", "unemployment": unemployment, "from_california": "yes"}] if unemployment else [],
        "social_security": [{"net_benefits": benefits, "federal_withheld": 0}] if benefits else [],
        "adjustments": {"student_loan_interest": student_loan, "student_loan_confirmed": "yes", "ira_you": ira, "recent_distributions": 0},
        "hsa": [{"owner": "you", "coverage": "self_only", "months_eligible": 12, "your_contributions": hsa, "distributions": 0}] if hsa else [],
        "itemized": {"cash_gifts": gifts, "real_estate_tax": property_tax, "mortgage_interest": mortgage, "mortgage_within_limit": "yes"},
        "education": [{"who": "you", "school": "State University", "school_ein": "94-0000000", "school_address": "1 College Way, Fresno CA 93721",
                       "got_1098t": "yes", "got_1098t_last_year_box7": "no",
                       "qualified_expenses": tuition, "aotc_claimed_four_years": "no" if aotc else "yes",
                       "at_least_half_time": "yes", "finished_four_years": "no", "felony": "no"}] if tuition else [],
        "california": {"status": "full_year", "renter": "yes" if renter else "no", "renter_exempt_home": "no", "health_coverage_all_year": "yes",
                       "bought_without_tax": "no", "hsa_earnings": 0},
        "payments": {"prior_year_tax": 0},
        "choices": {"income_complete": True, "credit_denied": "no"},
    }
    # With a business, the premium credit and the health insurance deduction change each other.
    if not business and rng.random() < 0.4:
        benchmark, premium = rng.randint(200, 1_900), rng.randint(150, 2_100)
        facts["marketplace"] = [{"policy": "1", "premiums": [premium] * 12, "benchmark": [benchmark] * 12,
                                 "advance": [rng.choice([0, benchmark // 2])] * 12, "shared": "no", "alaska_or_hawaii": "no"}]
        facts["payments"]["household_dependents_income"] = 0

    y = lambda value: {YEAR: value}
    head, spouse = f"h{index}", f"s{index}"
    members = [head] + ([spouse] if joint else []) + [f"k{index}_{i}" for i in range(kids)]
    people = {
        head: {
            "age": y(age), "employment_income": y(wages[0]), "self_employment_income": y(business),
            "taxable_interest_income": y(interest), "qualified_dividend_income": y(qualified),
            "non_qualified_dividend_income": y(ordinary - qualified), "long_term_capital_gains": y(long),
            "short_term_capital_gains": y(short), "student_loan_interest": y(student_loan),
            "is_student_loan_interest_legally_obligated": None,
            "traditional_ira_contributions": y(ira), "ira_active_participant": y(covered),
            "traditional_401k_contributions": None,
            "charitable_cash_donations": y(gifts),
            "real_estate_taxes": y(property_tax), "deductible_mortgage_interest": y(mortgage), "home_mortgage_interest": y(mortgage),
            "qualified_tuition_expenses": y(tuition),
            "unemployment_compensation": y(unemployment), "social_security_retirement": y(benefits),
            "savers_credit_qualified_contributions": y(ira + deferral),
            "is_full_time_student": y(False), "is_tax_unit_head": y(True),
        }
    }
    people[head] = {k: v for k, v in people[head].items() if v is not None}
    student = bool(tuition)
    for name in ("is_enrolled_at_least_half_time_for_american_opportunity_credit", "is_pursuing_credential_for_american_opportunity_credit",
                 "attends_eligible_educational_institution_for_american_opportunity_credit", "has_american_opportunity_credit_1098_t_or_exception",
                 "has_american_opportunity_credit_institution_ein"):
        people[head][name] = y(student and aotc)
    people[head]["is_eligible_for_american_opportunity_credit"] = y(student and aotc)
    for name in ("has_lifetime_learning_credit_1098_t_or_exception", "attends_eligible_educational_institution_for_lifetime_learning_credit"):
        people[head][name] = y(student)
    if joint:
        people[spouse] = {"age": y(spouse_age), "employment_income": y(wages[1]), "is_tax_unit_spouse": y(True), "ira_active_participant": y(False)}
    for i, a in enumerate(kid_ages):
        people[f"k{index}_{i}"] = {"age": y(a), "is_tax_unit_dependent": y(True)}
    unit = {"members": members, "filing_status": y(STATUS[status]), "state_withheld_income_tax": y(withheld_state if wages[0] else 0),
            "health_savings_account_ald": y(hsa),
            # The model fills in Medicare premiums and a sales tax estimate when none are given.
            "itemized_medical_expenses": y(0), "state_and_local_sales_tax": y(0)}
    home = {"members": members, "state_code": y("CA")}
    rent = {"rent": y(24_000 if renter else 0)}
    people[head].update(rent)
    return facts, people, unit, home, members, joint


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=300)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--show", type=int, default=5)
    args = parser.parse_args()
    rng = random.Random(args.seed)
    cases = [household(rng, i) for i in range(args.count)]
    lines = "\n".join(json.dumps(case[0]) for case in cases)
    out = subprocess.run([str(RUNNER)], input=lines, capture_output=True, text=True, check=True)
    ours = [json.loads(line) for line in out.stdout.splitlines()]

    from policyengine_core.reforms import Reform
    from policyengine_us import Simulation

    # The model still estimates where California starts to reduce exemption credits in 2026.
    # The Franchise Tax Board has published the amounts.
    starts = {"SINGLE": 260_778, "SEPARATE": 260_778, "HEAD_OF_HOUSEHOLD": 391_173, "JOINT": 521_561, "SURVIVING_SPOUSE": 521_561}
    path = "gov.states.ca.tax.income.exemptions.phase_out.start"
    published = Reform.from_dict({f"{path}.{status}": {"2026-01-01.2026-12-31": start} for status, start in starts.items()}, country_id="us")

    situation = {k: {} for k in ("people", "tax_units", "households", "families", "spm_units", "marital_units")}
    for index, (_, people, unit, home, members, joint) in enumerate(cases):
        situation["people"].update(people)
        situation["tax_units"][f"t{index}"] = unit
        situation["households"][f"hh{index}"] = home
        situation["families"][f"f{index}"] = {"members": members}
        situation["spm_units"][f"u{index}"] = {"members": members}
        couple = members[: 2 if joint else 1]
        situation["marital_units"][f"m{index}"] = {"members": couple}
        for kid in members[len(couple):]:
            situation["marital_units"][f"m{kid}"] = {"members": [kid]}
    sim = Simulation(situation=situation, reform=published)
    get = lambda name: sim.calculate(name, int(YEAR), map_to="tax_unit")

    checks = {
        "IRA deduction": (lambda f, s: f["f1040s1"]["20"], "traditional_ira_deduction", 12),
        "student loan deduction": (lambda f, s: f["f1040s1"]["21"], "student_loan_interest_ald", 3),
        "adjusted gross income": (lambda f, s: f["f1040"]["11a"], "adjusted_gross_income", 15),
        "taxable income": (lambda f, s: f["f1040"]["15"], "taxable_income", 15),
        "nonrefundable education credits": (lambda f, s: f["f1040s3"]["3"], "education_tax_credits", 15),
        "savers credit": (lambda f, s: f["f1040s3"]["4"], "savers_credit", 5),
        "earned income credit": (lambda f, s: f["f1040"]["27a"], "eitc", 12),
        "federal income tax": (lambda f, s: s["federal"], "income_tax", 16),
        "income as a percentage of poverty": (lambda f, s: f["f8962"]["5"], "aca_magi_fraction", 0.01),
        "share of income to pay": (lambda f, s: f["f8962"]["7"], "aca_required_contribution_percentage", 0.00001),
        "premium tax credit": (lambda f, s: f["f8962"]["24"], "aca_magi", 12),
        "California adjusted gross income": (lambda f, s: float(s["ca"]["agi"]), "ca_agi", 15),
        "California taxable income": (lambda f, s: float(s["ca"]["taxable_income"]), "ca_taxable_income", 15),
        "California income tax": (lambda f, s: float(s["ca"]["total_tax"]), "ca_income_tax_before_refundable_credits", 10),
    }
    itemizes = get("tax_unit_itemizes")
    # When both deductions give the same final tax, the two programs may pick differently.
    after_choice = {"taxable income", "nonrefundable education credits", "savers credit"}
    # Advance payments that have to be repaid leave more tax for the credits to cover, and the
    # model does not add them to the tax.
    before_repayment = {"nonrefundable education credits", "savers credit", "federal income tax"}
    marketplace = {"income as a percentage of poverty", "share of income to pay", "premium tax credit"}
    ties = 0
    model = {name: get(variable) for name, (_, variable, _) in checks.items()}
    model["income as a percentage of poverty"] = model["income as a percentage of poverty"] * 100
    for index, (facts, *_) in enumerate(cases):
        # The benchmark and the premium are typed in, so the model only supplies the share to pay.
        for policy in facts.get("marketplace", []):
            pay = model["premium tax credit"][index] * model["share of income to pay"][index]
            model["premium tax credit"][index] = max(0, min(sum(policy["premiums"]), sum(policy["benchmark"]) - pay))
    stops, summary, used = collections.Counter(), collections.defaultdict(lambda: [0, 0.0, []]), 0
    for index, (e, case) in enumerate(zip(ours, cases)):
        blockers = [i["code"] for i in e["issues"] if i["level"] in ("unsupported", "fix")]
        if blockers:
            stops.update(blockers)
            continue
        used += 1
        forms = collections.defaultdict(lambda: collections.defaultdict(float))
        for form in e["federal"]["forms"]:
            if form["id"] not in forms:
                forms[form["id"]] = collections.defaultdict(float, {l["id"]: float(l["value"]) for l in form["lines"] if l["kind"] in ("money", "count", "ratio")})
        top = e["federal"]["summary"]
        extra = {
            "federal": float(top["total_tax"]) - float(top["refundable_credits"]) + forms["f1040s3"]["9"]
            - forms["f1040s2"]["4"] - forms["f1040s2"]["11"] - forms["f1040s2"]["17b"],
            "ca": e["california"]["summary"],
        }
        different = (top["deduction_kind"] == "itemized") != bool(itemizes[index])
        ties += different
        for name, (mine, _, limit) in checks.items():
            if different and name in after_choice or forms["f1040s2"]["1a"] and name in before_repayment:
                continue
            # Outside 100% to 400% of poverty the credit depends on more than the numbers.
            if name in marketplace and ("f8962" not in forms or not 100 <= forms["f8962"]["5"] <= 400):
                continue
            gap = mine(forms, extra) - float(model[name][index])
            entry = summary[name]
            entry[0] += 1
            if abs(gap) > limit:
                entry[2].append((round(gap, 2), index, mine(forms, extra), round(float(model[name][index]), 2)))
            else:
                entry[1] = max(entry[1], abs(gap))
    print(f"{used} households compared, {len(cases) - used} stopped by TaxVault on purpose: {dict(stops)}")
    print(f"{ties} households use a different deduction in the two programs")
    bad = 0
    for name, (count, largest, examples) in summary.items():
        bad += len(examples)
        print(f"{name:35} {count - len(examples):4}/{count} within ${checks[name][2]}  largest accepted gap ${largest:.2f}")
        for gap, index, left, right in sorted(examples, key=lambda x: -abs(x[0]))[: args.show]:
            print(f"      case {index}: TaxVault {left:,.0f}  PolicyEngine {right:,.2f}  gap {gap:,.2f}  {cases[index][0]['filing']['status']}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
