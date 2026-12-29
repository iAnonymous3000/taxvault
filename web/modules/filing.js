// Where and how a 2026 return is filed. Addresses are from the 2026 Form 1040 instructions
// (early release draft of November 24, 2026), and the payment addresses match the final
// 2026 Form 1040-V. The Form 1040-NR addresses are from its 2026 instructions.

const TREASURY = "Department of the Treasury\nInternal Revenue Service\n";
const AUSTIN = `${TREASURY}Austin, TX 73301-0002`;
const OGDEN = `${TREASURY}Ogden, UT 84201-0002`;
const KANSAS_CITY = `${TREASURY}Kansas City, MO 64999-0002`;
const CHARLOTTE = "Internal Revenue Service\nP.O. Box 1214\nCharlotte, NC 28201-1214";
const LOUISVILLE = "Internal Revenue Service\nP.O. Box 931000\nLouisville, KY 40293-1000";
/** Without a payment, and with one. */
const ABROAD = [`${TREASURY}Austin, TX 73301-0215`, "Internal Revenue Service\nP.O. Box 1303\nCharlotte, NC 28201-1303"];

const GROUPS = [
  ["AL AZ FL GA LA MS NC SC TN TX", AUSTIN, CHARLOTTE],
  ["AK CA HI ID IL IN KS MI MN MT NE NV ND OH SD UT WI WY", OGDEN, LOUISVILLE],
  ["AR NM OK", AUSTIN, LOUISVILLE],
  ["CO OR WA", OGDEN, CHARLOTTE],
  ["CT DE DC IA KY ME MD MA MO NH NJ NY RI VT VA WV", KANSAS_CITY, LOUISVILLE],
  ["PA", KANSAS_CITY, CHARLOTTE],
  // Territories, and military and diplomatic mail abroad.
  ["AS GU MP PR VI AA AE AP", ...ABROAD],
];

/** The address for a paper return, or null when the state is not known yet. A check has its own. */
export function mailingAddress({ form, state, abroad, check }) {
  if (form === "f1040nr" || abroad) return ABROAD[check ? 1 : 0];
  const group = GROUPS.find(([states]) => states.split(" ").includes(String(state ?? "").toUpperCase()));
  return group ? group[check ? 2 : 1] : null;
}

/** Without the address boxes that went off the screen when the person switched to or from another country. */
export function shownAddress(identity) {
  const hidden = identity.abroad ? ["state", "zip"] : ["foreign_country", "foreign_province", "foreign_postal"];
  return { ...identity, ...Object.fromEntries(hidden.map((key) => [key, ""])) };
}

export const FORM_8843_ADDRESS = `${TREASURY}Austin, TX 73301-0215`;

/** From the Instructions for Form W-7 (December 2024). The return goes there with the application. */
export const ITIN_ADDRESS = "Internal Revenue Service\nITIN Operation\nP.O. Box 149342\nAustin, TX 78714-9342";

/** People on the return who have no taxpayer number yet, by name. */
export function withoutNumber({ facts, result }) {
  const name = (person, fallback) => person?.first_name?.trim() || fallback;
  return [
    ...(facts.you?.number_kind === "none" ? [name(facts.you, "you")] : []),
    ...(facts.filing?.status === "married_joint" && facts.spouse?.number_kind === "none" ? [name(facts.spouse, "your spouse")] : []),
    ...numbered({ facts, result }).filter((person) => facts.dependents[person.index].number_kind === "none").map((person) => person.name),
  ];
}

/** Nine digits with the check digit used on every U.S. routing number. */
export function isRoutingNumber(text) {
  if (!/^(0[1-9]|1[0-2]|2[1-9]|3[0-2])\d{7}$/.test(text)) return false;
  const d = [...text].map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + d[2] + d[5] + d[8]) % 10 === 0;
}

/** Problem with a taxpayer number, or "". `kind` is what the person said they have, and "any" takes both kinds. */
export function taxpayerNumberProblem(text, kind) {
  const digits = String(text ?? "").replace(/\D/g, "");
  const elsewhere = "Change the kind of number on the page You and your household first";
  // Someone who still has to apply leaves the box empty. The credits depend on the kind.
  if (!digits) return kind === "none" ? "" : "Enter the number";
  if (kind === "none") return `You said there is no number yet. ${elsewhere}`;
  if (digits.length !== 9) return "It has nine digits";
  const itin = digits.startsWith("9");
  if (kind === "itin" && !itin) return `An ITIN starts with 9. ${elsewhere} if this is a Social Security number`;
  if (!itin && /^(000|666)|^\d{3}00|0000$/.test(digits)) return "That is not a valid Social Security number";
  if (itin && kind !== "itin" && kind !== "any") return `This looks like an ITIN. ${elsewhere}`;
  return "";
}

/** Problem with an Identity Protection PIN. Most people have none. */
export const pinProblem = (text) => (!text || /^\d{6}$/.test(text) ? "" : "It has six digits");

/** A care provider's nine digits, or the words Form 2441 accepts in their place. */
export function providerNumber(text) {
  const typed = String(text ?? "").trim();
  if (/^tax[\s-]?exempt$/i.test(typed)) return "Tax-Exempt";
  if (/^none$/i.test(typed)) return "See Attached Statement";
  return /^[\d\s-]+$/.test(typed) && typed.replace(/\D/g, "").length === 9 ? typed : "";
}

/**
 * Dependents whose number goes on a form. A child whom the other parent claims is only on Schedule EIC
 * and Form 2441, and a child who was born and died in the year has no number.
 */
