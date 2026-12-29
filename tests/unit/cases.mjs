// More complete returns than the examples, chosen so that every question on every screen
// appears in at least one of them.
import { EXAMPLES, example, json } from "./engine.mjs";

export const merge = (base, change) => {
  if (Array.isArray(change) || change === null || typeof change !== "object") return change;
  const out = { ...base };
  for (const [key, value] of Object.entries(change)) out[key] = merge(out[key] ?? {}, value);
  return out;
};
export const from = (name, change) => merge(structuredClone(example(name).facts), change);

const person = { first_name: "Jordan", last_name: "Sample", date_of_birth: "1991-03-02", number_kind: "ssn_work", claimed_as_dependent: "no" };
const parent = {
  first_name: "Pat", last_name: "Sample", date_of_birth: "1950-04-01", relationship: "parent", months_lived_with_you: 0, number_kind: "ssn_work", citizen_or_resident: "yes",
  lived_in_us: "no", self_supporting: "no", files_joint_return: "no", other_claim: "nobody", income_over_limit: "no", you_supported: "yes",
};
const business = {
  owner: "you", activity: "Design", code: "541400", materially_participated: "yes", cash_method: "yes", made_1099_payments: "yes", filed_1099s: "yes", has_inventory: "no", buys_equipment: "no", started_this_year: "no",
  receipts: [{ payer: "Client", form: "1099-NEC", amount: 30000 }], other: [{ description: "Software", amount: 300 }],
};

