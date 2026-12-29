// Which questions are on screen, which one each open item is about, and what the screens notice by
// themselves before the engine sees anything: text that cannot be read, papers that arrived and
// were never entered, a person who is listed twice, and a list with entries that nobody has seen.

import { isOpen, LISTS, SCREENING, SCREENING_GROUPS, SECTIONS, SITUATION_GROUPS, SITUATIONS } from "./sections.js";
import { fingerprint, inWords, MONTHS } from "./values.js";

const at = (from, path) => path.split(".").reduce((part, key) => part?.[key], from);
export const isBlank = (value) => value === undefined || value === null || value === "" || value === "unanswered";
const join = (base, key) => (base && key ? `${base}.${key}` : base || key);

/** Every question on screen by its path, with the page it is on. Folded parts count too. */
export function questions(facts, result) {
  const out = new Map();
  let page = "";
  const visit = (blocks, base, item) => {
    for (const block of blocks ?? []) {
      if (block.when && !block.when(item, facts, result)) continue;
      for (const def of [...(block.fields ?? []), ...(block.after ?? [])]) {
        if (def.type === "note" || def.virtual || (def.when && !def.when(item, facts, result))) continue;
        const path = join(base, def.key);
        if (def.type === "months") {
          for (const [key, , label] of def.columns) MONTHS.forEach((month, index) => out.set(`${join(path, key)}.${index}`, { page, type: "money", label: `${label}, ${month}` }));
        } else if (def.type === "rows") {
          (at(facts, path) ?? []).forEach((row, index) => visit([{ fields: def.columns }], `${path}.${index}`, row));
        } else {
          out.set(path, { page, type: def.type, label: def.label });
        }
      }
      if (block.list) entries(block.list);
    }
  };
  const entries = (name) => (facts[LISTS[name].path] ?? []).forEach((item, index) => visit(LISTS[name].blocks, `${LISTS[name].path}.${index}`, item));
  for (const entry of SECTIONS) {
    if (!isOpen(entry, facts, result)) continue;
    page = entry.id;
    if (entry.list) entries(entry.list);
    visit(entry.blocks, "", {});
    // Pages with a design of their own.
    for (const path of LAST_WORD[page] ?? []) out.set(path, { page, type: "check", label: "" });
  }
  return out;
}
const LAST_WORD = { situations: ["situations.answered", "screening.answered"], review: ["choices.income_complete"] };

/** The engine's short names for the lists: item "sale.0.basis" is about the entry sales.0. */
const LIST_OF = {
  benefits: "social_security", business: "businesses", car_loan: "car_loans", dependent: "dependents", digital: "digital_income", dividend: "dividends",
  government: "government_payments", other: "other_income", sale: "sales", treaty: "nonresident.treaty",
};
const LIST_PATHS = new Set(Object.values(LISTS).map((list) => list.path));

/**
 * The questions behind an item whose code is not their path. # is the entry in the code, and * is
 * any entry. The first one without an answer is the one to go to.
 */