export function numbered({ facts, result }) {
  const kept = (result?.federal?.forms ?? []).some((form) => form.attach && ["f1040sei", "f2441"].includes(form.id));
  return (result?.dependents ?? []).filter((person) => (person.claimable || (person.released && kept)) && facts.dependents?.[person.index]?.number_kind !== "died");
}

/** Form 1040 asks for the spouse's number on joint and separate returns. Form 1040-NR does not. */
export const asksSpouseNumber = (facts, result) =>
  facts.filing?.status === "married_joint" || (facts.filing?.status === "married_separate" && result?.residency?.track !== "nonresident");

/** On a separate return, NRA stands for a spouse who has no number and does not need one. */
export const spouseNumberProblem = (text, facts) =>
  facts.filing?.status !== "married_separate" ? taxpayerNumberProblem(text, facts.spouse?.number_kind) : /^nra$/i.test(String(text ?? "").trim()) ? "" : taxpayerNumberProblem(text, "any");

/**
 * The person further up the page who has the same number, or "". Two people never share one, and a
 * number typed twice can bring the same credit twice.
 */
export function sharesNumber(path, { facts, result, identity }) {
  const people = [
    ["ssn", facts.you?.first_name || "you", identity.ssn],
    ...(asksSpouseNumber(facts, result) ? [["spouse_ssn", facts.spouse?.first_name || "your spouse", identity.spouse_ssn]] : []),
    ...numbered({ facts, result }).map((person) => [`dependents.${person.index}`, person.name, identity.dependents[person.index]]),
  ].map(([at, name, number]) => [at, name, String(number ?? "").replace(/\D/g, "")]);
  const place = people.findIndex(([at]) => at === path);
  const mine = people[place]?.[2] ?? "";
  return mine.length === 9 ? people.slice(0, place).find(([, , number]) => number === mine)?.[1] ?? "" : "";
}

/** What is still missing on the last screen: `[path, words]` pairs. */
export function missingNumbers({ facts, result, identity }) {
  const forms = (result.federal?.forms ?? []).filter((form) => form.attach).map((form) => form.id);
  const list = [];
  const need = (path, words, bad) => bad && list.push([path, words]);
  need("ssn", "your taxpayer number", taxpayerNumberProblem(identity.ssn, facts.you?.number_kind));
  if (asksSpouseNumber(facts, result)) need("spouse_ssn", "your spouse's taxpayer number", spouseNumberProblem(identity.spouse_ssn, facts));
  for (const person of numbered({ facts, result })) {
    need(`dependents.${person.index}`, `${person.name}'s taxpayer number`, taxpayerNumberProblem(identity.dependents[person.index], facts.dependents?.[person.index]?.number_kind));
  }
  for (const [path, whose] of [["spouse_ssn", "your spouse"], ...numbered({ facts, result }).map((person) => [`dependents.${person.index}`, person.name])]) {
    const other = sharesNumber(path, { facts, result, identity });
    need(path, `a number for ${whose} that is not also ${other === "you" ? "yours" : `the number of ${other}`}`, other);
  }
  need("street", "your street address", !identity.street?.trim());
  need("city", "your city", !identity.city?.trim());
  if (identity.abroad) need("foreign_country", "your country", !identity.foreign_country?.trim());
  else {
    need("state", "your state", !/^[A-Za-z]{2}$/.test(identity.state?.trim() ?? ""));
    need("zip", "your ZIP code", !/^\d{5}(-\d{4})?$/.test(identity.zip?.trim() ?? ""));
  }
  need("occupation", "your occupation", !identity.occupation?.trim());
  if (facts.filing?.status === "married_joint") need("spouse_occupation", "your spouse's occupation", !facts.filing.spouse_died && !identity.spouse_occupation?.trim());
  need("ip_pin", "a six-digit Identity Protection PIN, or none", pinProblem(identity.ip_pin));
  need("spouse_ip_pin", "six digits for your spouse's Identity Protection PIN, or none", pinProblem(identity.spouse_ip_pin));
  if (identity.routing || identity.account) {
    need("routing", "a routing number that passes the bank check", !isRoutingNumber(identity.routing ?? ""));
    need("account", "your account number", !/^[A-Za-z0-9-]{4,17}$/.test(identity.account ?? ""));
    need("account_again", "the same account number twice", identity.account !== identity.account_again);
  }
  if (forms.includes("f2441")) (facts.care?.providers ?? []).forEach((provider, index) => need(`care_providers.${index}`, `the taxpayer number of ${provider.name || "the care provider"}`, !providerNumber(identity.care_providers[index])));
  if (forms.includes("f8843")) need("passport", "your passport number", !identity.passport?.trim());
  return list;
}

/**
 * What Form 8843 needs from the last screen when it goes to the IRS by itself, in words. The questions
 * on the pages before it are for the engine to miss.
 */
export function missing8843({ facts, identity }) {
  const blank = (key) => !identity[key]?.trim();
  const here = !identity.abroad;
  return [
    ["your first name", !facts.you?.first_name?.trim()],
    ["your last name", !facts.you?.last_name?.trim()],
    // The box stays empty for someone who has no number.
    ["your taxpayer number", facts.you?.number_kind !== "none" && taxpayerNumberProblem(identity.ssn, facts.you?.number_kind)],
    ["your street address in the United States", here && blank("street")],
    ["your city", here && blank("city")],
    ["your state", here && !/^[A-Za-z]{2}$/.test(identity.state?.trim() ?? "")],
    ["your ZIP code", here && !/^\d{5}(-\d{4})?$/.test(identity.zip?.trim() ?? "")],
    ["your address in your home country", blank("home_address")],
    ["your passport number", blank("passport")],
  ].filter(([, missing]) => missing).map(([words]) => words);
}