export const CASES = {
  ...Object.fromEntries(EXAMPLES.map((name) => [name, example(name).facts])),

  worker_on_h1b: from("single_wages", {
    residency: {
      group: "visa", all_year: "", days_current: 360, days_prior1: 350, days_prior2: 340, exempt_group: "none", prior1_exempt: "none", prior2_exempt: "none", resident_last_year: "no",
      first_day: "2026-01-01", moved_away: "no", work_authorized: "yes",
    },
    nonresident: { treaty_claim: "no" }, payments: { prior_year_tax: 5000, prior_year_agi: 60000, estimated: [{ date: "2026-06-15", amount: 300 }] },
    california: { status: "full_year", renter: "yes", health_coverage_all_year: "yes", bought_without_tax: "yes", use_tax: 40, hsa_earnings: 0, estimated: [{ date: "2026-06-15", amount: 100 }] },
  }),
  parent_on_h1b: from("single_parent_credits", {
    screening: { foreign_account: "yes", foreign_account_over_10k: "yes", foreign_account_countries: "India, United Arab Emirates, Singapore, United Kingdom, South Korea", foreign_funds: "no", foreign_assets_over_8938: "no" }, nonresident: { treaty_claim: "no" },
    residency: {
      group: "visa", all_year: "", days_current: 365, days_prior1: 365, days_prior2: 366, exempt_group: "none", prior1_exempt: "none", prior2_exempt: "none", resident_last_year: "yes",
      moved_away: "no", work_authorized: "yes", public_benefit_eligible: "no",
    },
  }),
  teacher_on_j1: from("student_with_treaty", {
    residency: { exempt_group: "teacher", exempt_years_before: null, exempt_years_in_last_six: 1, exempt_all_year: "no", nonexempt_days: 20, visa_type: "J-1", india_article_21: "" },
    nonresident: { changed_status: "yes", status_change_note: "J-1 to O-1, 12/12/2026", entry_visa: "J-1", worked_abroad: "yes", pay_abroad: 2000 },
  }),
  nonresident_with_a_spouse: from("student_from_india", {
    screening: { foreign_account: "yes", foreign_account_over_10k: "yes" }, dividends: [{ payer: "Broker", ordinary: 400, qualified: 300, exempt_nonresident: 150 }], filing: { status: "married_separate", lived_apart_all_year: "no", spouse_itemizes: "no" }, spouse: person, residency: { spouse_election: "no" },
    situations: { government: true }, government_payments: [{ payer: "Franchise Tax Board", unemployment: 100, from_california: "yes", state_refund: 500, deducted_last_year: "nonresident_limited", state_refund_taxable: 120 }],
  }),
  citizen_with_a_nonresident_spouse: from("retired_couple", { residency: { spouse_resident: "no", spouse_election: "yes", election_history: "first" }, spouse: { number_kind: "itin" } }),
  spouse_who_died: from("retired_couple", { filing: { spouse_died: true, spouse_death_date: "2026-08-14" } }),
  separated_in_california: from("single_wages", {
    filing: { status: "married_separate", lived_apart_all_year: "no", lived_apart_last_six_months: "yes", spouse_itemizes: "no", community_split: "yes" },
    spouse: { first_name: "Jordan", last_name: "Sample" }, residency: { spouse_resident: "yes" },
    california: { status: "full_year", renter: "no", health_coverage_all_year: "yes", bought_without_tax: "no" },
  }),
  // The choice was made on a joint return in an earlier year. Now they file apart.
  separate_after_the_choice: from("single_wages", {
    filing: { status: "married_separate", lived_apart_all_year: "no", lived_apart_last_six_months: "no", spouse_itemizes: "no", community_state: "no" },
    spouse: { first_name: "Jordan", last_name: "Sample" }, residency: { spouse_resident: "no", spouse_election: "yes", election_history: "applies" },
  }),
  student_who_files_jointly: from("student_from_india", {
    filing: { status: "married_joint", us_home_over_half: "yes", together_at_year_end: "yes" }, spouse: person, payments: { joint_last_year: "no" }, collectibles_sold: "no",
    residency: { spouse_election: "yes", election_history: "first", spouse_resident: "yes", spouse_work_authorized: "yes" }, california: { spouse_same: "yes" },
  }),
  parent_with_marketplace: from("single_parent_credits", {
    situations: { marketplace: true }, payments: { household_dependents_income: 0 },
    marketplace: [{ policy: "0001", premiums: Array(12).fill(500), benchmark: Array(12).fill(520), advance: Array(12).fill(400), shared: "no", alaska_or_hawaii: "no" }],
  }),
  widow_with_a_child: from("single_parent_credits", { filing: { status: "surviving_spouse", spouse_death_year: 2025, unmarried_since_death: "yes", paid_over_half_of_home: "yes" } }),
  student_with_investments: from("single_wages", {
    you: { date_of_birth: "2006-05-01", claimed_as_dependent: "no", full_time_student: "yes" }, filing: { kiddie_exempt: "yes" },
    situations: { interest: true, adjustments: true }, interest: [{ payer: "Bank", taxable: 9000 }], adjustments: { student_loan_interest: 900, student_loan_confirmed: "yes", student_loan_unrelated: "yes" }, payments: { joint_last_year: "no" },
  }),
  joint_and_everything: from("family_two_children", {
    adjustments: { ira_spouse: 100, roth_spouse: 100, educator_spouse: 200 },
    education: [{
      who: "dependent", dependent: 0, school: "State College", school_address: "1 College Way, Fresno CA", school_ein: "11-1111111", got_1098t: "yes", got_1098t_last_year_box7: "no", qualified_expenses: 3000, books: 200,
      aotc_claimed_four_years: "no", at_least_half_time: "yes", finished_four_years: "no", felony: "no",
    }, {
      who: "dependent", dependent: 0, school: "Second College", school_address: "2 College Way, Fresno CA", school_ein: "22-2222222", got_1098t: "yes", got_1098t_last_year_box7: "no", qualified_expenses: 500, books: 0,
    }],
    situations: { adjustments: true, education: true, business: true, government: true, other_income: true, digital_income: true, dividends: true, car_loan: true, retirement: true },
    dependents: [...example("family_two_children").facts.dependents, parent],
    digital_asset_answer: "yes", digital_income: [{ description: "Tokens", kind: "reward", amount: 90, federal_withheld: 20 }], payments: { joint_last_year: "yes" },
    interest: [{ payer: "City bonds", taxable: 100, tax_exempt: 400, tax_exempt_california: 200 }],
    dividends: [{ payer: "Fund", ordinary: 500, qualified: 300, tax_exempt: 90, tax_exempt_california: 40, us_obligations: 20, california_half: "yes" }],
    businesses: [
      {
        ...business, owner: "spouse", health_premiums: 1200, health_is_marketplace: "no", vehicle_interest: 100,
        vehicle: { in_service: "2024-01-01", business_miles_first_half: 100, business_miles_second_half: 200, commuting_miles: 0, other_miles: 5000, available_off_duty: "yes", another_vehicle: "yes", evidence: "yes", written_evidence: "yes" },
        home_office: { regular_and_exclusive: "yes", principal_place: "yes", office_sqft: 100, home_sqft: 1000, months: 12 },
        street: "1 Main St", city: "Fresno", state: "CA", zip: "93721",
      },
    ],
    government_payments: [{ payer: "EDD", unemployment: 2000, repaid: 100, family_leave: 500, federal_withheld: 10, from_california: "yes", state_refund: 300, deducted_last_year: "yes", state_refund_taxable: 120 }],
    other_income: [{ kind: "gambling", description: "Lottery", amount: 60, federal_withheld: 0, california_lottery: true }],
    retirement: [{ owner: "spouse", payer: "Old plan", gross: 4000, taxable: 4000, codes: "1", is_ira: "yes", has_basis: "no", to_roth: "no", federal_withheld: 400, state_withheld: 80, state: "CA", penalty_exception: 1000, penalty_exception_code: "08" }],
    car_loans: [{ vin: "1FTFW1E50NFA00000", interest: 800, deducted_in_business: 100, new_vehicle: "yes", us_assembled: "yes", personal_use: "yes", loan_after_2024: "yes", lender_unrelated: "yes" }],
  }),
  business_with_a_loss: from("single_wages", {
    situations: { business: true }, businesses: [{ ...business, receipts: [{ payer: "Client", form: "none", amount: 500 }], supplies: 2000, all_at_risk: "yes" }], california: { customers_there: "no" },
  }),
  student_who_freelanced_and_moved: json("validation/hand/student_freelance_and_move.json").facts,
  moved_with_a_business: from("moved_to_california", {
    situations: { business: true }, businesses: [business], california: { part_business: 9000, part_adjustments: 500, renter_months: 6 },
  }),
  // The yearly totals do not show which part belongs to the months in California.
  moved_with_savings: from("moved_to_california", {
    situations: { retirement: true, adjustments: true, hsa: true }, payments: { joint_last_year: "no" }, adjustments: { ira_you: 6400, recent_distributions: 0 },
    w2: example("moved_to_california").facts.w2.map((job, i) => (i ? job : { ...job, box12: [{ code: "W", amount: 4000 }] })), hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 0, distributions: 0 }],
    retirement: [
      { owner: "you", payer: "Old IRA", gross: 5000, taxable: 5000, is_ira: "yes", has_basis: "no", to_roth: "no", codes: "1", penalty_exception: 0, federal_withheld: 500 },
      { owner: "you", payer: "Inherited IRA", gross: 3000, taxable: 3000, is_ira: "yes", has_basis: "no", to_roth: "no", codes: "4", federal_withheld: 300 },
    ],
    california: { part_retirement: 5000, part_early: 2000, part_hsa: 1000, part_wages_differ: "yes", hsa_earnings: 0, withheld_592b: 60 },
  }),
  student_and_marketplace: from("single_wages", {
    choices: { credit_denied: "no" },
    situations: { education: true, marketplace: true },
    education: [{
      who: "you", school: "State College", school_address: "1 College Way, Fresno CA", school_ein: "11-1111111", got_1098t: "yes", got_1098t_last_year_box7: "no", qualified_expenses: 3000, books: 200, aotc_claimed_four_years: "no",
      at_least_half_time: "yes", finished_four_years: "no", felony: "no",
    }],
    marketplace: [{ policy: "0001", premiums: Array(12).fill(400), benchmark: Array(12).fill(420), advance: Array(12).fill(0), shared: "no", alaska_or_hawaii: "no" }],
  }),
  // Four returns for the questions that only matter in less common situations.
  young_worker_with_tips: from("single_wages", {
    you: { date_of_birth: "2005-03-01", full_time_student: "no" }, situations: { adjustments: true, other_income: true }, adjustments: { student_loan_interest: 0, recent_distributions: 0 },
    w2: [{ owner: "you", employer: "Cafe", ein: "12-3456789", box1: 24000, box2: 900, box3: 21000, box4: 1488, box5: 24000, box6: 348, box7: 3000, box12: [{ code: "D", amount: 800 }, { code: "TP", amount: 3000 }, { code: "TT", amount: 400 }], states: [{ state: "TX", wages: 0, withheld: 0 }] }],
    other_income: [{ kind: "other", description: "Study payment", amount: 150, federal_withheld: 0 }],
  }),
  couple_who_save: from("single_wages", {
    you: { full_time_student: "no" }, filing: { status: "married_joint" }, spouse: { ...person, full_time_student: "no" }, residency: { spouse_resident: "yes", spouse_work_authorized: "yes" }, situations: { adjustments: true },
    adjustments: { recent_distributions: 400, withdrawn_on_joint_returns: "no", withdrawn_apart_you: 100, withdrawn_apart_spouse: 200, able_you: 100, able_spouse: 50, after_tax_you: 60, after_tax_spouse: 70 },
    w2: [
      { owner: "you", employer: "One", box1: 26000, box2: 600, box3: 26000, box4: 1612, box5: 26000, box6: 377, box12: [{ code: "D", amount: 900 }], states: [{ state: "TX", wages: 0, withheld: 0 }] },
      { owner: "spouse", employer: "Two", box1: 14000, box2: 200, box3: 14000, box4: 868, box5: 14000, box6: 203, box12: [{ code: "D", amount: 700 }], states: [{ state: "TX", wages: 0, withheld: 0 }] },
    ],
  }),
  moved_and_rented: from("moved_to_california", {
    w2: [
      { owner: "you", employer: "One", box1: 17000, box2: 900, box3: 17000, box4: 1054, box5: 17000, box6: 246.5, states: [{ state: "OR", wages: 17000, withheld: 1100 }] },
      { owner: "you", employer: "Two", box1: 21000, box2: 1300, box3: 21000, box4: 1302, box5: 21000, box6: 304.5, ca_sdi: 273, states: [{ state: "CA", wages: 21000, withheld: 300 }] },
    ],
    california: { renter: "yes", renter_exempt_home: "no", renter_months: 6, part_wages: 21000 },
  }),
  retired_with_an_ira: from("retired_couple", {
    filing: { together_at_year_end: "yes" },
    retirement: [{ owner: "you", payer: "My IRA", gross: 9000, codes: "7", is_ira: "yes", has_basis: "no", to_roth: "no", taxable_not_determined: true, federal_withheld: 0 }],
  }),
  gave_from_an_ira: from("retired_couple", {
    you: { date_of_birth: "1951-02-02" }, spouse: { date_of_birth: "1970-11-20" },
    retirement: [
      { owner: "you", payer: "My IRA", gross: 9000, taxable: 9000, codes: "7", is_ira: "yes", has_basis: "no", to_roth: "no", to_charity: 2000, federal_withheld: 0 },
      { owner: "spouse", payer: "City pension", gross: 12000, taxable: 12000, is_ira: "no", codes: "3", past_minimum_age: "no", federal_withheld: 0 },
    ],
    ira_gifts: { deducted_you: 500 },
  }),
  spouse_gave_from_an_ira: from("retired_couple", {
    spouse: { date_of_birth: "1950-11-20" }, ira_gifts: { deducted_spouse: 400 },
    retirement: [{ owner: "spouse", payer: "Spouse's IRA", gross: 40000, taxable: 40000, codes: "7", is_ira: "yes", has_basis: "no", to_roth: "no", to_charity: 1500, federal_withheld: 2000 }],
  }),
  // Whether this return has to be filed depends on the gains inside the broker's total.
  small_trader: from("single_wages", {
    you: { date_of_birth: "1955-06-01" }, situations: { sales: true }, carryover: { had_losses: "no" }, wash_sales: "no",
    w2: [{ ...example("single_wages").facts.w2[0], box1: 12000, box2: 0, box3: 12000, box4: 744, box5: 12000, box6: 174 }],
    sales: [{ description: "Broker total", kind: "security", reporting: "basis_reported", proceeds: 30000, basis: 30000, summary: true, term: "short", gains_only: 5000 }],
  }),
  separated_in_texas: from("single_parent_credits", {
    you: { full_time_student: "no" },
    situations: { adjustments: true, care: true }, spouse: { first_name: "Jordan", last_name: "Sample" }, residency: { spouse_resident: "yes" }, adjustments: { ira_you: 1000, spouse_covered: "no", recent_distributions: 0 },
    filing: { status: "married_separate", lived_apart_all_year: "no", lived_apart_last_six_months: "no", community_state: "yes", community_split: "yes", spouse_itemizes: "no" },
    w2: [{ owner: "you", employer: "Example Co", box1: 26000, box2: 900, box3: 26000, box4: 1612, box5: 26000, box6: 377, box10: 3000, states: [{ state: "TX", wages: 0, withheld: 0 }] }],
    care: { ...example("family_two_children").facts.care, spouse_earned: 1000, your_student_months: 0, spouse_student_months: 6, spouse_low_months: 6, spouse_student_earnings: 500 },
  }),
  two_students_with_children: from("family_two_children", {
    filing: { together_at_year_end: "yes" },
    w2: [
      { owner: "you", employer: "One", box1: 4000, box2: 0, box3: 4000, box4: 248, box5: 4000, box6: 58, states: [{ state: "TX", wages: 0, withheld: 0 }] },
      { owner: "spouse", employer: "Two", box1: 5000, box2: 0, box3: 5000, box4: 310, box5: 5000, box6: 72.5, states: [{ state: "TX", wages: 0, withheld: 0 }] },
    ],
    california: { status: "none", other_state: "TX" }, situations: { hsa: false }, hsa: [],
    care: { your_student_months: 9, spouse_student_months: 9, your_low_months: 9, spouse_low_months: 9, both_student_months: 8, your_student_earnings: 1000, spouse_student_earnings: 4000 },
  }),
  both_disabled_for_a_while: from("family_two_children", {
    filing: { together_at_year_end: "yes" },
    w2: [
      { owner: "you", employer: "One", box1: 4000, box2: 0, box3: 4000, box4: 248, box5: 4000, box6: 58, states: [{ state: "TX", wages: 0, withheld: 0 }] },
      { owner: "spouse", employer: "Two", box1: 5000, box2: 0, box3: 5000, box4: 310, box5: 5000, box6: 72.5, states: [{ state: "TX", wages: 0, withheld: 0 }] },
    ],
    california: { status: "none", other_state: "TX" }, situations: { hsa: false }, hsa: [],
    care: { your_student_months: 4, your_disability: "yes", your_low_months: 4, your_student_earnings: 0, spouse_student_months: 3, spouse_disability: "yes", spouse_low_months: 3, spouse_student_earnings: 0, both_student_months: 0 },
  }),
  separated_parent: from("single_parent_credits", { filing: { hoh_marriage: "lived_apart", community_state: "no" } }),
  married_to_a_nonresident: from("single_parent_credits", { filing: { hoh_marriage: "nonresident_spouse", lived_apart_last_six_months: "no", community_state: "yes", community_split: "yes" } }),
  child_claimed_by_the_other_parent: from("single_parent_credits", { dependents: [{ ...example("single_parent_credits").facts.dependents[0], other_claim: "released" }] }),
  student_with_forms_1042s: from("student_from_india", {
    situations: { form_1042s: true, dividends: false }, dividends: [], payments: { joint_last_year: "no" },
    form_1042s: [
      { payer: "State University", income_code: "16", income: 3000, exemption_code: "04", withheld: 0 }, { payer: "State University", income_code: "16", income: 1000, exemption_code: "00", withheld: 140 },
      { payer: "Broker", income_code: "06", income: 400, exemption_code: "00", withheld: 100 }, { payer: "Bond fund", income_code: "06", income: 70, exemption_code: "02", withheld: 0 },
      { payer: "Bank", income_code: "29", income: 90, exemption_code: "02", withheld: 0 }, { payer: "Broker", income_code: "37", income: 60, exemption_code: "02", withheld: 0, over_basis: "no" },
    ],
    residency: { citizenship: "China", tax_residence: "China", india_article_21: "" },
    nonresident: { passport_country: "China", dividend_rate: 10, treaty_claim: "yes", treaty: [{ country: "China", article: "20(b)", amount: 3000, entered: "form1042s", months_claimed_before: 0, taxed_abroad: "no", taxed_by_state: "yes" }] },
  }),
  au_pair: from("student_from_india", {
    situations: { job: false, interest: false, dividends: false, sales: false, other_income: true }, w2: [], interest: [], dividends: [], sales: [], digital_asset_answer: "no",
    residency: { exempt_group: "teacher", exempt_years_in_last_six: 1, india_article_21: "no", visa_type: "J-1" }, other_income: [{ kind: "household", description: "Au pair stipend", amount: 11000, federal_withheld: 0 }],
    payments: { joint_last_year: "no" },
  }),
  couple_with_a_treaty: from("family_two_children", {
    w2: [
      { owner: "you", employer: "University", box1: 30000, box2: 900, box3: 30000, box4: 1860, box5: 30000, box6: 435, states: [{ state: "TX", wages: 0, withheld: 0 }] },
      { owner: "spouse", employer: "Shop", box1: 5500, box2: 0, box3: 5500, box4: 341, box5: 5500, box6: 79.75, states: [{ state: "TX", wages: 0, withheld: 0 }] },
    ],
    california: { status: "none", other_state: "TX" }, situations: { hsa: false }, hsa: [], care: { spouse_student_months: 0 }, you: { full_time_student: "yes" }, spouse: { full_time_student: "no" }, nonresident: { treaty_claim: "yes", treaty: [{ owner: "you", country: "China", article: "20(c)", amount: 5000, entered: "w2" }] },
    residency: {
      group: "visa", all_year: "", days_current: 200, days_prior1: 350, days_prior2: 340, exempt_group: "none", prior1_exempt: "part", prior1_counted: 92, prior2_exempt: "part", prior2_counted: 10, resident_last_year: "no",
      first_day: "2026-01-01", moved_away: "no", work_authorized: "yes", public_benefit_eligible: "no", spouse_resident: "yes", spouse_work_authorized: "yes",
    },
  }),
  // Two young people who file together only to get back what was withheld.
  parents_claim_the_spouse: from("single_wages", {
    filing: { status: "married_joint", together_at_year_end: "yes" }, residency: { spouse_resident: "yes", spouse_work_authorized: "yes" }, you: { date_of_birth: "2004-05-05" }, spouse: { ...person, date_of_birth: "2006-02-02", claimed_as_dependent: "yes" },
    w2: [{ owner: "you", employer: "Shop", box1: 8000, box2: 300, box3: 8000, box4: 496, box5: 8000, box6: 116, states: [{ state: "TX", wages: 0, withheld: 0 }] }],
  }),
  hsa_spent_on_other_things: from("single_wages", {
    situations: { hsa: true }, hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 1000, distributions: 3000, qualified_expenses: 500, penalty_free: "no", penalty_free_part: 700 }],
  }),
  plan_loan_partly_put_back: from("single_wages", {
    payments: { joint_last_year: "no" }, situations: { retirement: true }, retirement: [
      { owner: "you", payer: "Old plan", gross: 6000, taxable: 6000, codes: "1M", is_ira: "no", rolled_over: 2000, to_roth: "no", penalty_exception: 0, federal_withheld: 0 },
      { owner: "you", payer: "New plan", gross: 1000, taxable: 1000, codes: "1L", is_ira: "no", rolled_over: 0, penalty_exception: 0, federal_withheld: 0 },
    ],
  }),
  annuity_payments: from("high_income_couple", {
    situations: { retirement: true }, retirement: [{ owner: "you", payer: "Insurance Co", gross: 12000, taxable: 9000, codes: "7D", is_ira: "no", federal_withheld: 900 }],
  }),
  moved_here_in_spring: from("single_parent_credits", { dependents: [{ ...example("single_parent_credits").facts.dependents[0], lived_in_us: "no", months_in_us: 9 }] }),
  care_for_a_parent: from("single_parent_credits", {
    situations: { care: true }, care: { ...example("family_two_children").facts.care, people: [{ dependent: 0, expenses: 3000 }], your_student_months: 0 },
    dependents: [example("single_parent_credits").facts.dependents[0], { ...parent, months_lived_with_you: 12, lived_in_us: "yes", disabled: true, unable_to_self_care: "yes" }],
  }),
  child_in_college: from("single_parent_credits", { dependents: [{ ...example("single_parent_credits").facts.dependents[0], date_of_birth: "2006-03-01", full_time_student: "yes" }] }),
  child_released_by_the_other_parent: from("single_wages", {
    dependents: [{ ...example("single_parent_credits").facts.dependents[0], months_lived_with_you: 4, other_claim: "received" }], choices: { credit_denied: "no" },
  }),
  home_for_a_parent: from("single_wages", {
    filing: { status: "head_of_household", hoh_marriage: "unmarried", paid_over_half_of_home: "no", paid_for_parents_home: "yes" }, dependents: [parent], choices: { credit_denied: "no" },
  }),
  divorced_in_texas: from("single_wages", { filing: { married_during_year: "ended", community_state: "yes", community_split: "yes" } }),
  young_parent: from("single_parent_credits", {
    you: { date_of_birth: "2006-04-12", full_time_student: "yes" }, filing: { lived_with_relative: "no" },
    dependents: [
      { ...example("single_parent_credits").facts.dependents[0], first_name: "Ana", date_of_birth: "2024-02-02" },
      { ...example("single_parent_credits").facts.dependents[0], first_name: "Ben", date_of_birth: "2026-03-02", since_birth: "whole", number_kind: "died", lived_in_us: "yes" },
    ],
  }),
  student_whose_parents_do_not_claim: from("single_wages", {
    you: { date_of_birth: "2005-05-01", claimed_as_dependent: "yes", claimed_by_other: "no" }, situations: { adjustments: true }, adjustments: { student_loan_interest: 300, student_loan_confirmed: "yes", student_loan_unrelated: "yes" },
    filing: { us_home_over_half: "yes" },
  }),
  health_plan_that_changed: from("single_wages", {
    situations: { hsa: true }, hsa: [{ owner: "you", coverage: "changed", months_eligible: 10, months_family: 4, december_coverage: "family", your_contributions: 2000, distributions: 0 }],
  }),
  one_hsa_in_the_family: from("family_two_children", { hsa: [{ owner: "you", coverage: "family", months_eligible: 12, your_contributions: 900, distributions: 0, other_spouse_has_hsa: "no" }] }),
  refinanced: from("high_income_couple", { itemized: { points_not_on_1098: 120 } }),
  moved_a_plan_to_a_roth_ira: from("single_wages", {
    situations: { retirement: true }, retirement: [{ owner: "you", payer: "Old plan", gross: 5000, taxable: 5000, codes: "7", is_ira: "no", rolled_over: 5000, to_roth: "no", federal_withheld: 0 }],
  }),
  new_laptop: from("single_wages", { situations: { business: true }, businesses: [{ ...business, started_this_year: "yes", startup_costs: 1200, small_equipment: 2600 }], payments: { joint_last_year: "no" }, california: { customers_there: "yes" } }),
  nonresident_of_california: from("single_wages", {
    w2: [{ ...example("single_wages").facts.w2[0], states: [{ state: "CA", wages: 9000, withheld: 200 }, { state: "NV", wages: 0, withheld: 0 }] }], california: { status: "nonresident", other_state: "NV", bought_without_tax: "no", part_wages: 9000 },
  }),
  graduate_student: from("single_wages", {
    you: { full_time_student: "yes" },
    situations: { adjustments: true, other_income: true }, adjustments: { roth_you: 5000, graduate_stipend: "yes", recent_distributions: 0 },
    w2: [{ owner: "you", employer: "University", box1: 2000, box2: 0, box3: 0, box4: 0, box5: 0, box6: 0, states: [{ state: "TX", wages: 0, withheld: 0 }] }],
    other_income: [{ kind: "scholarship", description: "Stipend", amount: 30000, federal_withheld: 0 }], payments: { joint_last_year: "no" },
  }),
  home_bought_from_a_neighbor: from("high_income_couple", { itemized: { mortgage_not_on_1098: 900, mortgage_other_person: "yes" } }),
  nonresident_who_lent_money: from("student_from_india", {
    interest: [{ payer: "A friend", taxable: 900, nonresident_kind: "other" }], nonresident: { interest_rate: 15 },
  }),
  odd_jobs: from("family_two_children", {
    situations: { other_income: true }, personal_1099k: 700,
    other_income: [
      { kind: "household", owner: "spouse", description: "Babysitting", amount: 1800, federal_withheld: 0 }, { kind: "strike", owner: "you", description: "Strike pay", amount: 900, federal_withheld: 0 },
      { kind: "jury_duty", description: "Jury duty", amount: 200, given_to_employer: 150, federal_withheld: 0 }, { kind: "alaska_fund", description: "Dividend", amount: 1000, federal_withheld: 0 },
    ],
  }),
};