const ABOUT = {
  "adjustments.health_blank": "businesses.*.health_premiums",
  "adjustments.health_market": "businesses.*.health_is_marketplace",
  "adjustments.ira_over.spouse": "adjustments.ira_spouse adjustments.roth_spouse",
  "adjustments.ira_over.you": "adjustments.ira_you adjustments.roth_you",
  "adjustments.roth_income.spouse": "adjustments.roth_spouse",
  "adjustments.roth_income.you": "adjustments.roth_you",
  "adjustments.sep_limit": "businesses.*.sep_contribution",
  "adjustments.stipend": "adjustments.graduate_stipend",
  "adjustments.student_loan": "adjustments.student_loan_confirmed adjustments.student_loan_unrelated",
  "benefits.#": "social_security.#.net_benefits",
  "benefits.#.withheld": "social_security.#.federal_withheld",
  "business.#.address": "businesses.#.street businesses.#.city businesses.#.state businesses.#.zip",
  "business.#.at_risk": "businesses.#.all_at_risk",
  "business.#.home_exclusive": "businesses.#.home_office.regular_and_exclusive businesses.#.home_office.principal_place",
  "business.#.home_months": "businesses.#.home_office.months",
  "business.#.home_sqft": "businesses.#.home_office.home_sqft businesses.#.home_office.office_sqft",
  "business.#.inventory": "businesses.#.has_inventory businesses.#.buys_equipment",
  "business.#.line_f": "businesses.#.cash_method",
  "business.#.line_i": "businesses.#.made_1099_payments",
  "business.#.line_j_open": "businesses.#.filed_1099s",
  "business.#.other": "businesses.#.other.*.description",
  "business.#.other_blank": "businesses.#.other.*.amount",
  "business.#.participation": "businesses.#.materially_participated",
  "business.#.receipts": "businesses.#.receipts.*.amount",
  "business.#.vehicle": "businesses.#.vehicle.commuting_miles businesses.#.vehicle.other_miles businesses.#.vehicle.in_service businesses.#.vehicle.available_off_duty businesses.#.vehicle.another_vehicle businesses.#.vehicle.evidence businesses.#.vehicle.written_evidence",
  "california.business_split": "california.customers_there california.part_business",
  "california.coverage": "california.health_coverage_all_year",
  "california.dates": "california.resident_from california.resident_to",
  "california.estimated.#.open": "california.estimated.#.date california.estimated.#.amount",
  "california.foreign_income_low": "california.foreign_income",
  "california.renter_home": "california.renter_exempt_home",
  "california.spouse": "california.spouse_same",
  "california.use_tax": "california.bought_without_tax california.use_tax",
  "car_loan.#": "car_loans.#.vin car_loans.#.interest car_loans.#.new_vehicle car_loans.#.us_assembled car_loans.#.personal_use car_loans.#.loan_after_2024 car_loans.#.lender_unrelated",
  "car_loan.#.business": "car_loans.#.deducted_in_business",
  "care.#.person": "care.people.#.dependent",
  "care.#.related": "care.providers.#.related",
  "care.disability.spouse": "care.spouse_disability",
  "care.disability.you": "care.your_disability",
  "care.during.spouse": "care.spouse_student_earnings",
  "care.during.you": "care.your_student_earnings",
  "care.expenses": "care.people.*.expenses",
  "care.last_year_open": "care.paid_last_year_expenses",
  "care.low.spouse": "care.spouse_low_months",
  "care.low.you": "care.your_low_months",
  "care.low_fit.spouse": "care.spouse_low_months care.spouse_student_earnings",
  "care.low_fit.you": "care.your_low_months care.your_student_earnings",
  "care.months.both": "care.both_student_months",
  "care.months.spouse": "care.spouse_student_months",
  "care.months.you": "care.your_student_months",
  "care.providers": "care.providers.*.name care.providers.*.amount care.providers.*.address care.providers.*.city care.providers.*.state care.providers.*.zip care.providers.*.household_employee care.providers.*.related",
  "credits.denied": "choices.credit_denied",
  "dependent.#.answers": "dependents.#.relationship dependents.#.months_lived_with_you dependents.#.number_kind dependents.#.since_birth dependents.#.citizen_or_resident dependents.#.self_supporting dependents.#.files_joint_return dependents.#.other_claim",
  "dependent.#.dob": "dependents.#.date_of_birth",
  "dependent.#.name": "dependents.#.first_name dependents.#.last_name",
  "dependent.#.release": "dependents.#.other_claim",
  "dependent.#.relative": "dependents.#.income_over_limit dependents.#.you_supported",
  "dependent.#.student": "dependents.#.full_time_student",
  "dependent.#.us_home": "dependents.#.lived_in_us dependents.#.months_in_us",
  "digital.#": "digital_income.#.kind digital_income.#.amount",
  "digital.question": "digital_asset_answer",
  "documents.complete": "choices.income_complete",
  "dividend.#.199a": "dividends.#.section_199a",
  "dividend.#.amount": "dividends.#.ordinary",
  "dividend.#.qualified_blank": "dividends.#.qualified",
  "dividend.#.treasury": "dividends.#.us_obligations",
  "education.#.address": "education.#.school_address",
  "education.#.answers": "education.#.who education.#.dependent education.#.school education.#.qualified_expenses education.#.got_1098t education.#.got_1098t_last_year_box7 education.#.at_least_half_time education.#.aotc_claimed_four_years education.#.finished_four_years education.#.felony",
  "education.#.ein": "education.#.school_ein",
  "education.#.student": "education.#.dependent education.#.who",
  "eic.relative": "filing.lived_with_relative",
  "f8843.contact": "nonresident.school_contact",
  "f8843.entry": "nonresident.entry_date",
  "f8843.entry_trips": "nonresident.entry_date",
  "f8843.entry_visa": "nonresident.entry_visa",
  "f8843.history": "nonresident.visa_history",
  "f8843.passport": "nonresident.passport_country",
  "f8843.school": "nonresident.school",
  "f8843.steps": "residency.took_green_card_steps",
  "filing.community": "filing.community_split",
  "filing.death_date": "filing.spouse_death_date",
  "filing.hoh_home": "filing.paid_over_half_of_home filing.paid_for_parents_home",
  "filing.hoh_married": "filing.hoh_marriage",
  "filing.hoh_person": "filing.status",
  "filing.lived_apart": "filing.lived_apart_all_year",
  "filing.lived_apart_six": "filing.lived_apart_last_six_months",
  "filing.married_during": "filing.married_during_year",
  "filing.nr_head": "filing.status",
  "filing.nr_joint": "filing.status",
  "filing.parents_home": "filing.paid_for_parents_home",
  "filing.qss_child": "filing.status",
  "filing.qss_closed": "filing.status",
  "filing.qss_home": "filing.paid_over_half_of_home",
  "filing.qss_year": "filing.spouse_death_year",
  "filing.us_home": "filing.us_home_over_half",
  "filing.widowed": "filing.status",
  "form_1042s.#.boxes": "form_1042s.#.income_code form_1042s.#.income form_1042s.#.exemption_code form_1042s.#.withheld",
  "form_1042s.#.withheld_high": "form_1042s.#.withheld",
  "gifts.kind": "itemized.gifts_to_dafs",
  "government.#.deducted": "government_payments.#.deducted_last_year",
  "government.#.refund": "government_payments.#.state_refund_taxable",
  "government.#.state": "government_payments.#.from_california",
  "hsa.amounts.spouse": "hsa.*.your_contributions hsa.*.distributions",
  "hsa.amounts.you": "hsa.*.your_contributions hsa.*.distributions",
  "hsa.coverage.spouse": "hsa.*.coverage hsa.*.months_eligible hsa.*.months_family hsa.*.december_coverage",
  "hsa.coverage.you": "hsa.*.coverage hsa.*.months_eligible hsa.*.months_family hsa.*.december_coverage",
  "hsa.expenses.spouse": "hsa.*.qualified_expenses",
  "hsa.expenses.you": "hsa.*.qualified_expenses",
  "hsa.other_spouse.spouse": "hsa.*.other_spouse_has_hsa",
  "hsa.other_spouse.you": "hsa.*.other_spouse_has_hsa",
  "hsa.penalty.spouse": "hsa.*.penalty_free",
  "hsa.penalty.you": "hsa.*.penalty_free",
  "hsa.penalty_part.spouse": "hsa.*.penalty_free_part",
  "hsa.penalty_part.you": "hsa.*.penalty_free_part",
  "hsa.penalty_part_high.spouse": "hsa.*.penalty_free_part",
  "hsa.penalty_part_high.you": "hsa.*.penalty_free_part",
  "hsa.whose": "hsa.*.owner",
  "interest.#.amount": "interest.#.taxable",
  "interest.nonresident_kind": "interest.*.nonresident_kind",
  "itemized.mortgage": "itemized.mortgage_within_limit",
  "itemized.mortgage_person": "itemized.mortgage_other_person",
  "marketplace.#": "marketplace.#.premiums.* marketplace.#.benchmark.* marketplace.#.advance.*",
  "marketplace.#.questions": "marketplace.#.shared marketplace.#.alaska_or_hawaii",
  "marketplace.dependents_income": "payments.household_dependents_income",
  "nonresident.india_open": "residency.india_article_21",
  "nonresident.tax_home": "nonresident.us_tax_home",
  "oi.changed": "nonresident.changed_status",
  "oi.changed_note": "nonresident.status_change_note",
  "oi.citizenship": "residency.citizenship",
  "oi.days": "residency.days_prior1 residency.days_prior2",
  "oi.ever": "nonresident.ever_citizen nonresident.ever_green_card",
  "oi.filed_before": "nonresident.filed_before",
  "oi.green_card_applied": "nonresident.ever_applied_green_card",
  "oi.last_return": "nonresident.last_return",
  "oi.tax_residence": "residency.tax_residence",
  "oi.trip_days": "nonresident.trips.*.entered nonresident.trips.*.left",
  "oi.visa": "residency.visa_type",
  "other.#.jury": "other_income.#.given_to_employer",
  "payments.estimated.#.open": "payments.estimated.#.date payments.estimated.#.amount",
  "payments.prior_agi": "payments.prior_year_agi",
  "payments.prior_tax": "payments.prior_year_tax",
  "people.claimed_joint": "you.claimed_as_dependent spouse.claimed_as_dependent",
  "people.kiddie": "filing.kiddie_exempt",
  "people.spouse.claimed": "spouse.claimed_as_dependent",
  "people.spouse.dob": "spouse.date_of_birth",
  "people.spouse.name": "spouse.first_name spouse.last_name",
  "people.spouse.number": "spouse.number_kind",
  "people.spouse.student": "spouse.full_time_student",
  "people.you.claimed": "you.claimed_as_dependent",
  "people.you.claimed_by_other": "you.claimed_by_other",
  "people.you.dob": "you.date_of_birth",
  "people.you.name": "you.first_name you.last_name",
  "people.you.number": "you.number_kind",
  "people.you.student": "you.full_time_student",
  "residency.days": "residency.days_current",
  "residency.election_joint": "filing.status",
  "residency.exempt_years": "residency.exempt_years_before",
  "residency.exempt_years_six": "residency.exempt_years_in_last_six",
  "residency.prior_days": "residency.days_prior1 residency.days_prior2",
  "residency.prior_exempt": "residency.prior1_exempt residency.prior1_counted residency.prior2_exempt residency.prior2_counted",
  "residency.public_benefit": "residency.public_benefit_eligible",
  "residency.spouse_joint": "filing.status",
  "residency.spouse_treated": "residency.spouse_election",
  "retirement.#.basics": "retirement.#.gross retirement.#.codes",
  "retirement.#.basis": "retirement.#.has_basis",
  "retirement.#.charity": "retirement.#.to_charity",
  "retirement.#.exception_code": "retirement.#.penalty_exception_code",
  "retirement.#.minimum_age": "retirement.#.past_minimum_age",
  "retirement.#.withheld": "retirement.#.federal_withheld",
  "sale.#.term": "sales.#.acquired sales.#.sold sales.#.term",
  "sales.carryover": "carryover.had_losses carryover.short_term carryover.long_term",
  "sales.collectibles_open": "collectibles_sold",
  "sales.wash_missing": "wash_sales",
  "sales.wash_open": "wash_sales",
  "savers.apart": "adjustments.withdrawn_apart_you adjustments.withdrawn_apart_spouse",
  "savers.apart_high": "adjustments.withdrawn_apart_you adjustments.withdrawn_apart_spouse",
  "savers.joint_years": "adjustments.withdrawn_on_joint_returns",
  "savers.withdrawals": "adjustments.recent_distributions",
  "screening.countries": "screening.foreign_account_countries",
  "screening.fbar": "screening.foreign_account_over_10k",
  "screening.form_8621": "screening.foreign_funds",
  "screening.form_8938": "screening.foreign_assets_over_8938",
  "treaty.#.basics": "nonresident.treaty.#.country nonresident.treaty.#.article nonresident.treaty.#.amount nonresident.treaty.#.months_claimed_before",
  "treaty.#.months": "nonresident.treaty.#.months_claimed_before",
  "treaty.#.questions": "nonresident.treaty.#.taxed_abroad nonresident.treaty.#.taxed_by_state",
  "treaty.#.years": "nonresident.treaty.#.months_claimed_before",
  "treaty.open": "nonresident.treaty_claim",
  "treaty.paper": "nonresident.treaty.*.amount",
  "treaty.rows": "nonresident.treaty_claim",
  "treaty.scholarship_high": "nonresident.treaty.*.amount",
  "treaty.too_high": "nonresident.treaty.*.amount",
  "w2.#.box12": "w2.#.box12.*.code",
  "w2.#.box12_amount": "w2.#.box12.*.amount",
  "w2.#.box2_high": "w2.#.box2",
  "w2.#.state": "w2.#.states.*.state",
  "w2.#.state_blank": "w2.#.states.*.wages w2.#.states.*.withheld",
};