/** Returns with far more on them than one person has, to put something in every box TaxVault can fill. */
const kid = (first_name, date_of_birth, more) => ({
  first_name, last_name: "Sample", date_of_birth, relationship: "child", months_lived_with_you: 12, lived_in_us: "yes", citizen_or_resident: "yes", number_kind: "ssn_work",
  self_supporting: "no", files_joint_return: "no", other_claim: "nobody", you_supported: "yes", income_over_limit: "no", ...more,
});
const unable = { disabled: true, unable_to_self_care: "yes" };
const w2 = (box1, box2, more) => ({
  owner: "you", employer: "Example Co", ein: "12-3456789", box1, box2, box3: Math.min(box1, 184500), box4: Math.min(box1, 184500) * 0.062, box5: box1, box6: box1 * 0.0145 + Math.max(0, box1 - 200000) * 0.009,
  states: [{ state: "TX", wages: 0, withheld: 0 }], ...more,
});
const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const student = (school, more) => ({
  who: "you", school, school_address: "1 College Way, Fresno CA", school_ein: "11-1111111", got_1098t: "yes", got_1098t_last_year_box7: "no", qualified_expenses: 3000, books: 200,
  aotc_claimed_four_years: "no", at_least_half_time: "yes", finished_four_years: "no", felony: "no", ...more,
});
const sold = (i, more) => ({ description: `${i}.5 BTC`, kind: "digital", reporting: "basis_not_reported", acquired: "2024-01-15", sold: "2026-04-03", proceeds: 1000 + i, basis: 700.25, ...more });
const policy = (months, more) => ({ policy: "0001", premiums: months.map((on) => on * 450), benchmark: months.map((on) => on * 480), advance: months.map((on) => on * 300), shared: "no", alaska_or_hawaii: "no", ...more });

export const FULL = {
  large_family: from("family_two_children", {
    you: { blind: true }, spouse: { blind: true }, filing: { presidential_fund_you: true, presidential_fund_spouse: true }, residency: { group: "green_card", work_authorized: "no", spouse_work_authorized: "no" },
    w2: times(7, (i) => w2(8000 + i, 500, { employer: `Cafe ${i}`, ein: `12-34567${10 + i}`, owner: i ? "you" : "spouse", box10: i === 1 ? 9000 : "", box12: [{ code: "TP", amount: 1000 + i }, { code: "TT", amount: 200 + i }] })),
    dependents: [
      kid("Ana", "2006-03-01", { full_time_student: "yes", ...unable }), kid("Ben", "1999-03-01", unable), kid("Cal", "2008-03-01", unable), kid("Dee", "2006-05-01", { full_time_student: "yes", ...unable }), kid("Eli", "2018-03-01"), kid("Fay", "2020-03-01"),
    ],
    care: {
      providers: times(4, (i) => ({ name: `Day Care ${i}`, address: "5 Main St", city: "Fresno", state: "CA", zip: "93721", household_employee: "no", related: "no", amount: 6000 })),
      people: [{ dependent: 1, expenses: 9000 }, { dependent: 3, expenses: 4000 }, { dependent: 2, expenses: 5000 }], paid_last_year_expenses: "no",
    },
    hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 1000, distributions: 0 }, { owner: "spouse", coverage: "self_only", months_eligible: 12, your_contributions: 500, distributions: 900, rolled_over: 100, qualified_expenses: 300 }],
    education: [student("State College", { who: "dependent", dependent: 0, got_1098t: "no", got_1098t_last_year_box7: "yes" }), student("Second College", { who: "dependent", dependent: 0, got_1098t: "no", got_1098t_last_year_box7: "yes" })],
    car_loans: times(3, (i) => ({ vin: `1FTFW1E50NFA0000${i}`, interest: 300, new_vehicle: "yes", us_assembled: "yes", personal_use: "yes", loan_after_2024: "yes", lender_unrelated: "yes" })),
    interest: times(17, (i) => ({ payer: `Bank ${i}`, taxable: 100 + i, early_withdrawal_penalty: 5 })), dividends: times(16, (i) => ({ payer: `Fund ${i}`, ordinary: 50 + i, qualified: 20, capital_gain: 10, section_199a: 5 })),
    payments: { apply_to_next_year: 100, extension: 50, prior_overpayment: 60 },
  }),
  every_cost: from("single_wages", {
    you: { date_of_birth: "1958-04-12" }, situations: { business: true }, payments: { estimated: [{ date: "2026-04-15", amount: 9000 }] }, california: { customers_there: "no" },
    businesses: times(5, (i) => ({
      ...business, activity: `Work ${i}`, name: `Studio ${i}`, ein: "11-1111111", street: "9 Office Plaza", apartment: "200", city: "Fresno", state: "CA", zip: "93721", started_this_year: "yes", startup_costs: 117, materially_participated: i ? "no" : "yes", filed_1099s: "no",
      receipts: [{ payer: "Client", form: "1099-NEC", amount: 90000 }], returns: 100, advertising: 101, commissions: 102, contract_labor: 103, insurance: 104, mortgage_interest: 90, vehicle_interest: 80, interest: 105, legal: 106, office: 107, rent_equipment: 108, rent_property: 109,
      repairs: 110, supplies: 111, taxes: 112, travel: 113, meals: 114, utilities: 115, wages: 116, other: times(8, (n) => ({ description: `Cost ${n}`, amount: 10 + n })), qbi_loss_carryover: i ? "" : 300,
      vehicle: { in_service: "2024-01-01", business_miles_first_half: 100, business_miles_second_half: 200, commuting_miles: 10, other_miles: 5000, available_off_duty: "no", another_vehicle: "no", evidence: "no", written_evidence: "no" },
    })),
    w2: [w2(150000, 30000)],
  }),
  two_cars: from("single_wages", {
    california: { customers_there: "no" }, situations: { business: true, car_loan: true }, businesses: [{ ...business, vehicle_interest: 300, vehicle: { in_service: "2025-02-01", business_miles_first_half: 1000, business_miles_second_half: 2000, commuting_miles: 0, other_miles: 5000, available_off_duty: "yes", another_vehicle: "yes", evidence: "yes", written_evidence: "yes" } }],
    car_loans: times(2, (i) => ({ vin: `1FTFW1E50NFA0000${i}`, interest: 900, deducted_in_business: 150, new_vehicle: "yes", us_assembled: "yes", personal_use: "yes", loan_after_2024: "yes", lender_unrelated: "yes" })),
  }),
  wealthy_couple: from("high_income_couple", {
    situations: { itemized: true, sales: true, other_income: true, dividends: true, interest: true }, collectibles_sold: "no", carryover: { had_losses: "yes", short_term: 1000, long_term: 2000 }, digital_asset_answer: "yes",
    screening: { foreign_account: "yes", foreign_account_over_10k: "no", foreign_account_countries: "Canada", foreign_funds: "no", foreign_assets_over_8938: "no" },
    w2: [w2(1150000, 360000), w2(90000, 9000, { owner: "spouse" })], interest: [{ payer: "City bonds", taxable: 9000, tax_exempt: 400000, private_activity: 400000, foreign_tax: 100 }],
    dividends: [{ payer: "Fund", ordinary: 60000, qualified: 40000, capital_gain: 9000, section_1250: 800, collectibles: 700, foreign_tax: 400, section_199a: 100 }],
    businesses: [{ ...business, owner: "spouse", receipts: [{ payer: "Client", form: "1099-NEC", amount: 90000 }] }], other_income: [{ kind: "gambling", description: "Lottery", amount: 5000, federal_withheld: 100 }],
    itemized: {
      medical: 200000, other_state_income_tax: 60000, real_estate_tax: 20000, personal_property_tax: 300, mortgage_interest: 20000, mortgage_not_on_1098: 900, mortgage_other_person: "yes", points: 800, mortgage_insurance: 700, mortgage_within_limit: "yes", cash_gifts: 90000,
      noncash_gifts: 400, gift_carryover: 500, gambling_losses: 4000,
    },
    sales: [
      { description: "Broker total", kind: "security", reporting: "basis_reported", summary: true, term: "short", proceeds: 9000, basis: 8000 }, { description: "Broker total", kind: "security", reporting: "basis_reported", summary: true, term: "long", proceeds: 900000, basis: 300000 },
      ...["2026-01-02", "2024-01-02"].flatMap((acquired) => [
        ...["basis_reported", "basis_not_reported", "not_reported"].map((reporting) => sold(1, { reporting, acquired })),
        ...["basis_reported", "basis_not_reported", "not_reported"].map((reporting) => sold(2, { reporting, acquired, kind: "security", description: "Stock" })),
        ...times(24, (n) => sold(n, { acquired, adjustment_code: "B", adjustment: 5 })), sold(3, { acquired, reporting: "basis_reported", adjustment_code: "B", adjustment: 5 }), sold(4, { acquired, reporting: "not_reported", adjustment_code: "B", adjustment: 5 }),
        sold(5, { acquired, reporting: "basis_reported", adjustment_code: "B", adjustment: 5, kind: "security" }),
      ]),
    ],
  }),
  apart_all_year: from("single_parent_credits", {
    you: { full_time_student: "no" },
    situations: { benefits: true, adjustments: true, care: true, itemized: true }, spouse: { first_name: "Jordan", last_name: "Sample" },
    filing: { status: "married_separate", lived_apart_all_year: "yes", community_state: "no", spouse_itemizes: "yes", paid_over_half_of_home: "yes" }, residency: { spouse_resident: "yes" }, adjustments: { ira_you: 1000, recent_distributions: 0 },
    social_security: [{ net_benefits: 9000, federal_withheld: 0 }], itemized: { sales_tax: 900, medical: 9000 }, w2: [w2(26000, 900, { box10: 3000 })], care: example("family_two_children").facts.care,
  }),
  claimed_by_parents: from("single_wages", {
    you: { date_of_birth: "2007-05-01", claimed_as_dependent: "yes", full_time_student: "yes" }, situations: { other_income: true, interest: true }, interest: [{ payer: "Bank", taxable: 90 }],
    other_income: [{ kind: "prize", description: "Contest", amount: 100 }, { kind: "hobby", description: "Stamps", amount: 90 }],
  }),
  spouse_claimed_by_parents: from("family_two_children", {
    spouse: { claimed_as_dependent: "yes" }, dependents: [], care: { people: [], providers: [] }, situations: { care: false, hsa: false }, hsa: [], choices: { skip_eic: true },
    w2: [w2(90000, 9000, { box12: [{ code: "D", amount: 6000 }] })],
  }),
  moved_retirement_money: from("retired_couple", {
    retirement: [
      { owner: "you", payer: "Old IRA", gross: 9000, taxable: 0, codes: "G", is_ira: "yes", federal_withheld: 0 }, { owner: "you", payer: "Pension", gross: 20000, taxable: 15000, is_ira: "no", codes: "7", federal_withheld: 0, rolled_over: 1000, to_roth: "no" },
      { owner: "you", payer: "Early", gross: 2000, taxable: 2000, is_ira: "no", codes: "1", federal_withheld: 0 },
    ],
  }),
  four_students: from("single_wages", {
    you: { date_of_birth: "2004-05-01", full_time_student: "yes" }, filing: { kiddie_exempt: "no" }, situations: { education: true }, choices: { credit_denied: "no" },
    dependents: [kid("Ana", "2006-03-01", { relationship: "sibling", full_time_student: "yes" }), kid("Ben", "2006-04-01", { relationship: "sibling", full_time_student: "yes" }), kid("Cal", "2006-05-01", { relationship: "sibling", full_time_student: "yes" })],
    education: [
      student("State College"), student("State College", { who: "dependent", dependent: 0, aotc_claimed_four_years: "yes" }), student("State College", { who: "dependent", dependent: 1, at_least_half_time: "no" }),
      student("State College", { who: "dependent", dependent: 2, finished_four_years: "yes" }),
    ],
  }),
  student_with_a_conviction: from("single_wages", { situations: { education: true }, education: [student("State College", { felony: "yes" })] }),
  three_children: from("single_parent_credits", {
    california: { customers_there: "no" }, you: { full_time_student: "no" },
    dependents: [kid("Ana", "2005-03-01", { full_time_student: "yes" }), kid("Ben", "1999-03-01", { disabled: true }), kid("Cal", "2016-03-01"), kid("Dee", "2017-03-01"), kid("Eli", "2018-03-01")],
    situations: { business: true, adjustments: true }, businesses: [{ ...business, receipts: [{ payer: "Client", form: "none", amount: 9000 }] }], adjustments: { ira_you: 200, recent_distributions: 100 }, choices: { decline_public_benefit: true },
  }),
  saving_couple: from("family_two_children", {
    you: { full_time_student: "no" }, spouse: { full_time_student: "no" },
    adjustments: { ira_you: 500, roth_you: 100, ira_spouse: 700, recent_distributions: 300, withdrawn_on_joint_returns: "yes" }, w2: [w2(30000, 900, { box12: [{ code: "D", amount: 900 }] }), w2(16000, 200, { owner: "spouse", box12: [{ code: "D", amount: 700 }] })], care: { people: [], providers: [] },
    situations: { care: false, hsa: false, itemized: false, adjustments: true }, hsa: [], itemized: {}, california: { status: "none", other_state: "TX" },
  }),
  // Schedule EIC asks different questions about each of three children.
  three_other_children: from("single_parent_credits", {
    dependents: [kid("Ana", "1999-03-01", { disabled: true }), kid("Ben", "2005-03-01", { full_time_student: "yes" }), kid("Cal", "2005-04-01", { full_time_student: "yes" })], w2: [w2(2000, 0)],
  }),
  three_more_children: from("single_parent_credits", {
    dependents: [kid("Ana", "2016-03-01"), kid("Ben", "2017-03-01"), kid("Cal", "1999-03-01", { disabled: true })], w2: [w2(24000, 900)],
  }),
  minimum_tax_on_gains: from("single_wages", {
    situations: { interest: true, dividends: true, government: true }, w2: [w2(30000, 2000)], interest: [{ payer: "City bonds", taxable: 0, tax_exempt: 300000, private_activity: 300000 }], dividends: [{ payer: "Fund", ordinary: 500, qualified: 400, capital_gain: 200000, section_1250: 60000 }],
    government_payments: [{ payer: "State", state_refund: 300, deducted_last_year: "yes", state_refund_taxable: 120 }],
  }),
  minimum_tax_at_the_zero_rate: from("single_wages", {
    situations: { interest: true, dividends: true }, w2: [w2(30000, 2000)], interest: [{ payer: "City bonds", taxable: 0, tax_exempt: 300000, private_activity: 300000 }], dividends: [{ payer: "Fund", ordinary: 500, qualified: 400, capital_gain: 200000 }],
  }),
  minimum_tax_at_three_rates: from("single_wages", {
    situations: { interest: true, dividends: true }, w2: [w2(500000, 90000)], interest: [{ payer: "City bonds", taxable: 0, tax_exempt: 400000, private_activity: 400000 }], dividends: [{ payer: "Fund", ordinary: 500, qualified: 400, capital_gain: 300000, section_1250: 60000 }],
  }),
  too_wealthy_for_full_credits: from("single_parent_credits", { w2: [w2(210000, 40000)] }),
  excess_social_security: from("single_parent_credits", {
    dependents: times(3, (i) => kid(`Kid ${i}`, "2018-03-01")), w2: [w2(170000, 9000), w2(170000, 9000, { employer: "Second", ein: "98-7654321" })],
  }),
  six_children: from("single_parent_credits", { dependents: times(6, (i) => kid(`Kid ${i}`, "2018-03-01")), w2: [w2(50000, 900)] }),
  separate_at_a_high_income: from("single_wages", { filing: { status: "married_separate", lived_apart_all_year: "no", lived_apart_last_six_months: "no", community_state: "no", spouse_itemizes: "no" }, spouse: { first_name: "Jordan", last_name: "Sample" }, residency: { spouse_resident: "yes" }, w2: [w2(230000, 40000)] }),
  tips_at_a_high_income: from("single_wages", {
    you: { date_of_birth: "1958-04-12" }, situations: { car_loan: true, hsa: true }, w2: [w2(160000, 30000, { box12: [{ code: "TP", amount: 3000 }, { code: "TT", amount: 2000 }] })],
    car_loans: [{ vin: "1FTFW1E50NFA00000", interest: 9000, new_vehicle: "yes", us_assembled: "yes", personal_use: "yes", loan_after_2024: "yes", lender_unrelated: "yes" }],
    hsa: [{ owner: "you", coverage: "self_only", months_eligible: 3, december_coverage: "no_plan", your_contributions: 100, distributions: 900, qualified_expenses: 100 }],
  }),
  couple_near_65: from("family_two_children", {
    you: { date_of_birth: "1964-04-12" }, spouse: { date_of_birth: "1963-04-12" }, hsa: [{ owner: "you", coverage: "family", months_eligible: 12, your_contributions: 4000, distributions: 0 }, { owner: "spouse", coverage: "family", months_eligible: 12, your_contributions: 4000, distributions: 900, qualified_expenses: 300 }],
    w2: [w2(90000, 9000)], itemized: { mortgage_insurance: 900 }, choices: { deduction: "itemize" }, care: { spouse_student_months: 0 },
  }),
  fund_with_special_gains: from("single_wages", { situations: { dividends: true }, dividends: [{ payer: "Fund", ordinary: 500, qualified: 400, capital_gain: 9000, section_1250: 800, collectibles: 700 }] }),
  short_gain_and_long_loss: from("single_wages", {
    situations: { dividends: true, sales: true }, carryover: { had_losses: "no" }, collectibles_sold: "no", dividends: [{ payer: "Fund", ordinary: 500, qualified: 400 }], digital_asset_answer: "yes",
    sales: [sold(1, { acquired: "2026-01-02", proceeds: 9000 }), sold(2, { proceeds: 90 })],
  }),
  resident_without_a_work_permit: { ...CASES.worker_on_h1b, residency: { ...CASES.worker_on_h1b.residency, work_authorized: "no" } },
  teacher_with_a_history: { ...CASES.teacher_on_j1, nonresident: { ...CASES.teacher_on_j1.nonresident, visa_history: Array(6).fill("J-1") } },
  nonresident_who_itemizes: from("student_from_india", {
    california: { hsa_earnings: 0 },
    residency: { india_article_21: "no" }, w2: [w2(700000, 200000, { box3: 0, box4: 0, box5: 0, box6: 0, student_job: true, ein: "12-3456789", box12: [{ code: "D", amount: 26000 }, { code: "TT", amount: 300 }], states: [{ state: "CA", wages: 700000, withheld: 60000 }] })], situations: { itemized: true, hsa: true },
    itemized: { cash_gifts: 9000, noncash_gifts: 300, gift_carryover: 200 }, hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 100, distributions: 900, qualified_expenses: 100 }], nonresident: { interest_rate: 30, dividend_rate: 25 },
    interest: [{ payer: "A friend", taxable: 900, private_activity: 900000, nonresident_kind: "other" }], sales: times(5, (n) => sold(n, { proceeds: n === 4 ? 500 : 900 })),
  }),
  insurance_by_month: from("single_parent_credits", {
    w2: [w2(38000, 1500)], situations: { marketplace: true }, payments: { household_dependents_income: 500 }, marketplace: [policy([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2])],
  }),
  insurance_to_repay: from("single_wages", { situations: { marketplace: true }, marketplace: [policy(Array(12).fill(1))] }),
  busy_nonresident: from("student_from_india", {
    residency: { days_current: 190, work_authorized: "no", took_green_card_steps: "yes", exempt_years_before: 4 }, w2: [w2(260000, 60000, { box3: 0, box4: 0, box5: 0, box6: 0, student_job: true })], situations: { itemized: true, digital_income: true, business: true, adjustments: true },
    sales: times(8, (n) => sold(n, { proceeds: n % 2 ? 500 : 900 })), dividends: [{ payer: "Fund", ordinary: 500, qualified: 0, capital_gain: 90, exempt_nonresident: 0, federal_withheld: 20 }], digital_income: [{ description: "Tokens", kind: "reward", amount: 90 }],
    interest: [{ payer: "A friend", taxable: 900, nonresident_kind: "other" }], businesses: [{ ...business }], adjustments: { ira_you: 100 }, itemized: { cash_gifts: 9000, noncash_gifts: 300, gift_carryover: 200 }, form_1042s: [{ payer: "University", income_code: "16", income: 400, exemption_code: "02", withheld: 50 }], payments: { extension: 90, apply_to_next_year: 100, estimated: [{ date: "2026-04-15", amount: 60000 }] },
    nonresident: {
      property_election: true, dividend_rate: 10, interest_rate: 10, ever_applied_green_card: "yes", ever_citizen: "yes", ever_green_card: "yes", changed_status: "yes", status_change_note: "F-1 to H-1B, 10/01/2026", filed_before: "no", visa_history: ["F-1", "F-1", "F-1", "F-1", "F-1", "F-1"], entry_visa: "F-1", treaty_claim: "yes",
      trips: times(8, (n) => ({ entered: `2026-0${n + 1}-02`, left: `2026-0${n + 1}-20` })), treaty: times(3, (n) => ({ country: "India", article: "21(2)", months_claimed_before: n, amount: 100, entered: "w2", taxed_abroad: "yes", taxed_by_state: "no" })),
    },
  }),
  nonresident_with_two_jobs: from("student_from_india", {
    filing: { status: "married_separate", lived_apart_all_year: "no", spouse_itemizes: "no" }, residency: { spouse_election: "no" }, sales: [], digital_asset_answer: "no",
    situations: { sales: false, business: true, adjustments: true }, businesses: [business], adjustments: { ira_you: 1000, recent_distributions: 0 }, payments: { prior_year_tax: 850, prior_year_agi: 50000 },
    w2: [w2(30000, 900, { box3: 0, box4: 0, box5: 0, box6: 0, student_job: true, retirement_plan: true })],
  }),
  nonresident_who_saves: from("student_from_india", {
    you: { full_time_student: "no" },
    w2: [w2(24000, 900, { box3: 0, box4: 0, box5: 0, box6: 0, student_job: true, box12: [{ code: "D", amount: 2000 }] })], adjustments: { recent_distributions: 0 },
  }),
  nonresident_at_30_percent: from("student_from_india", {
    residency: { india_article_21: "no" }, interest: [{ payer: "A friend", taxable: 900, nonresident_kind: "other" }], nonresident: { dividend_rate: 30, interest_rate: 12 },
    w2: [w2(72000, 8600, { box3: 0, box4: 0, box5: 0, box6: 0, student_job: true, box12: [{ code: "TT", amount: 300 }] })],
  }),
};