/** The places a code points to, best first, with * for any entry. */
function placesOf(code) {
  const numbers = code.match(/(?<=\.)\d+(?=\.|$)/g) ?? [];
  const general = code.replace(/(?<=\.)\d+(?=\.|$)/g, "#");
  if (ABOUT[general]) {
    return ABOUT[general].split(" ").map((path) => {
      let next = 0;
      return path.replace(/#/g, () => numbers[next++]);
    });
  }
  const [head, ...rest] = code.split(".");
  const tail = rest.join(".").replace(/\.whose$/, ".owner");
  // "california.part_wages_high" is about the box california.part_wages.
  return [`${LIST_OF[head] ?? head}.${tail}`, code.replace(/_high$/, "")];
}

/**
 * The questions on screen that an item is about, the one to go to first. Several blank ones can stand
 * behind one item. An item about a whole page has none.
 */
export function questionsOf(issue, shown, facts) {
  if (issue.paths) return issue.paths;
  if (issue.path) return shown.has(issue.path) ? [issue.path] : [];
  const found = placesOf(issue.code).flatMap((place) => {
    if (!place.includes("*")) return shown.has(place) ? [place] : [];
    const like = new RegExp(`^${place.replace(/[.\\]/g, "\\$&").replace(/\*/g, "\\d+")}$`);
    return [...shown.keys()].filter((path) => like.test(path));
  });
  const open = found.filter((path) => isBlank(at(facts, path)));
  // Any one of several amounts can be the missing one, but every question has to be answered.
  const [first = found[0], ...more] = open;
  return first ? [first, ...more.filter((path) => !["money", "text"].includes(shown.get(path).type))] : [];
}

/** The entry an item belongs to, such as "w2.1", or "". */
export function entryOf(issue, path) {
  for (const place of [path, ...(issue.path ? [] : placesOf(issue.code))].filter(Boolean)) {
    const entry = /^([a-z_0-9]+)\.(\d+)(?=\.|$)/.exec(place);
    if (entry && LIST_PATHS.has(entry[1])) return entry[0];
  }
  return "";
}

/* What the screens notice by themselves */

const WHAT = { money: "amount", date: "date", count: "number", business_code: "business code" };

/** Text that no box could read. It counts as blank, so it has to be fixed before the return is done. */
function unreadItems(facts, app, shown) {
  return Object.entries(app.unread ?? {}).filter(([path]) => shown.has(path)).map(([path, text]) => {
    const { page, type, label } = shown.get(path);
    const [, listPath, index] = /^([a-z_0-9]+)\.(\d+)\./.exec(path) ?? [];
    const list = Object.values(LISTS).find((entry) => entry.path === listPath);
    const paper = list ? list.title(facts[listPath][index])?.trim() : "";
    return {
      // The California answers are only for the estimate, so they never hold up the federal return.
      level: "fix", section: path.startsWith("california.") ? "california" : page, code: `unread.${path}`, path,
      title: `TaxVault cannot read the ${WHAT[type] ?? "number"} "${text}"`,
      detail: `It is in the box "${label}"${paper ? ` of ${paper}` : ""}. The box counts as blank until you correct it or clear it.`,
    };
  });
}

/** Which form a paper is, whatever the person called it: "Form W-2 from a second job" is a W-2. */
export function formOf(name) {
  const found = /\b(w-?2g|w-?2c?|(?:1099|1098|1042|1095|5498)(?:-?(?:int|oid|div|nec|misc|vli|sa|da|g|r|k|b|a|c|s|t|e|q)\b)?|(?:ssa|rrb)-?1099(?:-?r)?)(?![a-z0-9])/i.exec(String(name ?? "").replace(/(?<=\b(?:w|ssa|rrb|\d{4}))[\s-]+(?=\w)/gi, "-"));
  if (!found) return "";
  return found[1].toUpperCase().replace(/^W-?2C?$/, "W-2").replace(/^W-?2G$/, "W-2G").replace(/^(SSA|RRB)-?/, "$1-").replace(/^(\d{4})-?([A-Z]+)$/, "$1-$2");
}

const holds = (value) => (Array.isArray(value) ? value.some(holds) : value && typeof value === "object" ? Object.values(value).some(holds) : !isBlank(value) && value !== false);
/** The entries of a list that have something in them, by the name on the paper. */
const filled = (list, name) => (facts) => (facts[list] ?? []).filter((item) => Object.entries(item).some(([key, value]) => key !== "owner" && holds(value))).map((item) => item[name] ?? "");
const any = (...tests) => (facts) => (tests.some((test) => test(facts)) ? [""] : []);

/**
 * Where each form is typed in, and the entries that can account for it. A form with `one` has an
 * entry of its own, so nothing but that entry will do. Others can be partly entered, or not matter
 * for this return, and then the person has to say so.
 */
const TYPED_IN = {
  "W-2": { page: "wages", one: true, entries: filled("w2", "employer") },
  "1099-INT": { page: "interest", one: true, entries: filled("interest", "payer") },
  "1099-DIV": { page: "dividends", one: true, entries: filled("dividends", "payer") },
  "1099-G": { page: "government", one: true, entries: filled("government_payments", "payer") },
  "1099-R": { page: "retirement", one: true, entries: filled("retirement", "payer") },
  "SSA-1099": { page: "benefits", one: true, entries: filled("social_security", "") },
  "1042-S": { page: "form_1042s", one: true, entries: filled("form_1042s", "payer") },
  "1095-A": { page: "marketplace", one: true, entries: filled("marketplace", "policy") },
  "1099-NEC": { page: "business", entries: (facts) => (facts.businesses ?? []).flatMap((item) => item.receipts ?? []).filter((row) => row.form === "1099-NEC" && holds(row.amount)).map((row) => row.payer ?? "") },
  "1099-K": { page: "business", entries: (facts) => [...(facts.businesses ?? []).flatMap((item) => item.receipts ?? []).filter((row) => row.form === "1099-K" && holds(row.amount)).map((row) => row.payer ?? ""), ...(holds(facts.personal_1099k) ? [""] : [])] },
  "1098-T": { page: "education", entries: filled("education", "school") },
  "1098-VLI": { page: "car_loan", entries: filled("car_loans", "") },
  "1098": { page: "itemized", entries: any((facts) => holds(facts.itemized?.mortgage_interest) || holds(facts.itemized?.points)) },
  "1098-E": { page: "adjustments", entries: any((facts) => holds(facts.adjustments?.student_loan_interest)) },
  "1099-SA": { page: "hsa", entries: any((facts) => (facts.hsa ?? []).some((item) => holds(item.distributions))) },
  "1099-B": { page: "sales", entries: any((facts) => (facts.sales ?? []).some(holds)) },
  "1099-MISC": { page: "other_income", entries: any((facts) => (facts.other_income ?? []).some(holds) || (facts.digital_income ?? []).some(holds) || (facts.businesses ?? []).some((item) => (item.receipts ?? []).some((row) => row.form === "1099-MISC" && holds(row.amount)))) },
  "W-2G": { page: "other_income", entries: (facts) => (facts.other_income ?? []).filter((item) => item.kind === "gambling" && holds(item.amount)).map((item) => item.description ?? "") },
};
const SAME_AS = { "1099-OID": "1099-INT", "1099-DA": "1099-B" };
const placeOf = (form) => SAME_AS[formOf(form)] ?? formOf(form);

const letters = (text) => String(text ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const alike = (one, two) => Boolean(letters(one) && letters(two)) && (letters(one).includes(letters(two)) || letters(two).includes(letters(one)));

/**
 * What became of each paper on the list: `{ index, form, from, page, one, state }`, where the state is
 * "entered", "missing" or "" for a paper that has not arrived. `said(index, paper)` is whether the
 * person ticked that everything on it is entered.
 */
export function papersOf(facts, said = () => false) {
  const papers = (facts.documents ?? []).map((paper, index) => {
    const form = placeOf(paper.form);
    const { page = "", one = false } = TYPED_IN[form] ?? {};
    return { index, name: paper.form, from: paper.from?.trim() ?? "", form, page, one, received: paper.state === "received", state: "" };
  });
  for (const form of new Set(papers.map((paper) => paper.form))) {
    const mine = papers.filter((paper) => paper.form === form && paper.received);
    const left = [...(TYPED_IN[form]?.entries(facts) ?? [])];
    const take = (paper, place) => { if (place >= 0) { left.splice(place, 1); paper.state = "entered"; } };
    for (const paper of mine) if (paper.from) take(paper, left.findIndex((name) => alike(name, paper.from)));
    for (const paper of mine) if (!paper.state && !paper.one && said(paper.index, facts.documents[paper.index])) paper.state = "entered";
    // A name can be written in two ways, so the count decides.
    for (const paper of mine) if (!paper.state) take(paper, left.length ? 0 : -1);
    for (const paper of mine) paper.state ||= "missing";
  }
  return papers;
}

const nameOf = (paper) => `${paper.name}${paper.from ? ` from ${paper.from}` : ""}`;

function paperItems(facts, said) {
  const papers = papersOf(facts, said);
  return papers.filter((paper) => paper.state === "missing").map((paper) => {
    const same = papers.filter((other) => other.form === paper.form && other.received);
    const done = same.filter((other) => other.state === "entered").length;
    return {
      level: "fix", section: paper.page || "review", code: `paper.${paper.index}`,
      title: paper.page ? `${nameOf(paper)} is not entered yet` : `Is everything on "${nameOf(paper)}" entered?`,
      detail: `${same.length > 1 && paper.form ? `You marked ${same.length} papers of this kind as received, and ${done || "none"} ${done === 1 ? "is" : "are"} entered.` : "You marked it as received."} ${paper.one ? "Enter it, or remove it from Your documents if it is not a paper of its own." : "Enter what is on it, and mark here when nothing is left."}`,
      ...(paper.one ? {} : { confirm: paper.index }),
    };
  });
}

/** Two entries for one person bring the same credit twice. */
function twiceItems(facts) {
  const seen = new Map();
  const out = [];
  const people = [[facts.you, "you"], ...(["married_joint", "married_separate"].includes(facts.filing?.status) ? [[facts.spouse, "your spouse"]] : []), ...(facts.dependents ?? []).map((person, index) => [person, `dependent ${index + 1}`, index])];
  for (const [person, words, index] of people) {
    const name = letters(`${person?.first_name ?? ""}${person?.last_name ?? ""}`);
    if (!letters(person?.first_name) || !person.date_of_birth) continue;
    const key = `${name} ${person.date_of_birth}`;
    if (seen.has(key) && index !== undefined) {
      out.push({
        level: "fix", section: "people", code: `same_person.${index}`, path: `dependents.${index}.first_name`,
        title: `${`${person.first_name} ${person.last_name ?? ""}`.trim()} is on the return twice`,
        detail: `The name and the date of birth of ${words} are the same as those of ${seen.get(key)}. Remove one, or correct it.`,
      });
    }
    if (!seen.has(key)) seen.set(key, words);
  }
  return out;
}

const inOrder = (groups, list) => groups.flatMap(([, keys]) => keys.map((key) => list.find(([name]) => name === key)));
/** The two lists that a person confirms as a whole, with their entries in the order of the page. */
export const CONFIRMED = {
  situations: { heading: "Mark what applies to 2026", entries: inOrder(SITUATION_GROUPS, SITUATIONS) },
  screening: { heading: "Situations TaxVault does not prepare", entries: inOrder(SCREENING_GROUPS, SCREENING) },
};
const wording = ([, label, hint = ""]) => fingerprint([label, hint]);

/** What the lists say now, entry by entry. The return keeps it for each list that the person confirms. */
export const listsNow = () => Object.fromEntries(Object.entries(CONFIRMED).map(([name, { entries }]) => [name, Object.fromEntries(entries.map((entry) => [entry[0], wording(entry)]))]));

/**
 * A list is confirmed as it was at that time, and a return can be opened in a later version. The list
 * is open again if an entry is new or says something else, or if the return does not tell what it said.
 */
function listItems(facts, app) {
  return Object.entries(CONFIRMED).filter(([name]) => facts[name]?.answered).flatMap(([name, { heading, entries }]) => {
    const read = app.lists?.[name];
    const changed = entries.filter((entry) => read?.[entry[0]] !== wording(entry));
    if (!changed.length) return [];
    const item = { level: "fix", section: name, code: `list.${name}` };
    const last = `${name}.answered`;
    if (!read) {
      return [{ ...item, paths: [last], title: `Go through the list "${heading}" again`, detail: "It may have new entries since you confirmed it. Mark what applies to you, and then confirm the list again." }];
    }
    const labels = changed.map(([, label]) => `"${label}"`);
    const named = labels.length > 4 ? [...labels.slice(0, 3), `${labels.length - 3} more`] : labels;
    return [{
      ...item, paths: [...changed.map(([key]) => `${name}.${key}`), last], title: `Look at what is new on the list "${heading}"`,
      detail: `Since you confirmed it, TaxVault added or changed ${inWords(named)}. Mark what applies to you, and then confirm the list again.`,
    }];
  });
}

/**
 * The engine's items together with those of the screens, which keep the return open like any other.
 * The same gap is listed once: a box with text in it is not also called empty.
 */
export function allItems(facts, app, result, shown, said) {
  const engine = result.issues ?? [];
  const typed = unreadItems(facts, app, shown);
  const boxes = new Set(typed.map((item) => item.path));
  const raised = new Set(engine.map((item) => item.code));
  return [
    ...engine.filter((item) => {
      const about = item.level === "fix" ? questionsOf(item, shown, facts) : [];
      return about.length !== 1 || !boxes.has(about[0]);
    }),
    ...typed,
    ...paperItems(facts, said).filter((item) => !raised.has(`situations.${item.section}`)),
    ...twiceItems(facts),
    ...listItems(facts, app),
  ];
}
