// Every screen, document and question, as data. `key` is a path inside the engine's input,
// `box` is the box number printed on the paper form, and `when` hides what does not apply.

const money = (key, box, label, more) => ({ type: "money", key, box, label, span: 2, ...more });
const text = (key, label, more) => ({ type: "text", key, label, span: 3, ...more });
const count = (key, label, max, more) => ({ type: "count", key, label, max, span: 2, ...more });
const date = (key, label, more) => ({ type: "date", key, label, span: 2, ...more });
const yesNo = (key, label, more) => ({ type: "yesno", key, label, span: 6, ...more });
const check = (key, label, more) => ({ type: "check", key, label, span: 6, ...more });
const pick = (key, label, options, more) => ({ type: "pick", key, label, options, span: 6, ...more });
const select = (key, label, options, more) => ({ type: "select", key, label, options, span: 2, ...more });
const rows = (key, add, columns, more) => ({ type: "rows", key, add, columns, span: 6, ...more });
const note = (label, more) => ({ type: "note", key: "", label, span: 6, ...more });

const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY"
  .split(" ")
  .map((code) => [code, code]);

/** Countries with an income tax treaty, as in the treaty table. */
const TREATIES = ("Armenia, Australia, Austria, Azerbaijan, Bangladesh, Barbados, Belarus, Belgium, Bulgaria, Canada, Chile, China, Cyprus, Czech Republic, Denmark, Egypt, Estonia, Finland, France, Georgia, Germany, Greece, Iceland, India, Indonesia, Ireland, Israel, Italy, Jamaica, Japan, Kazakhstan, Kyrgyzstan, Latvia, Lithuania, Luxembourg, " +
  "Malta, Mexico, Moldova, Morocco, Netherlands, New Zealand, Norway, Pakistan, Philippines, Poland, Portugal, Romania, Slovak Republic, Slovenia, South Africa, South Korea, Spain, Sri Lanka, Sweden, Switzerland, Tajikistan, Thailand, Trinidad and Tobago, Tunisia, Turkey, Turkmenistan, Ukraine, United Kingdom, Uzbekistan, Venezuela").split(", ").map((name) => [name, name]);

const TREATY_ENDS = "Usually no. Most treaties stop when you become a resident for tax purposes, and they rarely cover U.S. citizens. Students, teachers and researchers from China often keep theirs.";

/** Everywhere but California. */
const ELSEWHERE = [...STATES.filter(([code]) => code !== "CA"), ["outside", "Outside the United States"]];

export const isJoint = (facts) => facts.filing?.status === "married_joint";
const separate = (facts) => facts.filing?.status === "married_separate";
/** Not married on December 31, and asked about the rest of the year. */
const unmarried = (facts) => facts.filing?.status === "single" || (facts.filing?.status === "head_of_household" && facts.filing?.hoh_marriage === "unmarried");
/** Married for some of the year on a return without the spouse. */
const marriedAlone = (facts, result) =>
  isResident(null, facts, result) &&
  (separate(facts) || (facts.filing?.status === "head_of_household" && ["lived_apart", "nonresident_spouse"].includes(facts.filing?.hoh_marriage)) || (unmarried(facts) && facts.filing?.married_during_year === "ended"));
const nonresidentSpouse = (facts) => facts.filing?.status === "head_of_household" && facts.filing?.hoh_marriage === "nonresident_spouse";
const livedApart = (facts) => facts.filing?.lived_apart_all_year === "yes" || facts.filing?.lived_apart_last_six_months === "yes";
/** On a separate return, only a separated spouse who keeps up the home counts as unmarried for care costs. */
const needsSpouseEarnings = (facts) => separate(facts) && !(livedApart(facts) && facts.filing?.paid_over_half_of_home === "yes");
/** Shown once the engine asks for it, and kept once it is answered. */
const raised = (path, code) => (_, facts, result) =>
  (path.split(".").reduce((at, key) => at?.[key], facts) ?? "") !== "" || Boolean(result?.issues?.some((issue) => issue.code === code));
/** The returns whose IRA deduction counts against a gift from an IRA: from the year of turning 70 and a half on, and none before 2020. */
const deductedYears = (person) => {
  const [year, month] = String(person?.date_of_birth ?? "").split("-").map(Number);
  const first = Math.max(2020, (year || 0) + (month > 6 ? 71 : 70));
  return first > 2025 ? "" : first === 2025 ? "return for 2025" : `returns for ${first} ${first === 2024 ? "and" : "to"} 2025`;
};
const deductedBefore = (who) => (item, facts, result) => deductedYears(facts[who]) !== "" && raised(`ira_gifts.deducted_${who}`, `ira_gifts.deducted_${who}`)(item, facts, result);
/** Someone took money out of a retirement account in a year without a joint return. */
const apartYears = (_, facts) => isJoint(facts) && facts.adjustments?.withdrawn_on_joint_returns === "no" && Number(facts.adjustments?.recent_distributions) > 0;
const onVisa = (facts) => facts.residency?.group === "visa";
const citizen = (facts) => facts.residency?.group === "citizen";
const student = (facts) => onVisa(facts) && facts.residency?.exempt_group === "student";
/** Interest and dividends from an account that belongs partly to someone else. */
const SHARED = {
  title: "Shared accounts", opens: "Part of it belongs to someone else", folded: () => true,
  fields: [note("On a joint return, an account in the names of you and your spouse counts in full. Of an account shared with anyone else, enter only your part. The IRS instructions want the whole amount on Schedule B, with the other part taken off as a nominee distribution, and a Form 1099 from you to the other owner. TaxVault prints neither, so keep a note of the split.")],
};

/** Pay or a scholarship, which a treaty can exempt. */
const paid = (facts) =>
  (facts.w2 ?? []).length + (facts.businesses ?? []).length > 0 || (facts.form_1042s ?? []).some((paper) => /^(1[6-9]|20)$/.test(paper.income_code ?? "")) ||
  (facts.other_income ?? []).some((item) => ["scholarship", "household"].includes(item.kind));
/** What the IRS lists for the person's country. The engine looks it up. */
const treatyHelp = (key) => (_, facts, result) => result?.treaty?.[key];
const bornThisYear = (item) => (item.date_of_birth ?? "").startsWith("2026");
const bornFrom = (year, to) => (item) => (item.date_of_birth ?? "") >= `${year}` && item.date_of_birth < `${to + 1}`;
const inCalifornia = (facts) => ["full_year", "part_year", "nonresident"].includes(facts.california?.status);
const isNonresident = (_, facts, result) => result?.residency?.track === "nonresident";
const isResident = (_, facts, result) => !isNonresident(_, facts, result);
/** Form 8843 goes with the return, or alone. A choice with a spouse does not end the need for it. */
const sends8843 = (_, facts, result) => Boolean(result?.residency?.needs_8843) && result.residency.track !== "dual_status";
/** Boxes that Form 1040-NR has no line for. California can still tax or allow them. */
const counts = (_, facts, result) => isResident(_, facts, result) || inCalifornia(facts);
const livesInCalifornia = (facts) => ["full_year", "part_year"].includes(facts.california?.status);
const partYear = (facts) => ["part_year", "nonresident"].includes(facts.california?.status);
const hsaAtWork = (_, facts) => (facts.w2 ?? []).some((w2) => w2.box12?.some((entry) => entry.code === "W" && Number(entry.amount) > 0));
/** Questions the engine says matter for this person. */
const wanted = (name) => (_, facts, result) => Boolean(result?.residency?.asks?.includes(name));
const asked = (name) => (_, facts, result) => presence(facts) && wanted(name)(_, facts, result);
const abroad = (_, facts) => facts.screening?.foreign_account === "yes";
const presence = (facts) => onVisa(facts) || (facts.residency?.group === "green_card" && facts.residency?.all_year === "no");

/** A business address that is not the home address, once the person says so. */
const elsewhere = (item, facts, result, opened) => Boolean(opened?.away || item.street || item.city);

/** The questions about the student are asked once, not again for a second school. */
const firstSchool = (item, facts) => {
  const same = (entry) => entry.who === item.who && (item.who !== "dependent" || entry.dependent === item.dependent);
  return (facts.education ?? []).find(same) === item || !(facts.education ?? []).includes(item);
};

/** A parent can make someone head of household from another home. */
const parentElsewhere = (facts) => (facts.dependents ?? []).some((person) => person.relationship === "parent" && Number(person.months_lived_with_you ?? 0) <= 6);

/** The income and support questions only decide for people who are not a qualifying child. */
const notQualifyingChild = (item, facts, result) => {
  const found = result?.dependents?.[(facts.dependents ?? []).findIndex((entry) => entry === item)];
  return Boolean(found) && !found.qualifying_child;
};

/** Stays after a joint return became a separate one, so that the spouse's papers can be sorted out. */
const owner = { type: "owner", key: "owner", label: "Whose is it?", span: 2, when: (item, facts) => isJoint(facts) || item.owner === "spouse" };

/** A broker's total needs no adjustment. One typed before the box was ticked stays, so that it can be cleared. */
const adjusts = (item) => !item.summary || Boolean(item.adjustment_code || Number(item.adjustment));

/** Asked of the spouse who is the nonresident, and of the other one. */
const electionHistory = (asks) => pick("residency.election_history", "When did the two of you make this choice?", [
  ["first", "Now, for 2026", "You file together for this year and attach a statement that both of you sign"],
  ["applies", "For an earlier year, and it still applies", "It goes on until it is ended, also on separate returns. It pauses in a year when neither of you was a U.S. citizen or resident on any day"],
  ["ended", "For an earlier year, and it has ended", "You ended it, the IRS did, or a court separated you. Neither of you can make it again"],
], { when: (item, facts, result) => wanted(asks)(item, facts, result) && wanted("election_history")(item, facts, result) });

/** Publication 501, Joint Return Test. */
const JOINT_CLAIM = "Usually no. Someone who files a joint return can be claimed only if the two of you do not have to file, get no credits, and only want back tax that was withheld.";

/** Papers and entries that can repeat. */
export const LISTS = {
  w2: {
    path: "w2", tag: "W-2", paper: "Form W-2", add: "Add a Form W-2", one: "Form W-2",
    title: (item) => item.employer, amount: (item) => item.box1,
    start: { states: [{}] }, owned: true,
    blocks: [
      {
        form: true,
        fields: [
          text("employer", "Employer's name", { box: "c", span: 4 }),
          text("ein", "Employer identification number", { box: "b", span: 2, ein: true }),
          owner,
          money("box1", "1", "Wages, tips, other compensation"),
          money("box2", "2", "Federal income tax withheld"),
          money("box3", "3", "Social Security wages"),
          money("box4", "4", "Social Security tax withheld"),
          money("box5", "5", "Medicare wages and tips"),
          money("box6", "6", "Medicare tax withheld"),
          money("box7", "7", "Social Security tips"),
          money("box8", "8", "Allocated tips"),
          money("box10", "10", "Dependent care benefits"),
          rows("box12", "Add a box 12 code", [text("code", "Code", { box: "12", span: 2, upper: true, max: 2 }), money("amount", "", "Amount", { span: 4 })], {
            label: "Box 12, one row for each letter code",
          }),
          check("statutory", "Statutory employee", { box: "13", span: 3 }),
          check("retirement_plan", "Retirement plan", { box: "13", span: 3 }),
          money("ca_sdi", "14a", "California SDI or VPDI", { span: 6, when: (item) => item.states?.some((s) => s.state === "CA"), hint: "Box 14a may call it CASDI or SDI" }),
          rows("states", "Add another state", [
            select("state", "State", STATES, { box: "15", span: 1 }),
            money("wages", "16", "State wages", { span: 2 }),
            money("withheld", "17", "State income tax", { span: 2 }),
            money("local_withheld", "19", "Local income tax", { span: 1 }),
          ], { label: "Boxes 15 to 19, one row for each state" }),
        ],
      },
      {
        fields: [
          check("student_job", "This job was allowed by my F, J, M or Q status", { when: (item, facts, result) => Boolean(result?.residency?.payroll_tax_exempt), hint: "Campus jobs, CPT, OPT, STEM OPT and the work of a J-1 program count. As a nonresident you do not owe Social Security or Medicare tax on this pay." }),
        ],
      },
    ],
  },
  interest: {
    path: "interest", tag: "1099-INT", paper: "Form 1099-INT", add: "Add interest", one: "interest entry",
    title: (item) => item.payer, amount: (item) => item.taxable, start: {},
    blocks: [
      {
        form: true,
        fields: [
          text("payer", "Payer's name", { span: 6 }),
          money("taxable", "1", "Interest income"),
          money("early_withdrawal_penalty", "2", "Early withdrawal penalty", { when: isResident }),
          money("us_obligations", "3", "Interest on U.S. savings bonds and Treasury obligations"),
          money("federal_withheld", "4", "Federal income tax withheld"),
          money("foreign_tax", "6", "Foreign tax paid", { when: isResident }),
          money("tax_exempt", "8", "Tax-exempt interest", { when: counts }),
          money("private_activity", "9", "Private activity bond interest", { when: isResident }),
          money("tax_exempt_california", "", "Part of box 8 from California bonds", { span: 4, when: (item, facts) => inCalifornia(facts) && Number(item.tax_exempt) > 0 }),
        ],
      },
      {
        fields: [
          pick("nonresident_kind", "Where did this interest come from?", [
            ["deposit", "A bank, credit union, savings or insurance account"],
            ["bond", "Treasury securities, or other U.S. bonds held through a broker"],
            ["other", "Anything else", "For example, a private loan, or interest the IRS paid on a refund"],
          ], { when: isNonresident }),
        ],
      },
      SHARED,
      {
        title: "Other boxes", opens: "My paper has other boxes filled in, or it is a Form 1099-OID", folded: () => true,
        fields: [
          note("Box 10 is market discount. It is taxable interest, so add it as an entry of its own."),
          note("Boxes 11 to 13 are bond premium. TaxVault does not subtract it, and it does not subtract interest you paid the seller when you bought a bond. Your tax can come out slightly too high, never too low."),
          note("On Form 1099-OID, boxes 1, 2 and 5 go in box 1 here, box 3 in box 2, and box 4 in box 4. If box 8 has an amount, boxes 2 and 8 go in box 3 instead. If box 11 has one, boxes 2 and 11 go in box 8."),
        ],
      },
    ],
  },
  dividends: {
    path: "dividends", tag: "1099-DIV", paper: "Form 1099-DIV", add: "Add dividends", one: "dividend entry",
    title: (item) => item.payer, amount: (item) => item.ordinary, start: {},
    blocks: [
      {
        form: true,
        fields: [
          text("payer", "Payer's name", { span: 6 }),
          money("ordinary", "1a", "Total ordinary dividends"),
          money("qualified", "1b", "Qualified dividends", { hint: "Not for shares you held only briefly. See below" }),
          money("capital_gain", "2a", "Total capital gain distributions"),
          money("section_1250", "2b", "Unrecaptured section 1250 gain", { when: isResident }),
          money("section_1202", "2c", "Section 1202 gain"),
          money("collectibles", "2d", "Collectibles (28%) gain", { when: isResident }),
          money("federal_withheld", "4", "Federal income tax withheld"),
          money("section_199a", "5", "Section 199A dividends"),
          money("foreign_tax", "7", "Foreign tax paid", { when: isResident, hint: "Only for shares you held at least 16 days around the payout" }),
          money("tax_exempt", "12", "Exempt-interest dividends", { when: counts }),
          money("private_activity", "13", "Private activity bond interest dividends", { when: isResident }),
          money("tax_exempt_california", "", "Part of box 12 from California bonds", { when: (item, facts) => inCalifornia(facts) && Number(item.tax_exempt) > 0, hint: "From the fund's yearly tax letter" }),
          money("exempt_nonresident", "", "Part of box 1a that nonresidents are not taxed on", { span: 6, when: isNonresident, hint: "Dividends from companies outside the United States, even in a U.S. account, and interest-related dividends that a U.S. fund lists in its yearly tax letter. Money market and bond funds often have them. If you were here fewer than 183 days, add short-term gain dividends from funds too. A U.S. fund that owns foreign stock is a U.S. company. Enter 0 if there are none." }),
          money("us_obligations", "", "Part of box 1a from U.S. Treasury interest", { span: 6, when: (item, facts) => inCalifornia(facts), hint: "From the fund's yearly tax letter" }),
        ],
      },
      {
        fields: [
          yesNo("california_half", "Was at least half of this fund in U.S. Treasury and California bonds at the end of every quarter?", {
            when: (item, facts) => inCalifornia(facts) && (Number(item.us_obligations) > 0 || (Number(item.tax_exempt) > 0 && Number(item.tax_exempt_california) > 0)),
            hint: "The fund's yearly tax letter says whether it passed California's 50% test. If it did not, California taxes everything that the fund paid.",
          }),
        ],
      },
      SHARED,
      { fields: [note("Box 1b counts only shares that you held long enough, and the payer may not know that. Leave out dividends on shares you held for fewer than 61 of the 121 days around the ex-dividend date, the first day on which a buyer does not get the payout. For preferred shares that paid for more than 366 days at once, it is 91 of 181 days. Days on which you were protected from a loss, such as with a put option, do not count.")] },
      { fields: [note("Boxes 3, 9 and 10 are not dividends. They lower the cost of your shares, so keep them with your records. Once the whole cost is used up, the rest is a gain. Add it under Sales of investments with a cost of 0.")] },
    ],
  },
  sales: {
    path: "sales", tag: "8949", paper: "Form 1099-B or 1099-DA", add: "Add a sale", one: "sale",
    title: (item) => item.description, amount: (item) => item.proceeds,
    start: { summary: false }, compact: true,
    blocks: [
      {
        form: true,
        fields: [
          text("description", "What you sold", { box: "a", alone: true, hint: "For example, 100 sh. XYZ Co. or 0.25 BTC" }),
          select("kind", "Kind", [["security", "Stock, fund or bond"], ["digital", "Digital asset"]], { span: 3, alone: true }),
          select("reporting", "What the broker sent, Form 1099-B or 1099-DA", [
            ["basis_reported", "Cost reported to IRS"],
            ["basis_not_reported", "Cost not reported to IRS"],
            ["not_reported", "No form"],
          ], { span: 4 }),
          check("summary", "This is a broker's total for many sales", { span: 6, when: (item) => item.reporting === "basis_reported" || item.summary, hint: "Allowed when the cost was reported to the IRS and nothing needs an adjustment." }),
          { ...date("acquired", "Date acquired", { box: "b", hint: 'Month/day/year, or the word "various" or "inherited". For a gift, the day the giver bought it' }), words: ["various", "inherited"], when: (item) => !item.summary },
          date("sold", "Date sold", { box: "c", when: (item) => !item.summary }),
          select("term", "Held", [["short", "One year or less"], ["long", "More than one year"]], { span: 4, when: (item) => item.summary || item.acquired === "various" || (item.term && item.acquired !== "inherited") }),
          money("proceeds", "d", "Proceeds"),
          money("basis", "e", "Cost or other basis", { span: 4, hint: "What you paid, with fees. If you inherited it, its value on the day the owner died. If it was a gift, what the giver paid. Leave it blank if you do not know yet. TaxVault never assumes zero." }),
          money("gains_only", "", "Gains alone, before the losses in this total", { span: 6, when: (item, facts, result) => Boolean(item.summary) && ((item.gains_only ?? "") !== "" || (result?.issues ?? []).some((issue) => issue.code === `sale.${facts.sales.indexOf(item)}.gains_only`)), hint: "Add up only the sales with a gain. It decides whether you have to file a return" }),
          text("adjustment_code", "Adjustment code", { box: "f", span: 2, upper: true, max: 5, when: adjusts, hint: "W for a wash sale, B for a wrong cost" }),
          money("adjustment", "g", "Adjustment amount", { negative: true, when: adjusts }),
          money("federal_withheld", "4", "Federal income tax withheld"),
        ],
      },
      {
        title: "A gift that lost value", opens: "It was a gift, and I sold it for less than the giver paid", when: (item) => !item.summary, folded: () => true,
        fields: [note("For a gift from your husband or wife, enter what your spouse paid. For any other gift that was already worth less than the giver paid on the day you got it, enter that value as the cost and that day as the date acquired. If the cost is then below the price you got, there is neither a gain nor a loss, so enter the price as the cost.")],
      },
      {
        title: "Other boxes", opens: "My paper has other boxes filled in", when: (item) => !item.summary, folded: () => true,
        fields: [
          note("Box 1f of Form 1099-B is market discount on a bond. Use code D with a negative adjustment for the discount, up to the amount of the gain, and add the same amount under Interest."),
          note("Boxes 8 to 11 of Form 1099-B are futures, index options and similar contracts. They go on Form 6781, which TaxVault does not prepare. Mark a less common investment under What happened in 2026."),
        ],
      },
    ],
  },
  digital_income: {
    path: "digital_income", tag: "8v", paper: "Your records", add: "Add digital asset income", one: "entry",
    title: (item) => item.description, amount: (item) => item.amount, start: {},
    blocks: [
      {
        form: true,
        fields: [
          text("description", "What you received", { span: 3, hint: "For example, BAT rewards or ETH staking" }),
          select("kind", "How you earned it", [["reward", "Reward tokens"], ["staking", "Staking"], ["mining", "Mining"], ["airdrop", "Airdrop"], ["interest", "Interest or lending"], ["other", "Something else"]], { span: 3 }),
          money("amount", "", "Dollar value on the day you received it", { span: 3, hint: "Add up the value of each payment on its own day" }),
          money("federal_withheld", "4", "Federal income tax withheld", { span: 3, hint: "From Form 1099-MISC, if the exchange sent one. Enter that paper only here, and not under Other income" }),
        ],
      },
    ],
  },
  businesses: {
    path: "businesses", tag: "Sch C", paper: "Forms 1099-NEC, 1099-K and your books", add: "Add a business", one: "business",
    title: (item) => item.name || item.activity, amount: (item) => item.receipts?.[0]?.amount,
    start: { receipts: [{ form: "1099-NEC" }], other: [], vehicle: {}, home_office: {} }, owned: true,
    blocks: [
      {
        title: "About the business",
        form: true,
        fields: [
          text("activity", "What you do", { box: "A", span: 6, hint: "For example, web design" }),
          { type: "business_code", key: "code", label: "Business code", box: "B", span: 6, hint: "Type a word for the work you do, such as design or repair, and choose the closest match from the IRS list" },
          text("name", "Business name, if it has one", { box: "C", span: 4 }),
          text("ein", "Employer number, if it has one", { box: "D", span: 2, ein: true }), owner,
        ],
      },
      {
        fields: [
          pick("started_this_year", "When did you open or take over this business?", [
            ["no", "Before 2026"],
            ["yes", "In 2026", "Also if you opened it again after a break and sent no Schedule C for 2025"],
            ["not_yet", "Not by the end of 2026", "If nobody paid you yet, take it out of this return. Most costs count from the year in which it opens"],
          ], { hint: "It opens on the day you first offer your work or goods to customers, even if nobody buys yet." }),
          money("startup_costs", "48", "What you spent on it before it opened, or before you took it over", { span: 6, when: (item) => item.started_this_year === "yes", hint: (item, facts) => `In earlier years too. Count rent for business space, permits and licenses, advertising, travel, advice, pay and training of staff, half of meals, and business miles at the IRS rate for that year. Leave out equipment, interest, property tax, deposits you get back, the price of a business with the fees for buying it, and anything you already deducted. Enter these costs only here, and 0 if there were none.${isJoint(facts) ? " If you two share this business and each enter a part, $5,000 is the limit for both parts together." : ""}` }),
          yesNo("cash_method", "Do you count income when you are paid, and costs when you pay them?", { hint: "This is the cash method, which most people use." }),
          yesNo("materially_participated", "Did you work in this business regularly during 2026?", { hint: "If you did nearly all the work yourself, the answer is yes." }),
          yesNo("made_1099_payments", "Did you pay $2,000 or more in 2026 to a contractor, landlord, lawyer or another person for this business?", { hint: "Leave out payments by card or app, which the card company reports, and most payments to corporations. The limit was $600 before 2026." }),
          yesNo("filed_1099s", "Did you send the Forms 1099 for these payments, or will you by the due date?", { when: (item) => item.made_1099_payments === "yes", hint: "Form 1099-NEC, for work, is due February 1, 2027. Rent goes on Form 1099-MISC." }),
          yesNo("has_inventory", "Do you sell goods or keep stock on hand?"),
          yesNo("buys_equipment", "Did you buy equipment over $2,500 per item, a business, a customer list or a franchise in 2026, sell equipment or a car you used in the business, or depreciate anything last year?", { hint: "Items up to $2,500 have a box under Costs. If you spread start-up costs or a customer list from an earlier year over 15 years, enter the part for 2026 with Add another cost." }),
          yesNo("all_at_risk", "This business lost money. Is every dollar you put in your own, or a loan you must repay yourself?", { when: (item, facts, result) => result?.issues?.some((issue) => issue.code === `business.${facts.businesses.indexOf(item)}.loss`), hint: "Schedule C, line 32. Money you could not lose, such as a loan only the business owes, is not at risk." }),
          check("away", "The business address is not my home address", { virtual: true }),
          text("street", "Street", { span: 4, when: elsewhere }),
          text("apartment", "Suite", { span: 2, when: elsewhere }),
          text("city", "City", { span: 3, when: elsewhere }),
          select("state", "State", STATES, { span: 1, when: elsewhere }),
          text("zip", "ZIP code", { span: 2, when: elsewhere }),
        ],
      },
      {
        title: "Money that came in",
        intro: "Count every payment, with or without a tax form. A 1099-K shows the full amount before fees, so enter it in full and put the fees under costs. Tips from customers count too. The new deductions for tips and overtime cover only Forms W-2 here.",
        fields: [
          rows("receipts", "Add another payer", [
            text("payer", "Client or platform"),
            select("form", "Form you got", [["1099-NEC", "1099-NEC"], ["1099-K", "1099-K"], ["1099-MISC", "1099-MISC"], ["none", "No form"]], { span: 3 }),
            money("amount", "", "Amount", { span: 3 }),
            money("federal_withheld", "", "Federal income tax withheld", { span: 3 }),
            check("digital", "Paid in digital assets, valued on the day received", { span: 6 }),
          ]),
          money("returns", "2", "Refunds you gave customers", { span: 3 }),
        ],
      },
      {
        title: "Costs",
        intro: "Only ordinary costs that you paid in 2026, after you opened or took over the business. Leave out anything personal, and the costs of your home and car, which have their own parts below.",
        form: true,
        fields: [
          money("advertising", "8", "Advertising"), money("commissions", "10", "Commissions and fees"), money("contract_labor", "11", "Contract labor"),
          money("insurance", "15", "Insurance, not health"), money("mortgage_interest", "16a", "Mortgage interest on business property", { hint: "With a Form 1098. Not on your home" }), money("interest", "16c", "Other interest", { hint: "Car loans have a box under Car" }), money("legal", "17", "Legal and professional"),
          money("office", "18", "Office expense"), money("rent_equipment", "20a", "Rent, equipment"), money("rent_property", "20b", "Rent for business space", { hint: "Not for your home" }),
          money("repairs", "21", "Repairs"), money("supplies", "22", "Supplies"), money("taxes", "23", "Business taxes and licenses", { hint: "Not income tax, self-employment tax or estimated payments" }),
          money("travel", "24a", "Travel"), money("meals", "24b", "Meals, full cost", { hint: "Half is deducted for you" }), money("utilities", "25", "Utilities of business space", { hint: "Not for your home. Business calls and your own business line count" }),
          money("wages", "26", "Wages you paid", { hint: "Not to yourself" }), money("small_equipment", "48", "Equipment up to $2,500 an item", { span: 4, hint: "Computers, phones, furniture and tools you bought in 2026, also before the business opened. TaxVault adds the page that lets you deduct them at once. Older ones need Form 4562, which it does not have" }),
        ],
      },
      { fields: [rows("other", "Add another cost", [text("description", "Other cost", { span: 4 }), money("amount", "48", "Amount", { span: 2 })])] },
      {
        title: "Car", opens: "Add car miles", folded: (item) => !Object.keys(item.vehicle ?? {}).length && !item.vehicle_interest,
        intro: "TaxVault uses the standard mileage rate, 72.5 cents a mile through June and 76 cents from July. Count only miles after the business opened. The rate already covers gas, oil, repairs, tires, insurance, registration and lease payments, so do not enter those under Costs. You need a mileage log. The rate is only open to you if you used it in the first year you drove the car for business, and for a leased car in every year of the lease. If you used two cars, enter the miles of both together and the details of the one you drove more. The IRS wants a page of your own with the same details of the other.",
        form: true,
        fields: [
          money("vehicle.business_miles_first_half", "", "Business miles, January to June", { plain: true, span: 3 }), money("vehicle.business_miles_second_half", "", "Business miles, July to December", { plain: true, span: 3 }),
          money("vehicle.commuting_miles", "44b", "Commuting miles", { plain: true, hint: "Between your home and a regular workplace. They are not business miles, unless your home office is your main place of work" }), money("vehicle.other_miles", "44c", "Other personal miles", { plain: true }), money("vehicle.parking_tolls", "", "Business parking and tolls"),
          money("vehicle_interest", "16b", "Car loan interest, business part", { hint: "By your share of business miles. The rest may count under New car loan." }),
          date("vehicle.in_service", "First used for business", { box: "43" }),
        ],
        after: [
          yesNo("vehicle.available_off_duty", "Could you use the car for personal trips when off duty?"),
          yesNo("vehicle.another_vehicle", "Do you or your spouse have another car for personal use?"),
          yesNo("vehicle.evidence", "Do you have evidence for the miles?"),
          yesNo("vehicle.written_evidence", "Is the evidence written?"),
        ],
      },
      {
        title: "Home office", opens: "Add a home office", folded: (item) => !Object.keys(item.home_office ?? {}).length,
        intro: "TaxVault uses the simplified method: $5 a square foot, up to 300 square feet.",
        fields: [
          yesNo("home_office.regular_and_exclusive", "Is the space used regularly, and only, for this business?"),
          yesNo("home_office.principal_place", "Is it your main place of work for this business, the only place where you do its paperwork, or where you meet clients?"),
          money("home_office.office_sqft", "", "Square feet of the office", { plain: true }), money("home_office.home_sqft", "", "Square feet of the whole home", { plain: true }),
          count("home_office.months", "Months used in 2026", 12, { hint: "Count months with 15 or more days after the business opened" }),
        ],
      },
      {
        title: "Health insurance, retirement and earlier losses", opens: "Add health insurance, retirement or earlier losses", folded: (item, facts, result) => !["health_premiums", "sep_contribution", "qbi_loss_carryover"].some((key) => item[key]) && !result?.issues?.some((issue) => issue.code === "adjustments.health_blank"),
        fields: [
          money("health_premiums", "", "Health, dental and Medicare premiums you paid for yourself and your family", { span: 6, hint: "The policy can be in your own name. Your spouse, your dependents and your children under 27 count. Leave out months when you could have joined a plan that your or your spouse's employer pays for in part." }),
          yesNo("health_is_marketplace", "Was that a Marketplace (HealthCare.gov or Covered California) plan?", { when: (item) => Number(item.health_premiums) > 0 }),
          money("sep_contribution", "", "SEP-IRA contribution for 2026", { span: 3 }),
          money("qbi_loss_carryover", "", "Business loss carried from 2025", { span: 3, hint: "2025 Form 8995, line 16" }),
        ],
      },
    ],
  },
  government_payments: {
    path: "government_payments", tag: "1099-G", paper: "Form 1099-G", add: "Add a Form 1099-G", one: "Form 1099-G",
    title: (item) => item.payer, amount: (item) => item.unemployment || item.state_refund || item.family_leave, start: {},
    blocks: [
      {
        form: true,
        fields: [
          text("payer", "Agency", { span: 6 }),
          money("unemployment", "1", "Unemployment compensation"),
          money("state_refund", "2", "State or local tax refund"),
          money("federal_withheld", "4", "Federal income tax withheld"),
          money("family_leave", "10", "Family leave benefits", { span: 3 }),
          money("repaid", "", "Part of box 1 that you already paid back in 2026", { span: 3, hint: "Not benefits you got in an earlier year" }),
        ],
      },
      {
        fields: [
          yesNo("from_california", "Did California (EDD or FTB) pay this?", { when: (item, facts) => inCalifornia(facts) }),
          yesNo("deducted_last_year", "Did you itemize deductions on your 2025 federal return?", { when: (item, facts) => citizen(facts) && Number(item.state_refund) > 0, hint: "The refund is income only if you deducted the tax. Look for Schedule A in last year's return." }),
          pick("deducted_last_year", "Did your 2025 federal return deduct state income tax?", [
            ["no", "No", "You took the standard deduction, or filed no return"],
            ["yes", "Yes, on Form 1040", "Schedule A, line 5a"],
            ["nonresident", "Yes, all of it, on Form 1040-NR", "Schedule A, line 1b is the same as line 1a. The whole refund is income then."],
            ["nonresident_limited", "Yes, on Form 1040-NR, but the limit left part of it out", "Schedule A, line 1b is less than line 1a"],
          ], { when: (item, facts) => !citizen(facts) && Number(item.state_refund) > 0, hint: "The refund is income only if you deducted the tax." }),
          money("state_refund_taxable", "", "Taxable part of the refund", {
            span: 4, when: (item) => Number(item.state_refund) > 0 && ["yes", "nonresident_limited"].includes(item.deducted_last_year),
            hint: (item) => (item.deducted_last_year === "yes" ? "From the State and Local Income Tax Refund Worksheet in the Schedule 1 instructions" : "Take line 1b of last year's Schedule A from line 1a, and that difference from the refund. Type 0 if nothing is left. With more than one refund, take the difference off only once."),
          }),
        ],
      },
    ],
  },
  social_security: {
    path: "social_security", tag: "SSA-1099", paper: "Form SSA-1099", add: "Add Social Security benefits", one: "Form SSA-1099",
    title: () => "Social Security", amount: (item) => item.net_benefits, start: {},
    blocks: [
      {
        form: true,
        fields: [
          money("net_benefits", "5", "Net benefits for 2026", { span: 3, negative: true, hint: "Type a minus sign if the amount is in parentheses" }),
          money("federal_withheld", "6", "Voluntary federal income tax withheld", { span: 3, hint: "Type 0 if the box is empty" }),
          money("lump_sum_for_prior_years", "", "Part of box 5 paid for earlier years", { span: 6, hint: "Listed in box 3 of the form, if there is any" }),
        ],
      },
    ],
  },
  retirement: {
    path: "retirement", tag: "1099-R", paper: "Form 1099-R", add: "Add a Form 1099-R", one: "Form 1099-R",
    title: (item) => item.payer, amount: (item) => item.gross, start: {}, owned: true,
    blocks: [
      {
        form: true,
        fields: [
          text("payer", "Payer's name", { span: 4 }), owner,
          money("gross", "1", "Gross distribution"),
          money("taxable", "2a", "Taxable amount"),
          money("federal_withheld", "4", "Federal income tax withheld"),
          text("codes", "Distribution codes", { box: "7a", span: 2, upper: true, max: 2 }),
          select("is_ira", "IRA/SEP/SIMPLE", [["yes", "Marked"], ["no", "Not marked"]], { box: "7b" }),
          check("taxable_not_determined", "Taxable amount not determined", { box: "2b", span: 2 }),
          money("state_withheld", "14", "State tax withheld"), select("state", "State", STATES, { box: "15", when: (item) => Number(item.state_withheld) > 0 }),
        ],
      },
      {
        fields: [
          yesNo("has_basis", "Did you ever put after-tax money in a traditional IRA?", { when: (item) => item.is_ira === "yes", hint: "If you filed Form 8606 in any year, the answer is yes." }),
          money("rolled_over", "", "Part you moved to another plan or IRA within 60 days", { span: 6, hint: "Count a move to a Roth IRA too. Leave it blank for a direct rollover with code G or H. A plan loan with code M has until the due date of this return, with extensions." }),
          yesNo("to_roth", "Did any of this money go into a Roth IRA?", { when: (item) => (item.is_ira === "yes" || Number(item.rolled_over) > 0) && /[1237]/.test(item.codes ?? "") && !/[GHQ]/i.test(item.codes ?? "") }),
          yesNo("past_minimum_age", "Had you reached the plan's minimum retirement age when you got this money?", { when: (item) => item.is_ira === "no" && (item.codes ?? "").includes("3"), hint: "The earliest age at which the plan would have paid you a pension without the disability. The plan can tell you. Answer yes for a 401(k) or another plan that does not pay disability pensions." }),
          money("to_charity", "", "Part the IRA paid straight to a charity", { span: 6, when: (item, facts) => Number(item.to_charity) > 0 || (item.is_ira === "yes" && ((item.owner === "spouse" ? facts.spouse : facts.you)?.date_of_birth ?? "9") < "1956-07-01"), hint: "Only after you turned 70 and a half, and not from a SEP or SIMPLE IRA that an employer still pays into. Type 0 if there was none." }),
          money("penalty_exception", "", "Part that escapes the 10% early withdrawal tax", { span: 4, when: (item) => (item.codes ?? "").includes("1"), hint: (item) => `Money for ${item.is_ira === "yes" ? "a first home, up to $10,000 (09), college (08), health insurance while unemployed (07)" : "leaving the job in or after the year you turned 55 (01)"}, medical costs above 7.5% of income (05), a birth or adoption, up to $5,000 (19), or total disability (03). The Form 5329 instructions, line 2, have the full list.` }),
          text("penalty_exception_code", "Exception number", { span: 2, max: 2, digits: true, when: (item) => (item.codes ?? "").includes("1") && Number(item.penalty_exception) > 0, hint: "Two digits, from that list" }),
          note("Boxes 7c and 7d are about Trump accounts. TaxVault does not prepare those."),
        ],
      },
    ],
  },
  other_income: {
    path: "other_income", tag: "Sch 1", paper: "Form 1099-MISC, W-2G or your records", add: "Add other income", one: "entry",
    title: (item) => item.description, amount: (item) => item.amount, start: {},
    blocks: [
      {
        form: true,
        fields: [
          select("kind", "Kind", [
            ["prize", "Prize or award"], ["gambling", "Gambling winnings"], ["jury_duty", "Jury duty pay"], ["hobby", "Hobby income"], ["scholarship", "Scholarship money for living costs, not on a W-2"],
            ["household", "Job in someone's home, such as an au pair, with no Form W-2"], ["strike", "Strike or lockout pay"], ["alaska_fund", "Alaska Permanent Fund dividend"], ["other", "Something else"],
          ], { span: 3 }),
          text("description", "What it was", { span: 3 }),
          { ...owner, when: (item, facts) => owner.when(item, facts) && ["household", "strike"].includes(item.kind) },
          money("amount", "", "Amount"), money("federal_withheld", "", "Federal income tax withheld", { when: (item, facts, result) => isResident(item, facts, result) || Number(item.federal_withheld) > 0 }),
          money("given_to_employer", "24a", "Part you gave to your employer", { when: (item) => item.kind === "jury_duty", hint: "If your employer kept paying you while you served" }),
        ],
      },
      {
        fields: [
          check("california_lottery", "This is from the California Lottery", { when: (item, facts) => item.kind === "gambling" && inCalifornia(facts) }),
          note("Enter only what did not go to tuition, required fees, books and required equipment. If box 5 of Form 1098-T is more than box 1, the difference is a good start. Room, food and travel are taxable. A child's scholarship is the child's income and does not go here.", { when: (item) => item.kind === "scholarship" }),
          note("Only a payer in the United States counts. Money from your own government, a foundation or your family abroad is not taxed on Form 1040-NR. A scholarship that is on a Form 1042-S goes there and not here.", { when: (item, facts, result) => item.kind === "scholarship" && isNonresident(item, facts, result) }),
        ],
      },
    ],
  },
  form_1042s: {
    path: "form_1042s", tag: "1042-S", paper: "Form 1042-S", add: "Add a Form 1042-S", one: "Form 1042-S",
    title: (item) => item.payer, amount: (item) => item.income, start: {},
    blocks: [
      {
        form: true,
        fields: [
          text("payer", "Withholding agent's name", { box: "12d", span: 6 }),
          text("income_code", "Income code", { box: "1", span: 1, max: 2, digits: true }), money("income", "2", "Gross income", { span: 2 }),
          text("exemption_code", "Exemption code", { box: "3a", span: 1, max: 2, digits: true, hint: "00 if empty" }), money("withheld", "10", "Total withholding credit", { span: 2, hint: "Type 0 if the box is empty" }),
        ],
      },
      {
        fields: [
          yesNo("over_basis", "With this payout, have you got back more than you paid for the shares?", {
            when: (item, facts, result) => /^\s*37\s*$/.test(item.income_code ?? "") && ((item.over_basis ?? "") !== "" || Boolean(result?.issues?.some((issue) => issue.code === `form_1042s.${facts.form_1042s.indexOf(item)}.over_basis`))),
            hint: "Income code 37 is your own money coming back. Add up all payouts of this kind since you bought the shares. What goes beyond the cost of the shares is taxed like a sale.",
          }),
        ],
      },
    ],
  },
  hsa: {
    path: "hsa", tag: "8889", paper: "Forms 5498-SA and 1099-SA", add: "Add a health savings account", one: "HSA",
    title: () => "Health savings account", amount: (item) => item.your_contributions, start: {}, owned: true,
    blocks: [
      {
        fields: [
          owner,
          pick("coverage", "Your high-deductible health plan covered", [["self_only", "Only you"], ["family", "You and at least one other person"], ["changed", "One, and then the other", "The plan changed during 2026"]], { hint: "From 2026, bronze and catastrophic plans that you buy yourself count too. A bronze plan from an employer counts only if it is a high-deductible plan." }),
          count("months_eligible", "Months in 2026 that count", 12, { span: 6, hint: "Months when, on the first day, you had such a plan, no other health coverage and no part of Medicare. A general health FSA, yours or your spouse's, is other coverage." }),
          count("months_family", "How many of them had family coverage?", 12, { span: 6, when: (item) => item.coverage === "changed" }),
          pick("december_coverage", "On December 1, 2026, this plan covered", [["self_only", "Only you"], ["family", "You and at least one other person"], ["no_plan", "Nobody", "You had no such plan that day, or had other coverage or Medicare"]], { when: (item) => item.coverage === "changed" || ((item.months_eligible ?? "") !== "" && Number(item.months_eligible) < 12), hint: "The plan on that day can open the limit for the whole year." }),
          yesNo("other_spouse_has_hsa", "Does the other spouse have an HSA too?", { when: (item, facts) => (isJoint(facts) || separate(facts)) && ["family", "changed"].includes(item.coverage) && facts.hsa.length === 1, hint: "With family coverage, the two of you share one limit, even on separate returns." }),
        ],
      },
      {
        form: true,
        fields: [
          money("your_contributions", "2", "Money you put in yourself for 2026", { span: 3, hint: "Until April 15, 2027. Leave out money for 2025, and payroll money, which is in box 12, code W, of your W-2. Type 0 if none." }),
          money("distributions", "14a", "Money you took out", { span: 3, hint: "Form 1099-SA, box 1. Type 0 if none." }),
          money("rolled_over", "14b", "Moved to another HSA", { span: 3 }),
          money("qualified_expenses", "15", "Used for medical costs", { span: 3, hint: "Only for care you got after you opened your first HSA, and that nobody else paid and you do not deduct. Most insurance premiums do not count" }),
        ],
        after: [
          yesNo("penalty_free", "Did all the money that was not for medical costs come out after this person turned 65 or became disabled?", {
            when: (item, facts, result) => Boolean(item.penalty_free) || (result?.issues ?? []).some((issue) => issue.code === `hsa.penalty.${item.owner === "spouse" ? "spouse" : "you"}`),
          }),
          money("penalty_free_part", "", "How much of it came out after the 65th birthday or the disability?", { span: 6, when: (item) => item.penalty_free === "no", hint: "That part does not owe the extra 20%. Type 0 if there was none." }),
        ],
      },
    ],
  },
  car_loans: {
    path: "car_loans", tag: "1098-VLI", paper: "Form 1098-VLI", add: "Add a car loan", one: "car loan",
    title: (item) => item.vin && `Car ending in ${item.vin.slice(-6)}`, amount: (item) => item.interest, start: {},
    blocks: [
      { form: true, fields: [text("vin", "Vehicle identification number", { span: 4, max: 17, upper: true, hint: "17 characters" }), money("interest", "1", "Interest you paid in 2026"), money("deducted_in_business", "", "Part of it that you entered as a business cost", { span: 6, when: (item, facts) => Boolean(item.deducted_in_business) || (facts.businesses ?? []).some((business) => Number(business.vehicle_interest) > 0), hint: "Type 0 if that was another car" })] },
      {
        fields: [
          yesNo("new_vehicle", "Were you the first owner of the car?", { hint: "Used cars do not qualify." }),
          yesNo("us_assembled", "Was the car assembled in the United States?", { hint: "The window sticker or the NHTSA VIN decoder tells you." }),
          yesNo("personal_use", "Is it for personal use?", { hint: "Yes if you expected to drive it mostly for personal trips when you took the loan. Answer no for a vehicle rated at 14,000 pounds or more, such as a heavy truck or a large motor home." }),
          yesNo("loan_after_2024", "Did the loan start after December 31, 2024?"),
          yesNo("lender_unrelated", "Did you borrow from someone who is not related to you, such as a bank or a car dealer?", { hint: "Answer no for a loan from your spouse, a parent, grandparent, child, grandchild, brother or sister, or from a company or trust that you or they control." }),
        ],
      },
    ],
  },
  education: {
    path: "education", tag: "1098-T", paper: "Form 1098-T", add: "Add a student or another school", one: "school",
    title: (item) => item.school, amount: (item) => item.qualified_expenses, start: {},
    blocks: [
      {
        form: true,
        fields: [
          select("who", "Student", [["you", "You"], ["spouse", "Your spouse"], ["dependent", "A dependent"]], { span: 3 }),
          { type: "dependent", key: "dependent", label: "Which dependent?", span: 3, when: (item) => item.who === "dependent" },
          text("school", "School", { span: 4 }), text("school_ein", "School's EIN", { span: 2, ein: true }),
          text("school_address", "School's address", { span: 6 }),
          money("qualified_expenses", "", "Tuition and required fees, minus tax-free aid", { span: 3, hint: "Box 1 minus box 5, corrected by your own payment records. If box 5 is more, type 0. The rest is income of the student, unless it paid for required books and equipment" }),
          money("books", "", "Books and course materials", { span: 3, hint: "Counts only for the American Opportunity Credit" }),
        ],
      },
      {
        fields: [
          yesNo("got_1098t", "Did you get a 2026 Form 1098-T from this school?"),
          yesNo("got_1098t_last_year_box7", "Did you get a 2025 Form 1098-T from this school with box 7 checked?"),
          yesNo("at_least_half_time", "Was the student enrolled at least half-time in a program for a degree or certificate?", { when: firstSchool, hint: "At any school, for at least one term that began in 2026, or in January to March 2027 if you paid for it in 2026." }),
          yesNo("aotc_claimed_four_years", "Has the American Opportunity Credit been claimed for this student in 4 earlier years?", { when: firstSchool }),
          yesNo("finished_four_years", "Had the student finished the first 4 years of college before 2026?", { when: firstSchool }),
          yesNo("felony", "Was the student convicted of a felony drug offense by the end of 2026?", { when: firstSchool }),
        ],
      },
    ],
  },
  marketplace: {
    path: "marketplace", tag: "1095-A", paper: "Form 1095-A", add: "Add a Form 1095-A", one: "Form 1095-A",
    title: (item) => item.policy || "Marketplace plan", amount: () => undefined, start: { premiums: Array(12).fill(""), benchmark: Array(12).fill(""), advance: Array(12).fill("") },
    blocks: [
      { fields: [text("policy", "Policy issuer's name", { box: "3", span: 6 })] },
      { fields: [{ type: "months", key: "", label: "Lines 21 to 32 of the form", span: 6, columns: [["premiums", "A", "Premium"], ["benchmark", "B", "Second lowest cost silver plan"], ["advance", "C", "Advance payment"]] }] },
      {
        fields: [
          yesNo("shared", "Did this policy cover someone who is not on your return?"),
          yesNo("alaska_or_hawaii", "Did you live in Alaska or Hawaii?"),
        ],
      },
    ],
  },
  dependents: {
    path: "dependents", tag: "", paper: "Social Security card", add: "Add a dependent", one: "dependent",
    title: (item) => `${item.first_name ?? ""} ${item.last_name ?? ""}`.trim(), amount: () => undefined, start: {},
    blocks: [
      {
        form: true,
        fields: [
          text("first_name", "First name", { span: 3 }), text("last_name", "Last name", { span: 3 }),
          date("date_of_birth", "Date of birth"),
          select("relationship", "Relationship to you", [["son", "Son"], ["daughter", "Daughter"], ["child", "Child, without saying which"], ["stepchild", "Stepchild"], ["foster_child", "Foster child"], ["brother", "Brother"], ["sister", "Sister"], ["sibling", "Brother or sister, without saying which"], ["stepbrother", "Stepbrother"], ["stepsister", "Stepsister"], ["step_sibling", "Stepbrother or stepsister, without saying which"], ["grandchild", "Grandchild"], ["niece", "Niece"], ["nephew", "Nephew"], ["niece_nephew", "Niece or nephew, without saying which"], ["parent", "Parent"], ["grandparent", "Grandparent"], ["other_relative", "Aunt, uncle, stepparent or in-law"], ["not_related", "Cousin, friend, partner's child or anyone else"]], { span: 4, hint: "A child you adopted is your son or daughter. A stepchild is the child of the person you are or were married to. A foster child was placed with you by an agency or a court. A half brother or half sister counts as a brother or sister." }),
          count("months_lived_with_you", "Months lived with you in 2026", 12, { span: 6, when: (item) => !bornThisYear(item), hint: "Time away at school, in a hospital, on vacation or in military service counts as time at your home. Enter 7 for more than half the year but less than 7 months. Enter 12 for a child who died in 2026, or was adopted or placed with you in 2026, and lived with you for the rest of that time." }),
          select("number_kind", "Kind of taxpayer number", [["ssn_work", "Social Security number"], ["ssn_no_work", "Social Security card marked 'Not Valid for Employment'"], ["itin", "ITIN or adoption number (ATIN)"], ["none", "None yet"], ["died", "None, because the child was born and died in 2026"]], { span: 6 }),
        ],
      },
      {
        fields: [
          pick("since_birth", "How much of the time since the birth did this child live with you?", [["whole", "All of it"], ["most", "More than half"], ["less", "Half or less"]], { when: bornThisYear, hint: "Time in a hospital counts as time at your home. For a child who was adopted or placed with you, count from that day." }),
          yesNo("full_time_student", "Were they a full-time student during some part of 5 months of 2026?", { when: bornFrom(2003, 2007), hint: "Schools that exist only online do not count." }),
          check("disabled", "Permanently and totally disabled"),
          yesNo("unable_to_self_care", "Was this person unable to care for themselves in 2026?", {
            when: (item, facts, result) => Boolean(item.unable_to_self_care) || (result?.issues ?? []).some((issue) => issue.code === `dependent.${facts.dependents.indexOf(item)}.unable_to_self_care`),
            hint: "Care for someone over 12 counts only if they could not dress, wash or feed themselves, or needed someone there all the time to stay safe. Being unable to work is not enough.",
          }),
          yesNo("citizen_or_resident", "Is this person a U.S. citizen, national or resident?", { hint: "Resident means for tax purposes. A child who lived here all year with a parent on a work visa usually counts. A child here on an F-2 or J-2 visa usually does not." }),
          yesNo("lived_in_us", "Was your home in the United States for more than half of that time?", { when: (item) => bornThisYear(item) && ["whole", "most"].includes(item.since_birth), hint: "Time abroad on extended active duty in the U.S. armed forces counts as time in the United States." }),
          yesNo("lived_in_us", "Did they live with you in the United States in all of those months?", { when: (item) => !bornThisYear(item) && Number(item.months_lived_with_you) > 6, hint: "A vacation abroad, or time abroad on extended active duty in the U.S. armed forces, counts as time in the United States. If you moved here or away during 2026, answer no." }),
          count("months_in_us", "How many of those months did they live with you in the United States?", 12, { span: 6, when: (item) => !bornThisYear(item) && Number(item.months_lived_with_you) > 6 && item.lived_in_us === "no", hint: "Enter 7 for more than half the year but less than 7 months." }),
          yesNo("self_supporting", "Did they pay more than half of their own support?", { hint: "Only their own money that was spent on support counts. A student's scholarship does not." }),
          yesNo("files_joint_return", "Are they filing a joint return with a spouse?", { hint: "Answer no if they file it only to get back tax that was withheld." }),
          pick("other_claim", "Could someone else also claim this person for 2026?", [
            ["nobody", "No"],
            ["agreed", "Yes, but we agreed that I do"],
            ["released", "Yes, and the other parent does, with a Form 8332 that I signed", "You keep the earned income credit, head of household and the care credit"],
            ["received", "Yes, but the other parent signed Form 8332, so that I can", "The child lived with the other parent for more of the year"],
            ["open", "Yes, and it is not settled"],
          ], { hint: "For example the child's other parent, or a grandparent you live with. Someone who does not have to file, or files only to get back tax that was withheld, does not count." }),
          yesNo("income_over_limit", "Was their own income $5,300 or more in 2026?", { when: notQualifyingChild, hint: "Leave out money that is not taxed, such as gifts, SSI and veterans' disability payments. Leave out Social Security too, unless half of it plus their other income is more than $25,000." }),
          yesNo("you_supported", "Did you pay more than half of their support?", { when: notQualifyingChild, hint: "Count food, clothes, medical care, transport and the rental value of a room in your home. Social Security and other money that they spend on these counts as their own support. A student's scholarship does not count." }),
        ],
      },
    ],
  },
};

const person = (who, more = []) => [
  text(`${who}.first_name`, "First name and middle initial", { hint: "As shown on the Social Security card" }), text(`${who}.last_name`, "Last name"),
  date(`${who}.date_of_birth`, "Date of birth"),
  select(`${who}.number_kind`, "Kind of taxpayer number", [["ssn_work", "Social Security number"], ["ssn_no_work", "Social Security card marked 'Not Valid for Employment'"], ["itin", "ITIN"], ["none", "None yet"]], { span: 4, hint: "Only the kind. You type the number itself on the last screen." }),
  ...more,
];

/** The screens, in order. `situation` names the checkbox that opens a section. */
export const SECTIONS = [
  { id: "start", title: "Start", group: "" },
  {
    id: "residency", title: "Which return you file", group: "You",
    intro: "Citizens and residents file Form 1040. Nonresidents file Form 1040-NR, which has different rules. This page works out which one is yours.",
    blocks: [
      {
        fields: [
          pick("residency.group", "In 2026, you were", [
            ["citizen", "A U.S. citizen or U.S. national"],
            ["green_card", "A lawful permanent resident (green card) at some point in the year"],
            ["visa", "Neither of these", "For example, in F-1, J-1, H-1B, O-1, TN or another status"],
          ]),
          yesNo("residency.all_year", "Were you a citizen or a green card holder on every day of 2026?", { when: (_, facts) => facts.residency?.group === "citizen" }),
          yesNo("residency.all_year", "Did you hold the green card on every day of 2026?", { when: (_, facts) => facts.residency?.group === "green_card" }),
        ],
      },
      {
        title: "Your days in the United States", when: (_, facts) => presence(facts),
        intro: "Count partial days too, such as the day you arrived and the day you left. Your I-94 travel history lists them. Leave out days you commuted to work from a home in Canada or Mexico, and days as crew of a foreign ship. Leave out a stop on the way between two other countries only if you were here for less than 24 hours and did nothing but travel on. Days on a NATO visa as a member of the force or its civilian staff do not count either. Days you could not leave because you fell ill here, and days at a charity event as a professional athlete, can count as zero too. That takes parts of Form 8843 that TaxVault does not fill, so use a preparer if you need them.",
        fields: [
          count("residency.days_current", "Days in 2026", 365), count("residency.days_prior1", "Days in 2025", 365), count("residency.days_prior2", "Days in 2024", 366),
          pick("residency.exempt_group", "Were you here in one of these statuses in 2026?", [
            ["student", "F, J, M or Q student", "Work on CPT, OPT or STEM OPT is still student status"],
            ["teacher", "Anyone else on a J or Q visa", "Teachers, researchers, trainees, interns, physicians, au pairs, camp counselors and summer workers"],
            ["family", "Family of someone in F, J, M or Q status", "F-2, J-2, M-2 or Q-3"],
            ["official", "A or G status", "Embassy, consulate and international organization staff, and their families. Not household staff on an A-3 or G-5 visa."],
            ["none", "None of these"],
          ]),
          count("residency.exempt_years_before", "Calendar years before 2026 with any day in F, J, M or Q status", 40, { span: 6, when: (_, facts) => facts.residency?.exempt_group === "student", hint: "Count a year even if you were here for one day of it. Leave out years when your days counted because your exempt years were used up." }),
          count("residency.exempt_years_in_last_six", "Of the years 2020 to 2025, how many had a day in F, J, M or Q status?", 6, { span: 6, when: (_, facts) => facts.residency?.exempt_group === "teacher", hint: "Leave out years when your days counted because your exempt years were used up. If you filed Form 1040 as a resident for a year, look at it first." }),
          yesNo("residency.exempt_all_year", "Did you hold that status for all of your 2026 days here?", { when: (_, facts) => ["student", "teacher"].includes(facts.residency?.exempt_group) }),
          count("residency.nonexempt_days", "2026 days when you were not in F, J, M or Q status", 365, { span: 6, when: (_, facts) => ["student", "teacher"].includes(facts.residency?.exempt_group) && facts.residency?.exempt_all_year === "no" }),
          yesNo("residency.followed_rules", "Did you follow the rules of that status in 2026, such as its limits on work and, for a student, a full course of study?", { when: asked("followed_rules"), hint: "Your days stay out of the count only then. Answer no if you worked without permission, dropped below a full course load without approval, or did anything else that could cost you the status, even if nobody took your visa away. Something small, such as telling the school late about a new address, does not matter." }),
          ...[[2025, "prior1", "Exempt days do not count toward the test. You were exempt as an F, J, M or Q student in your first 5 calendar years, as anyone else on a J or Q visa in your first 2, as the family of one of them, or in A or G status."], [2024, "prior2", "The same rules."]].flatMap(([year, key, hint]) => [
            pick(`residency.${key}_exempt`, `Were your days in ${year} exempt?`, [["all", "All of them"], ["part", "Some of them", "For example, F-1 until September and H-1B from October"], ["none", "None of them"]], { when: (item, facts, result) => asked("prior_exempt")(item, facts, result) && Number(facts.residency?.[`days_${key}`]) > 0, hint }),
            count(`residency.${key}_counted`, `Days in ${year} that were not exempt`, 366, { span: 6, when: (item, facts, result) => asked("prior_exempt")(item, facts, result) && facts.residency?.[`${key}_exempt`] === "part" }),
          ]),
          yesNo("residency.resident_last_year", "Were you a U.S. resident for tax purposes on any day of 2025?", { when: asked("resident_last_year"), hint: "Usually yes if you filed Form 1040 for 2025, and no if you filed Form 1040-NR. If you may have filed the wrong form, answer by the rules, not by the form." }),
          date("residency.first_day", "First day in the United States in 2026", { span: 3, when: (item, facts, result) => asked("first_day")(item, facts, result) && facts.residency?.resident_last_year === "no", hint: "01/01/2026 if you were already here" }),
          yesNo("residency.moved_away", "Did you leave the United States for good during 2026?", { when: asked("moved_away") }),
          yesNo("residency.took_green_card_steps", "Did you apply for a green card in 2026, have an application pending, or take another step toward one?", { when: (_, facts, result) => student(facts) && sends8843(_, facts, result), hint: "Form 8843 asks this." }),
        ],
      },
      {
        title: "On the day you file", when: (_, facts) => presence(facts),
        fields: [
          yesNo("residency.work_authorized", "Will you be authorized to work in the United States?", { hint: "Yes if you have, or could get, a Social Security number that is valid for work. New question on the 2026 forms." }),
          yesNo("residency.public_benefit_eligible", "Will you or your spouse be a citizen, a national or a 'qualified alien'?", {
            when: (_, facts, result) => result?.residency?.track === "resident" && (Boolean(facts.residency?.public_benefit_eligible) || result.issues.some((issue) => issue.code === "residency.public_benefit")),
            hint: "New for 2026. It decides whether refundable credits can be paid out. Permanent residents, refugees and asylees usually qualify. F-1, J-1 and H-1B usually do not.",
          }),
        ],
      },
      {
        when: wanted("spouse_election"),
        fields: [
          yesNo("residency.spouse_election", "Do you and your spouse choose to be taxed as U.S. residents for all of 2026, or does a choice from an earlier year still do that?", { hint: "The worldwide income of both then counts, on a joint Form 1040 in the first year. For a new choice, one of you has to be a U.S. citizen or resident on December 31, 2026. Answer no if you are not married, if both of you left for good in 2026, or if neither of you was a citizen or resident on that day." }),
          electionHistory("spouse_election"),
        ],
      },
    ],
  },
  {
    id: "people", title: "You and your household", group: "You",
    intro: "Filing status is set by December 31, 2026. TaxVault will not pick one for you.",
    blocks: [
      {
        title: "Filing status",
        fields: [
          pick("filing.status", "On December 31, 2026, you were", [
            ["single", "Single", "You never married, a court ended the marriage or separated you, or your spouse died before 2026"],
            ["married_joint", "Married, filing one return together", "Also if your spouse died in 2026 and you did not marry again. Usually the lowest tax for couples", "resident"],
            ["married_separate", "Married, filing separately"],
            ["head_of_household", "Head of household", "Unmarried, and you paid more than half the cost of a home for a child or relative", "resident"],
            ["surviving_spouse", "Qualifying surviving spouse", "Your spouse died in 2024 or 2025 and you have a dependent child at home"],
          ]),
          count("filing.spouse_death_year", "Year your spouse died", 2026, { when: (_, facts) => facts.filing?.status === "surviving_spouse" }),
          yesNo("filing.unmarried_since_death", "Have you stayed unmarried since the death, and could you have filed jointly for the year of the death?", { when: (_, facts) => facts.filing?.status === "surviving_spouse", hint: "Answer no if you married again before the end of 2026, even if that marriage has ended too. The second part is true for most couples, also for those who filed separately." }),
          yesNo("filing.paid_over_half_of_home", "Did you pay more than half the cost of keeping up your home?", { when: (_, facts) => facts.filing?.status === "surviving_spouse" || (facts.filing?.status === "head_of_household" && !(parentElsewhere(facts) && facts.filing.paid_for_parents_home === "yes")), hint: "Rent or mortgage interest, property tax, insurance, utilities, repairs and food eaten at home." }),
          yesNo("filing.paid_for_parents_home", "Did you pay more than half the cost of the home where your parent lived for all of 2026?", { when: (_, facts) => facts.filing?.status === "head_of_household" && parentElsewhere(facts), hint: "It can be a separate home, or a home for the elderly. Then you can be head of household without living together." }),
          pick("filing.hoh_marriage", "Were you married on December 31, 2026?", [
            ["unmarried", "No", "You never married, a court ended the marriage or separated you, or your spouse died"],
            ["lived_apart", "Yes, but we lived apart from July through December", "Being away only for a time, such as for work, school, illness or military service, does not count"],
            ["nonresident_spouse", "Yes, to someone who was a nonresident for tax purposes in 2026", "And you do not choose to treat your spouse as a resident, now or on an earlier joint return"],
            ["together", "Yes, and none of these"],
          ], { when: (_, facts) => facts.filing?.status === "head_of_household" }),
          pick("filing.married_during_year", "Were you married at any time in 2026?", [
            ["no", "No"],
            ["ended", "Yes, until a divorce or a legal separation by a court"],
            ["widowed", "Yes, until my spouse died"],
          ], { when: (_, facts) => unmarried(facts) }),
          yesNo("filing.together_at_year_end", "Did you and your spouse share a home on December 31, 2026?", { when: (item, facts, result) => isJoint(facts) && raised("filing.together_at_year_end", "filing.together_at_year_end")(item, facts, result), hint: "Answer yes if one of you was away only for a time, such as for work, school, illness or military service. If your spouse died in 2026, answer for that day." }),
          yesNo("filing.lived_apart_all_year", "Did you live apart from your spouse for all of 2026?", { when: (_, facts) => facts.filing?.status === "married_separate" }),
          yesNo("filing.lived_apart_last_six_months", "Did you live apart for the last 6 months of 2026?", { when: (_, facts, result) => (facts.filing?.status === "married_separate" && facts.filing?.lived_apart_all_year === "no" && isResident(_, facts, result)) || nonresidentSpouse(facts), hint: "Being away only for a time, such as for work, school, illness or military service, does not count. A spouse with a home of their own in another country does live apart." }),
          yesNo("filing.spouse_itemizes", "Is your spouse itemizing deductions on their return?", { when: (_, facts, result) => facts.filing?.status === "married_separate" && (isResident(_, facts, result) || facts.residency?.india_article_21 === "yes"), hint: "If one of you itemizes, the other cannot use the standard deduction." }),
          yesNo("filing.community_state", "On any day of 2026 while you were married, did either of you have a permanent legal home in Arizona, California, Idaho, Louisiana, Nevada, New Mexico, Texas, Washington or Wisconsin, or in a country with community property laws?", { when: (_, facts, result) => marriedAlone(facts, result) && !livesInCalifornia(facts), hint: "These laws divide most income between spouses. A permanent legal home is the place you mean to return to. It stays the same while you live somewhere else for a time, such as for a job or for school. Many other countries have such laws." }),
          yesNo("filing.community_split", "Is all of your income only your own under state law?", { when: (_, facts, result) => marriedAlone(facts, result) && (livesInCalifornia(facts) || facts.filing?.community_state === "yes"), hint: "Usually no. In these states each of you reports half of what both earned while the marriage lasted. The answer is yes with a written agreement that keeps earnings separate, or if you lived apart all year without passing earnings to each other. If your spouse was a nonresident for tax purposes, and no choice of the two of you treats your spouse as a resident, pay belongs to the one who earned it. Then answer yes unless you also have interest, dividends or gains that belong to both of you." }),
        ],
      },
      {
        title: "You", form: true, fields: person("you"),
        after: [
          yesNo("you.claimed_as_dependent", "Can someone else, such as a parent, claim you as a dependent?", { hint: (_, facts) => (isJoint(facts) ? JOINT_CLAIM : "Usually yes if you were under 19, or under 24 and a full-time student, lived with them for more than half the year and did not pay more than half of your own support. Time away at college counts as living with them, and a scholarship is not support that you paid. Answer yes even if they do not actually claim you. Answer no if they do not have to file, or file only to get back tax that was withheld.") }),
          yesNo("you.claimed_by_other", "Does that person claim you on their 2026 return?", { when: (item, facts, result) => !isJoint(facts) && raised("you.claimed_by_other", "people.you.claimed_by_other")(item, facts, result), hint: "Ask them. Some credits are lost only if they really do." }),
          yesNo("you.full_time_student", "Were you a full-time student during some part of 5 months of 2026?", { when: raised("you.full_time_student", "people.you.student") }),
          check("you.blind", "I am legally blind"),
          yesNo("filing.us_home_over_half", "Was your main home in the United States for more than half of 2026?", { when: (_, facts, result) => isResident(_, facts, result) && !isJoint(facts), hint: "Answer yes for time abroad on extended active duty in the U.S. armed forces." }),
          yesNo("filing.us_home_over_half", "Were your main home and your spouse's main home both in the United States for more than half of 2026?", { when: (_, facts, result) => isResident(_, facts, result) && isJoint(facts), hint: "Answer yes for time abroad on extended active duty in the U.S. armed forces." }),
          yesNo("filing.kiddie_exempt", "Did your own earnings pay for more than half of your support, or are both your parents no longer living?", { when: (_, facts, result) => Boolean(facts.filing?.kiddie_exempt) || result?.issues?.some((issue) => issue.code.startsWith("people.kiddie") || issue.code === "education.support") }),
          yesNo("filing.lived_with_relative", "Did you live for more than half of 2026 with a parent, grandparent, aunt, uncle, or older brother or sister who has to file a 2026 return?", { when: raised("filing.lived_with_relative", "eic.relative"), hint: "Step and foster relatives count. Answer no if they file only to get back tax that was withheld." }),
        ],
      },
      {
        title: "Your spouse", when: (_, facts, result) => isJoint(facts) || (separate(facts) && isResident(_, facts, result)), form: true,
        // A separate return only names the spouse.
        fields: person("spouse").map((def) => (/name$/.test(def.key) ? def : { ...def, when: (_, facts) => isJoint(facts) })),
        after: [
          yesNo("spouse.claimed_as_dependent", "Can someone else claim your spouse as a dependent?", { when: (_, facts) => isJoint(facts), hint: JOINT_CLAIM }),
          yesNo("spouse.full_time_student", "Was your spouse a full-time student during some part of 5 months of 2026?", { when: (item, facts, result) => isJoint(facts) && raised("spouse.full_time_student", "people.spouse.student")(item, facts, result) }),
          check("spouse.blind", "My spouse is legally blind", { when: (_, facts) => isJoint(facts) }),
          check("filing.spouse_died", "My spouse died in 2026, or later but before I could file", { when: (_, facts) => isJoint(facts) }),
          date("filing.spouse_death_date", "Date of death", { when: (_, facts) => isJoint(facts) && Boolean(facts.filing?.spouse_died) }),
          yesNo("residency.spouse_resident", "Was your spouse a U.S. citizen, or a resident for tax purposes, for all of 2026?", { when: wanted("spouse_resident"), hint: "A green card holder counts, and so does someone who passes the day count. A spouse here on an F-2 or J-2 visa usually does not. Answer no if only a choice of the two of you makes your spouse a resident." }),
          yesNo("residency.spouse_election", "Do you both choose to treat your spouse as a U.S. resident for all of 2026, or does a choice from an earlier year still do that?", { when: (item, facts, result) => isJoint(facts) && wanted("spouse_treated")(item, facts, result), hint: "You can file together only with this choice. It adds your spouse's worldwide income to the return. If your spouse was still a nonresident on December 31, it lasts for later years until it is ended." }),
          yesNo("residency.spouse_election", "Did the two of you choose on an earlier joint return to treat your spouse as a U.S. resident?", { when: (item, facts, result) => separate(facts) && wanted("spouse_treated")(item, facts, result), hint: "That choice goes on in later years, also when you file separately. Form 1040 then asks for a mark and the name of your spouse." }),
          electionHistory("spouse_treated"),
          yesNo("residency.spouse_work_authorized", "On the day you file, will your spouse be a citizen, a national or authorized to work in the United States?", { when: (_, facts) => isJoint(facts) && !facts.filing?.spouse_died }),
          yesNo("residency.spouse_work_authorized", "Was your spouse a citizen, a national or authorized to work in the United States?", { when: (_, facts) => isJoint(facts) && Boolean(facts.filing?.spouse_died), hint: "Answer for the day your spouse died. The IRS instructions do not cover this case." }),
        ],
      },
      { title: "Dependents", intro: "Children and relatives you support. Skip this if you have none.", list: "dependents" },
    ],
  },
  {
    id: "situations", title: "What happened in 2026", group: "You", custom: true,
    intro: "Mark everything that applies to you, or to your spouse on a joint return. What your children earned or received does not go on your return. TaxVault opens only the pages you need, and checks this list against your entries at the end.",
    blocks: [
      {
        title: "Digital assets", intro: "Everyone has to answer this question on the return. Holding tokens, buying them with dollars, or moving them between your own wallets counts as no. Paying a fee in tokens counts as yes, even the fee for such a move. Then enter the tokens that paid the fee under Sales of investments.",
        fields: [yesNo("digital_asset_answer", "At any time during 2026, did you receive a digital asset as a reward, award or payment, or sell, exchange or otherwise dispose of one?")],
      },
      {
        // Nonresidents do not file these reports.
        title: "Accounts outside the United States", when: isResident,
        fields: [
          yesNo("screening.foreign_account", "Did you have a financial account in another country, or signature authority over one?", { hint: "Bank, brokerage and pension accounts count, including old accounts from home. So do foreign mutual funds, and life insurance or annuities with a cash value." }),
          yesNo("screening.foreign_account_over_10k", "Did all of those accounts together go over $10,000 on any day of 2026?", { when: abroad, hint: "Leave out an account that belongs only to your employer, if you can sign for it but own none of the money, and the employer is a bank, a broker or a company listed on a U.S. stock exchange. If the answer is yes, you also file FinCEN Form 114 (FBAR). It goes to a different agency and is due April 15, 2027, with an automatic extension to October 15." }),
          text("screening.foreign_account_countries", "Countries", { span: 6, when: abroad }),
          yesNo("screening.foreign_funds", "Did you own mutual funds, ETFs or other funds based outside the United States that were worth more than $25,000 together on December 31, 2026, or that you sold or got payouts from in 2026?", { when: abroad, hint: "The limit is $50,000 on a joint return. Funds you bought at home years ago count. Plain shares of a foreign company do not." }),
          yesNo("screening.foreign_assets_over_8938", "Were your foreign accounts and investments above the Form 8938 limit?", {
            when: abroad,
            hint: "For people living in the United States: more than $50,000 on December 31, 2026, or $75,000 on any day. On a joint return: $100,000 and $150,000.",
          }),
          note("Gifts and inheritances of more than $100,000 in a year from people outside the United States are not taxed, but you have to report them on Form 3520 by April 15, 2027. It is mailed separately from your return, and the penalty for leaving it out is high."),
        ],
      },
    ],
  },
  { id: "documents", title: "Your documents", group: "You", custom: true, intro: "Wait for every paper before you file. The IRS gets copies of most of them and compares." },

  { id: "wages", title: "Wages", group: "Income", situation: "job", list: "w2", intro: "Copy each Form W-2 box by box. Enter cents if the form shows them." },
  { id: "business", title: "Self-employment", group: "Income", situation: "business", list: "businesses", intro: "Contract, freelance and gig work. Each kind of work is its own business." },
  { id: "interest", title: "Interest", group: "Income", situation: "interest", list: "interest", intro: "Every dollar of interest counts, even if the bank sent no form. So does interest that the IRS or a state paid you on a late refund." },
  { id: "dividends", title: "Dividends", group: "Income", situation: "dividends", list: "dividends", intro: "Your broker may put this in one combined statement with your sales." },
  { id: "sales", title: "Sales of investments", group: "Income", situation: "sales", list: "sales", intro: "Stocks, funds, bonds and digital assets. Trading one token for another, or paying with one, is a sale. So is a fee taken in tokens, even when you only moved tokens between your own wallets.",
    blocks: [
      {
        title: "Losses and buying again",
        when: raised("wash_sales", "sales.wash_open"),
        fields: [yesNo("wash_sales", "Did you sell an investment at a loss, and buy the same or nearly the same one within 30 days before or after?", { hint: "Look in all accounts, also at other brokers, in an IRA and in your spouse's accounts. The very shares you sold do not count as bought again, and digital assets are not part of this rule. If yes, the loss does not count yet. Enter that sale by itself, with code W and the lost part as a positive adjustment, and take it out of any broker's total. Add the same amount to the cost of the new shares." })],
      },
      {
        title: "Gold, coins, art and other collectibles",
        when: (item, facts, result) => isResident(item, facts, result) && raised("collectibles_sold", "sales.collectibles_open")(item, facts, result),
        fields: [yesNo("collectibles_sold", "Did you sell any of these after owning it for more than a year: gold, silver, coins, art, wine, a fund that holds metal, or an NFT tied to one?", { hint: "Shares of gold and silver trusts count. Their gains are taxed at up to 28%." })],
      },
      {
        title: "Losses from earlier years",
        fields: [
          yesNo("carryover.had_losses", "Did you have investment losses left over from 2025?", { hint: "Look at your 2025 Schedule D. If line 21 is a smaller loss than line 16, or your 2025 taxable income was zero, some of the loss may carry over. The worksheet for lines 6 and 14 in the Schedule D instructions gives both amounts." }),
          money("carryover.short_term", "6", "Short-term loss carried over", { span: 3, when: (_, facts) => facts.carryover?.had_losses === "yes" }),
          money("carryover.long_term", "14", "Long-term loss carried over", { span: 3, when: (_, facts) => facts.carryover?.had_losses === "yes" }),
        ],
      },
    ],
  },
  { id: "digital_income", title: "Digital asset income", group: "Income", situation: "digital_income", list: "digital_income", intro: "Tokens you received as a reward or for staking, mining or lending. Tokens a customer paid you go under self-employment." },
  { id: "government", title: "Government payments", group: "Income", situation: "government", list: "government_payments", intro: "Unemployment, paid family leave and state tax refunds." },
  { id: "benefits", title: "Social Security", group: "Income", situation: "benefits", list: "social_security", intro: "Part of your benefits may be taxable. TaxVault works out how much. Leave out a child's benefits, which are the child's own income even when the money comes to you, and SSI (Supplemental Security Income), which is not taxed and has no Form SSA-1099." },
  { id: "retirement", title: "Retirement income", group: "Income", situation: "retirement", list: "retirement", intro: "Pensions, 401(k) and IRA withdrawals, and rollovers.",
    blocks: [
      {
        title: "Gifts from an IRA", form: true,
        when: (...now) => ["you", "spouse"].some((who) => deductedBefore(who)(...now)),
        intro: "A gift that an IRA pays straight to a charity is not taxed. But if the same person deducted IRA contributions for the year of turning 70 and a half, or for a later year, that much of the gifts is taxed after all.",
        fields: ["you", "spouse"].map((who) => money(`ira_gifts.deducted_${who}`, "", `Contributions ${who === "you" ? "you" : "your spouse"} deducted for those years`, {
          span: 6, when: deductedBefore(who),
          hint: (_, facts) => `Add up the IRA deduction on Schedule 1 of the ${deductedYears(facts[who])}. A joint return shows both of you together there, so count only ${who === "you" ? "your own" : "your spouse's"} part. Take off what already made an earlier gift taxable. Type 0 if there was none.`,
        })),
      },
    ],
  },
  {
    id: "other_income", title: "Other income", group: "Income", situation: "other_income", list: "other_income", intro: "Income with no page of its own, such as prizes, pay for a study or for plasma, poll worker pay, a taxable settlement, or mortgage interest and property tax you got back after you deducted it. Leave out money that is not taxed: child support, gifts and inheritances, life insurance paid after a death, workers' compensation, veterans' disability benefits, SSI, food stamps and other aid.",
    blocks: [
      {
        title: "Used things you sold online", form: true,
        intro: "Selling your own things for less than you paid is not income, and the loss does not count. If a Form 1099-K shows it, the return says so on its own line. Things you sold for more than you paid go under Sales of investments.",
        fields: [money("personal_1099k", "1a", "Part of Form 1099-K for things sold at a loss, or sent by mistake", { span: 6 })],
      },
    ],
  },
  {
    id: "form_1042s", title: "Form 1042-S", group: "Income", situation: "form_1042s", list: "form_1042s", shown: (facts, result) => isNonresident(null, facts, result),
    intro: "U.S. payers send it for scholarships, treaty-exempt pay, dividends and interest of people they treat as nonresidents. Copy each one box by box. Do not enter the same income again on another page, except for contract work.",
  },
  {
    id: "nonresident", title: "Nonresident details", group: "Income", open: (facts, result) => isNonresident(null, facts, result) || sends8843(null, facts, result),
    intro: "Form 1040-NR comes with Schedule OI. Students, teachers and trainees add Form 8843, also when a choice with a spouse makes them file Form 1040. These answers fill them.",
    blocks: [
      {
        title: "Countries and visa", form: true,
        fields: [
          text("residency.citizenship", "Country of citizenship"), text("residency.tax_residence", "Country where you were a tax resident", { when: isNonresident }),
          text("nonresident.passport_country", "Country that issued your passport"), text("residency.visa_type", "Visa type on December 31, 2026", { hint: "For example, F-1" }),
          date("nonresident.entry_date", "Date you last entered the United States", { span: 3, hint: "Your I-94 record shows it" }),
        ],
        after: [
          yesNo("nonresident.filed_before", "Did you file a U.S. tax return for any earlier year?", { when: isNonresident }),
          text("nonresident.last_return", "Latest one, year and form", { span: 4, when: (_, facts, result) => isNonresident(_, facts, result) && facts.nonresident?.filed_before === "yes", hint: "For example, 2025 Form 1040-NR" }),
          yesNo("nonresident.changed_status", "Have you ever changed your visa type or immigration status?"),
          text("nonresident.status_change_note", "Date and nature of the change", { span: 4, when: (_, facts) => facts.nonresident?.changed_status === "yes" }),
          text("nonresident.entry_visa", "Visa used for your last entry", { span: 2, when: (_, facts, result) => facts.nonresident?.changed_status === "yes" && sends8843(_, facts, result) }),
          yesNo("nonresident.ever_applied_green_card", "Have you ever applied for a green card?", { when: isNonresident }),
          yesNo("nonresident.ever_citizen", "Were you ever a U.S. citizen?", { when: isNonresident }),
          yesNo("nonresident.ever_green_card", "Were you ever a green card holder?", { when: isNonresident }),
          check("nonresident.property_election", "I chose on an earlier Form 1040-NR to have income from U.S. real estate taxed like business income, and I have not ended that choice", { when: isNonresident, hint: "Schedule OI of that return shows it in item M. The choice goes on in years without rent, and item M has to say so." }),
          yesNo("nonresident.worked_abroad", "Did you work any day of 2026 outside the United States for an employer that gave you a Form W-2?", { when: (_, facts, result) => isNonresident(_, facts, result) && (facts.w2 ?? []).length > 0, hint: "Remote work during a trip home counts. Pay for those days is not on Form 1040-NR." }),
          money("nonresident.pay_abroad", "", "Pay for the days you worked abroad", { span: 6, when: (_, facts, result) => isNonresident(_, facts, result) && facts.nonresident?.worked_abroad === "yes" && (facts.w2 ?? []).length > 0, hint: "Your pay for the job, times the days you worked abroad, divided by all the days you worked." }),
          yesNo("nonresident.us_tax_home", "Was your main place of work or study in the United States?", { when: (_, facts, result) => isNonresident(_, facts, result) && (facts.sales ?? []).length > 0, hint: "It decides whether your gains from sales count as U.S. income." }),
          yesNo("nonresident.gains_treaty", "Do you claim that a tax treaty exempts your investment gains?", {
            when: (_, facts, result) => isNonresident(_, facts, result) && (Boolean(facts.nonresident?.gains_treaty) || (result?.issues ?? []).some((issue) => issue.code === "nonresident.gains_treaty")),
            hint: treatyHelp("gains"),
          }),
          yesNo("residency.india_article_21", "Are you a student or business apprentice covered by Article 21(2) of the India treaty?", {
            when: (_, facts, result) => isNonresident(_, facts, result) && raised("residency.india_article_21", "nonresident.india_open")(_, facts, result),
            hint: "It covers people who were residents of India just before they came and are here mainly to study or train. It allows the standard deduction.",
          }),
        ],
      },
      { title: "Trips", when: isNonresident, intro: "List each time you entered and left in 2026. Leave the first date blank if you were already here on January 1.", fields: [rows("nonresident.trips", "Add a trip", [date("entered", "Entered", { span: 3 }), date("left", "Left", { span: 3 })])] },
      {
        title: "School or program", when: (_, facts) => ["student", "teacher"].includes(facts.residency?.exempt_group),
        fields: [
          text("nonresident.school", "School or institution, with address and phone", { span: 6, long: true }), text("nonresident.school_contact", "Director of your program, with address and phone", { span: 6, long: true }),
          { type: "years", key: "nonresident.visa_history", label: "Visa type you held in each earlier year", hint: "Leave a year empty if you were not here on any day of it.", span: 6, years: [2025, 2024, 2023, 2022, 2021, 2020] },
        ],
      },
      {
        title: "Tax rate on your investments", form: true,
        when: (item, facts, result) => isNonresident(item, facts, result) && ["dividend_rate", "interest_rate"].some((rate) => raised(`nonresident.${rate}`, `nonresident.${rate}`)(item, facts, result)),
        fields: [
          count("nonresident.dividend_rate", "Tax rate on your dividends, in percent", 30, { span: 3, when: raised("nonresident.dividend_rate", "nonresident.dividend_rate"), hint: treatyHelp("dividends") }),
          count("nonresident.interest_rate", "Tax rate on your other interest, in percent", 30, { span: 3, when: raised("nonresident.interest_rate", "nonresident.interest_rate"), hint: "30 without a treaty. It covers interest that is not from a bank or a registered bond." }),
        ],
      },
    ],
  },
  {
    id: "treaty", title: "Tax treaty", group: "Income", shown: (facts, result) => Boolean(result?.federal) && ((onVisa(facts) && paid(facts)) || raised("nonresident.treaty_claim", "treaty.open")(null, facts, result)),
    intro: "The United States has tax treaties with many countries. Some of them exempt part of the pay or scholarship of students, teachers and researchers.",
    blocks: [
      {
        fields: [
          yesNo("nonresident.treaty_claim", "Does a tax treaty exempt part of your 2026 pay or scholarship?", { when: isNonresident, hint: treatyHelp("pay") }),
          yesNo("nonresident.treaty_claim", "Did a tax treaty still exempt part of your pay or scholarship in 2026?", { when: (item, facts, result) => isResident(item, facts, result) && !isJoint(facts), hint: TREATY_ENDS }),
          yesNo("nonresident.treaty_claim", "Did a tax treaty still exempt part of the pay or scholarship of one of you in 2026?", { when: (item, facts, result) => isResident(item, facts, result) && isJoint(facts), hint: TREATY_ENDS }),
        ],
      },
      {
        title: "What the treaty exempts", when: (_, facts) => facts.nonresident?.treaty_claim === "yes",
        fields: [
          rows("nonresident.treaty", "Add a treaty benefit", [
            { ...owner, span: 6 },
            select("country", "Country", TREATIES), text("article", "Article", { span: 2, hint: "For example, 20(c)" }), money("amount", "", "Exempt amount"),
            select("entered", "Where else did you enter this income?", [["w2", "In box 1 of my Form W-2"], ["form1042s", "On a Form 1042-S"], ["other_income", "Under Other income, as a scholarship"], ["business", "Under Self-employment"], ["nowhere", "Nowhere else"]], { span: 4, hint: ({ entered }) => (entered === "nowhere" ? "Then it is only here. If you lower this claim or take it out, enter that income where it belongs." : "TaxVault takes it out there.") }),
            count("months_claimed_before", "Months claimed before 2026", 600, {
              when: (item, facts, result) => isNonresident(item, facts, result) || (item.months_claimed_before ?? "") !== "" || result?.issues?.some((issue) => issue.code === `treaty.${facts.nonresident.treaty.indexOf(item)}.months`),
            }),
            yesNo("taxed_abroad", "Was the same income taxed in another country?", { when: isNonresident }),
            yesNo("taxed_by_state", "Does your state tax this income too?", { when: isNonresident, hint: "California does. Other states differ, and some have no income tax." }),
          ]),
        ],
      },
    ],
  },

  { id: "hsa", title: "Health savings account", group: "Deductions and credits", situation: "hsa", list: "hsa", intro: "One entry for each person who owns an HSA." },
  {
    id: "adjustments", title: "Student loans, IRAs, teachers", group: "Deductions and credits", situation: "adjustments",
    intro: "These lower your income even if you take the standard deduction.",
    blocks: [
      { title: "Student loan interest", form: true, fields: [money("adjustments.student_loan_interest", "1", "Interest you paid in 2026", { span: 6, hint: "Form 1098-E, box 1" })], after: [
        yesNo("adjustments.student_loan_confirmed", "Was it a loan for higher education that you, or your spouse, are legally required to repay?", { when: (_, facts) => Number(facts.adjustments?.student_loan_interest) > 0, hint: "All of the loan has to have paid for costs of school, for you, your spouse or your dependent, while that person studied at least half-time for a degree or certificate." }),
        yesNo("adjustments.student_loan_unrelated", "Did you borrow from someone who is not related to you, such as a bank, the government or a school?", { when: (_, facts) => Number(facts.adjustments?.student_loan_interest) > 0, hint: "Answer no for a loan from your spouse, a parent, grandparent, child, grandchild, brother or sister, from a company or trust that you or they control, or from a retirement plan at work." }),
      ] },
      {
        title: "IRA contributions for 2026", intro: "You can still contribute for 2026 until April 15, 2027. Do not count rollovers.", form: true,
        fields: [
          money("adjustments.ira_you", "", "Traditional IRA, you", { span: 3 }), money("adjustments.ira_spouse", "", "Traditional IRA, spouse", { span: 3, when: (_, facts) => isJoint(facts) }),
          money("adjustments.roth_you", "", "Roth IRA, you", { span: 3 }), money("adjustments.roth_spouse", "", "Roth IRA, spouse", { span: 3, when: (_, facts) => isJoint(facts) }),
          money("adjustments.recent_distributions", "", "Taken out of retirement and ABLE accounts since January 1, 2024", { span: 6, hint: "From IRAs, workplace plans and ABLE accounts, until the day this return is due. Money from an ABLE account counts even when it paid for disability costs. On a joint return, add up both of you. Leave out rollovers, conversions to a Roth IRA, military pensions and IRAs inherited from someone other than your spouse. It lowers the saver's credit." }),
        ],
        after: [
          yesNo("adjustments.withdrawn_on_joint_returns", "Did the two of you file together for every year in which that money came out?", { when: (item, facts, result) => isJoint(facts) && raised("adjustments.withdrawn_on_joint_returns", "savers.joint_years")(item, facts, result), hint: "Count 2026 and 2027 as years when you file together. Answer no if one of you took money out in 2024 or 2025 and you did not file a joint return for that year." }),
          money("adjustments.withdrawn_apart_you", "", "Taken out by you in a year without a joint return", { span: 3, when: apartYears, hint: "Type 0 if there was none" }),
          money("adjustments.withdrawn_apart_spouse", "", "Taken out by your spouse in a year without a joint return", { span: 3, when: apartYears, hint: "Type 0 if there was none" }),
          yesNo("adjustments.spouse_covered", "Was your spouse covered by a retirement plan at work in 2026?", { when: raised("adjustments.spouse_covered", "adjustments.spouse_covered"), hint: "Box 13 of your spouse's Form W-2 shows it. It limits your deduction even on a separate return." }),
          yesNo("adjustments.graduate_stipend", "Did your taxable scholarship support your own graduate or postdoctoral study?", { when: raised("adjustments.graduate_stipend", "adjustments.stipend"), hint: "Then it counts as pay for the IRA limit." }),
        ],
      },
      {
        title: "Other saving for the saver's credit", opens: "Add money put into an ABLE account, or after-tax money for a plan at work", form: true,
        folded: (_, facts) => !["able_you", "able_spouse", "after_tax_you", "after_tax_spouse"].some((key) => facts.adjustments?.[key]),
        intro: "It counts for this credit like money in an IRA, and does not lower your income. Leave out rollovers.",
        fields: [
          money("adjustments.able_you", "", "Put into your own ABLE account, you", { span: 3, hint: "Only what you put in yourself" }), money("adjustments.able_spouse", "", "Put into their own ABLE account, spouse", { span: 3, when: (_, facts) => isJoint(facts), hint: "Only what your spouse put in" }),
          money("adjustments.after_tax_you", "", "After-tax money for a plan at work, you", { span: 3, hint: "Only what you chose to put in, from the plan statement. Leave out Roth money, required contributions and all that box 12 of your Form W-2 shows" }), money("adjustments.after_tax_spouse", "", "After-tax money for a plan at work, spouse", { span: 3, when: (_, facts) => isJoint(facts), hint: "The same rules" }),
        ],
      },
      { title: "Classroom costs", intro: "For early childhood through grade 12 teachers, instructors, counselors, principals and aides who worked at least 900 hours in a school year. Up to $350 each.", form: true, fields: [money("adjustments.educator_you", "", "You", { span: 3 }), money("adjustments.educator_spouse", "", "Your spouse", { span: 3, when: (_, facts) => isJoint(facts) })] },
    ],
  },
  { id: "car_loan", title: "New car loan", group: "Deductions and credits", situation: "car_loan", list: "car_loans", intro: "Interest on a loan for a new car assembled in the United States." },
  {
    id: "itemized", title: "Home, medical and charity", group: "Deductions and credits", situation: "itemized",
    intro: "TaxVault compares these with the standard deduction and uses whichever leaves you better off. Part of your cash gifts counts either way.",
    blocks: [
      {
        when: isNonresident,
        fields: [note("On Form 1040-NR, only state and local income tax and gifts to U.S. charities count, and most nonresidents get no standard deduction. Any other box here is for California alone.")],
      },
      { when: (_, facts) => separate(facts), fields: [note("On a separate return, enter only what you paid yourself. Money from an account you share usually counts as half from each of you.")] },
      {
        title: "Home and taxes", form: true,
        fields: [
          money("itemized.mortgage_interest", "1", "Mortgage interest", { span: 3, when: counts, hint: "Form 1098, box 1. If someone else pays with you, other than your spouse on a joint return, enter only your share" }), money("itemized.points", "6", "Points on Form 1098", { span: 3, when: counts, hint: "For the loan that bought your home" }),
          money("itemized.mortgage_not_on_1098", "", "Mortgage interest with no Form 1098", { span: 3, when: counts, hint: "Only your share" }), money("itemized.points_not_on_1098", "", "Points not on Form 1098", { span: 3, when: counts, hint: "For a refinanced loan, only this year's part, because they are spread over the life of the loan" }),
          money("itemized.real_estate_tax", "10", "Real estate taxes", { span: 3, when: counts, hint: "Only your share. Not fees for services such as trash" }), money("itemized.mortgage_insurance", "5", "Mortgage insurance premiums", { span: 3, when: counts }),
          money("itemized.other_state_income_tax", "", "Other state and local income tax you paid in 2026", { span: 6, hint: "Tax paid with your 2025 state return, a payment made in January 2026 for 2025, estimated tax to a state other than California, tax that another state withheld on papers other than Forms W-2 and 1099-R, and what a state program for disability, unemployment or family leave took from your pay, as in AK, CO, CT, DE, MA, ME, MN, NJ, NY, OR, PA, RI and WA. TaxVault adds the tax withheld on Forms W-2 and 1099-R, and everything you enter under California payments. Leave out penalties and interest." }),
          money("itemized.personal_property_tax", "", "Personal property taxes", { span: 3, when: counts, hint: "The part of a car registration based on value" }), money("itemized.sales_tax", "", "State sales tax, to use instead", { span: 3, when: counts }),
        ],
        after: [yesNo("itemized.mortgage_other_person", "Did the interest with no Form 1098 go to the person who sold you the home, or is it on someone else's Form 1098?", { when: (_, facts, result) => isResident(_, facts, result) && Number(facts.itemized?.mortgage_not_on_1098) > 0 }), yesNo("itemized.mortgage_within_limit", "Was the loan used to buy, build or improve the home, and within the limit?", { when: (_, facts, result) => counts(_, facts, result) && ["mortgage_interest", "points", "mortgage_not_on_1098", "points_not_on_1098", "mortgage_insurance"].some((key) => Number(facts.itemized?.[key]) > 0), hint: "The limit is $750,000 of debt, or $1 million for loans from before December 16, 2017. Married people who file separately get half of either." })],
      },
      {
        title: "Gifts to charity", form: true,
        intro: "Only gifts to charities in the United States count. Not to a person, a fundraiser for a person, a political group or a charity abroad.",
        fields: [
          money("itemized.cash_gifts", "11", "Cash, card or check", { span: 3 }), money("itemized.noncash_gifts", "12", "Goods, at their value on the day of the gift", { span: 3 }),
          money("itemized.gifts_to_dafs", "", "Part of the cash gifts to a donor-advised fund, a supporting organization or a private foundation", { span: 6, hint: "Type 0 if there was none. These gifts count only if you itemize. The charity can tell you which kind it is, and so can the Tax Exempt Organization Search on IRS.gov" }),
          money("itemized.gift_carryover", "14", "Carried from earlier years", { span: 3 }),
        ],
      },
      {
        title: "Medical and other", form: true,
        fields: [
          money("itemized.medical", "1", "Medical and dental costs you paid", { span: 3, when: counts, hint: "Not paid by insurance or an HSA. Leave out premiums taken from your pay before tax, and those you deduct as self-employed. Only the part above 7.5% of your income counts." }),
          money("itemized.gambling_losses", "17a", "Gambling losses", { span: 3, when: counts, hint: "All of them, with records. TaxVault counts 90%, up to your winnings" }),
          money("itemized.ca_job_expenses", "", "Job costs your employer did not pay back", { span: 6, when: (_, facts) => inCalifornia(facts), hint: "Deductible for California only" }),
        ],
      },
    ],
  },
  {
    id: "care", title: "Child and dependent care", group: "Deductions and credits", situation: "care",
    intro: "Care that let you, and your spouse if married, work or look for work.",
    blocks: [
      {
        title: "Who you paid",
        fields: [rows("care.providers", "Add a provider", [
          text("name", "Provider's name", { span: 4 }), money("amount", "1e", "Amount paid in 2026", { hint: "Also by your employer" }),
          text("address", "Street address", { span: 6 }), text("city", "City", { span: 3 }), select("state", "State", STATES, { span: 1 }), text("zip", "ZIP code", { span: 2 }),
          yesNo("household_employee", "Was this person your household employee, such as a nanny?"),
          yesNo("related", "Is this provider a close relative, or a center that breaks the rules?", { hint: "Answer yes for your spouse, the child's other parent, your dependent or your own child under 19. Also for a center that is paid to look after more than six people and does not follow all state and local rules, such as a license. What you pay them does not count." }),
        ])],
      },
      { title: "Who was cared for", intro: "Children under 13, or someone who could not care for themselves. Leave out school from kindergarten up, summer school, tutoring and overnight camp. For a child who turned 13 in 2026, enter only care before the birthday. A second child who qualifies raises the limit even without costs, and TaxVault adds that child for you.", fields: [rows("care.people", "Add a person", [{ type: "dependent", key: "dependent", label: "Person", span: 3 }, money("expenses", "2d", "Cost of their care", { span: 3, hint: "All of it, also what your employer or a dependent care account paid" })])] },
      {
        title: "Other questions", form: true,
        fields: [
          money("care.spouse_earned", "19", "Your spouse's earnings in 2026", { span: 6, when: (_, facts) => needsSpouseEarnings(facts) && (facts.w2 ?? []).some((w2) => Number(w2.box10) > 0), hint: "Care money from your employer is tax-free only up to the lower of your two earnings. Type 0 if there were none." }),
          count("care.your_student_months", "Months you were a full-time student or disabled", 12, { span: 3, hint: "0 if none. Full-time study counts from 5 months in the year" }),
          count("care.spouse_student_months", "Months your spouse was a full-time student or disabled", 12, { span: 3, hint: "0 if none. Full-time study counts from 5 months in the year", when: (_, facts) => isJoint(facts) || needsSpouseEarnings(facts) }),
          count("care.your_low_months", "In how many of those months did you earn little or nothing?", 12, { span: 3, when: raised("care.your_low_months", "care.low.you"), hint: "Little means less than $250, or less than $500 when two or more people who qualify were cared for" }),
          count("care.spouse_low_months", "In how many of those months did your spouse earn little or nothing?", 12, { span: 3, when: raised("care.spouse_low_months", "care.low.spouse"), hint: "Little means less than $250, or less than $500 when two or more people who qualify were cared for" }),
          money("care.your_student_earnings", "", "What you earned in those low months together", { span: 3, when: raised("care.your_student_earnings", "care.during.you"), hint: "Type 0 if you earned nothing then" }),
          money("care.spouse_student_earnings", "", "What your spouse earned in those low months together", { span: 3, when: raised("care.spouse_student_earnings", "care.during.spouse"), hint: "Type 0 if your spouse earned nothing then" }),
          count("care.both_student_months", "Months when that was true for both of you", 12, { span: 6, when: raised("care.both_student_months", "care.months.both"), hint: "Both a student or disabled, with little or no earnings. 0 if they were different months" }),
        ],
        after: [
          yesNo("care.your_disability", "Were you unable to care for yourself in those months?", { when: raised("care.your_disability", "care.disability.you"), hint: "Answer no if you were a student. Study counts only with 5 or more months of it in 2026." }),
          yesNo("care.spouse_disability", "Was your spouse unable to care for himself or herself in those months?", { when: raised("care.spouse_disability", "care.disability.spouse"), hint: "Answer no if your spouse was a student. Study counts only with 5 or more months of it in 2026." }),
          yesNo("filing.paid_over_half_of_home", "Did you pay more than half the cost of keeping up the home where you lived with this person?", { when: (_, facts) => separate(facts) && livedApart(facts), hint: "Then you count as unmarried for care costs. Look at head of household too." }),
          yesNo("care.paid_last_year_expenses", "Did you pay in 2026 for care given in 2025?"),
        ],
      },
    ],
  },
  { id: "education", title: "College costs", group: "Deductions and credits", situation: "education", list: "education", intro: "One entry for each school a student went to. TaxVault adds up the schools of one student and picks the credit that applies." },
  { id: "marketplace", title: "Marketplace insurance", group: "Deductions and credits", situation: "marketplace", list: "marketplace", intro: "Health plans from HealthCare.gov or a state marketplace. For 2026, all extra advance credit has to be paid back." },
  {
    id: "payments", title: "Tax you already paid", group: "Deductions and credits", always: true,
    intro: "Withholding on your papers is already counted. This page is for everything else, and for the underpayment penalty check.",
    blocks: [
      { title: "Estimated payments for 2026", fields: [rows("payments.estimated", "Add a payment", [date("date", "Date paid", { span: 3 }), money("amount", "", "Amount", { span: 3 })])] },
      { title: "Other payments", form: true, fields: [money("payments.prior_overpayment", "", "2025 refund applied to 2026", { span: 3 }), money("payments.extension", "", "Paid with an extension request", { span: 3 })] },
      {
        title: "From your 2025 return", intro: "Needed only if you owe $1,000 or more, or paid some of the tax late. They decide whether an underpayment penalty can apply. Enter 0 if you had no tax. If you married since then and file jointly, add both 2025 returns. If you divorced, take your share of the joint one.", form: true,
        fields: [money("payments.prior_year_tax", "24", "Total tax", { span: 3, hint: "2025 Form 1040 or 1040-NR, line 24" }), money("payments.prior_year_agi", "11a", "Adjusted gross income", { span: 3, negative: true, hint: "2025 Form 1040 or 1040-NR, line 11a" })],
        after: [
          yesNo("payments.joint_last_year", "Did the two of you file a joint return for 2025?", { when: (item, facts, result) => isJoint(facts) && raised("payments.joint_last_year", "payments.joint_last_year")(item, facts, result) }),
          yesNo("payments.joint_last_year", "Did you file a joint return for 2025?", { when: (item, facts, result) => !isJoint(facts) && raised("payments.joint_last_year", "payments.joint_last_year")(item, facts, result) }),
        ],
      },
      { title: "If you get a refund", form: true, fields: [money("payments.apply_to_next_year", "36", "Amount to apply to your 2027 tax", { span: 6 })] },
      { title: "Household income for the insurance credit", when: (_, facts) => (facts.marketplace ?? []).length > 0 && (facts.dependents ?? []).length > 0, form: true, fields: [money("payments.household_dependents_income", "2b", "Income of dependents who have to file a return", { span: 6, hint: "Enter 0 if none of them has to file" })] },
    ],
  },
  {
    id: "choices", title: "Choices", group: "Deductions and credits", always: true, intro: "The defaults suit most people. Change one only if you know you want to.",
    blocks: [
      {
        fields: [
          pick("choices.deduction", "Deduction", [["best", "Whichever leaves me better off"], ["standard", "Always the standard deduction"], ["itemize", "Always itemize", "Sometimes useful for a lower state tax"]], { fallback: "best" }),
          check("choices.skip_foreign_tax_credit", "Do not claim the foreign tax credit", { when: isResident }),
          yesNo("choices.foreign_income_on_forms", "Was all of your foreign income interest and dividends that your Forms 1099 show?", { when: (item, facts, result) => isResident(item, facts, result) && raised("choices.foreign_income_on_forms", "choices.foreign_income_on_forms")(item, facts, result), hint: "Count foreign income without any foreign tax too, such as interest from a bank abroad that sends no Form 1099. If the answer is no, the foreign tax credit needs Form 1116, even when it is small." }),
          check("choices.skip_eic", "Do not claim the earned income credit", { when: isResident }),
          yesNo("choices.credit_denied", "Did the IRS ever deny or reduce an earned income credit, a credit for children or an American Opportunity Credit that you claimed?", { when: raised("choices.credit_denied", "credits.denied"), hint: "Answer no if it was only a math error, or if you got the credit back with Form 8862 since then." }),
          check("choices.decline_public_benefit", "Do not pay out refundable credits to me", { when: isResident, hint: "Schedule 3-A lets you decline the part of refundable credits above your tax. Some people decline for immigration reasons. Ask an immigration lawyer first." }),
          check("filing.presidential_fund_you", "Send $3 to the Presidential Election Campaign Fund", { when: isResident, hint: "This does not change your tax." }),
          check("filing.presidential_fund_spouse", "Send $3 for my spouse too", { when: (_, facts) => isJoint(facts) }),
        ],
      },
    ],
  },
  {
    id: "state", title: "State taxes", group: "State", always: true,
    intro: "TaxVault works out a California estimate. For any other state it gives you a sheet of numbers to carry over.",
    blocks: [
      {
        fields: [
          pick("california.status", "California in 2026", [
            ["full_year", "I lived in California all year"], ["part_year", "I moved into or out of California during the year"],
            ["nonresident", "I lived elsewhere and had California income"], ["none", "No California return", "Nobody on this return lived there or had income from there"],
          ], { hint: "California has its own rules about who is a resident. Some foreign students who live there stay residents of their home country. FTB Publication 1031 explains it." }),
        ],
      },
      {
        title: "When you lived in California", when: (_, facts) => facts.california?.status === "part_year", form: true,
        fields: [date("california.resident_from", "Resident from", { span: 2, hint: "01/01/2026 if you already lived there" }), date("california.resident_to", "Resident to", { span: 2, hint: "12/31/2026 if you still did" }), select("california.other_state", "Other state", ELSEWHERE)],
      },
      {
        title: "Where you lived", when: (_, facts) => ["nonresident", "none"].includes(facts.california?.status), form: true,
        fields: [select("california.other_state", "Your state on December 31, 2026", ELSEWHERE, { span: 3 })],
      },
      {
        when: (_, facts) => facts.california?.status === "none" && (facts.businesses ?? []).length > 0,
        fields: [yesNo("california.customers_there", "Did a customer in California use the work of your business in 2026?", { hint: "Count such a customer wherever you did the work. California taxes profit from a service where the customer uses it. A private person who gets the bill in California usually counts. A company counts for the work that it uses there." })],
      },
      {
        title: "Your California part", when: (_, facts) => partYear(facts),
        intro: "Count what you received while living in California, plus income from California work, customers or property while living elsewhere.", form: true,
        fields: [
          money("california.part_wages", "", "Wages"), money("california.part_interest", "", "Interest", { hint: "With interest from bonds of other states, without Treasury interest" }), money("california.part_dividends", "", "Dividends", { hint: "The same goes for dividends that a fund pays out of such interest" }),
          money("california.part_business", "", "Self-employment", { negative: true, hint: "Also the profit from customers in California while you lived elsewhere" }), money("california.part_gains", "", "Gains and losses", { negative: true }), money("california.part_retirement", "", "Retirement income"),
          money("california.part_early", "", "Early withdrawals in the retirement income", { span: 3, when: raised("california.part_early", "california.part_early"), hint: "Before age 59½ and without an exception. California adds 2.5% to them" }),
          money("california.part_hsa", "", "HSA money from payroll", { span: 3, when: hsaAtWork, hint: "Form W-2, box 12, code W. Leave it out of the wages" }),
          money("california.part_other", "", "Other income", { span: 3 }), money("california.part_adjustments", "", "Adjustments for the same period", { span: 3, hint: "Without an IRA, which TaxVault works out itself" }),
        ],
        after: [
          yesNo("california.part_wages_differ", "Your California wages are not the amount in box 16 of your Forms W-2 for California. Are they right?", {
            when: raised("california.part_wages_differ", "california.part_wages_differ"), hint: "They can be, for example when you lived in California and worked for an employer in another state. If they are not, correct them above.",
          }),
        ],
      },
      {
        title: "California questions", when: (_, facts) => inCalifornia(facts),
        fields: [
          yesNo("california.spouse_same", "Is your spouse's California status the same as yours, with the same dates?", { when: (_, facts) => isJoint(facts), hint: "If only one of you lived in California all year, a joint return goes on Form 540NR. TaxVault cannot estimate that one." }),
          yesNo("california.renter", "Did you pay rent for at least half of 2026 on your main home in California?", { when: (_, facts) => livesInCalifornia(facts), hint: "Answer no if you lived for more than half the year with someone who can claim you as a dependent." }),
          count("california.renter_months", "Full months in 2026 when you were a California resident and rented there", 12, { span: 6, when: (_, facts) => facts.california?.status === "part_year" && facts.california?.renter === "yes" }),
          yesNo("california.renter_exempt_home", "Was that home free of property tax, or did you or your spouse get the homeowner's exemption in 2026?", { when: raised("california.renter_exempt_home", "california.renter_home"), hint: "College dormitories, church housing and most government buildings pay no property tax." }),
          yesNo("california.health_coverage_all_year", "Did everyone on the return have qualifying health coverage in every month of 2026 that they lived in California?", { when: (_, facts) => livesInCalifornia(facts), hint: "The law calls it minimum essential coverage. Plans from an employer or Covered California, Medi-Cal and Medicare usually count. A policy that only pays a fixed amount for days in a hospital, or only covers teeth or eyes, does not. If you are not sure, ask the insurer before you answer." }),
          yesNo("california.bought_without_tax", "Did you buy anything for use in California without paying its sales tax?", { hint: "For example, from a seller in another country or a small seller in another state. Large online stores add the tax themselves." }),
          money("california.use_tax", "91", "Use tax", { span: 6, when: (_, facts) => facts.california?.bought_without_tax === "yes", hint: "The Form 540 instructions have a table by income for small purchases. For larger ones, use your local sales tax rate." }),
          money("california.foreign_income", "", "Your 2026 income from outside the United States", {
            span: 6, when: isNonresident,
            hint: (_, facts) => `All of it, also from before you moved to California.${facts.nonresident?.worked_abroad === "yes" ? " Include the pay for work abroad that you entered under Nonresident details. It counts only once." : ""} Form 1040-NR leaves it out. California may not tax it, but it raises your rate. Type 0 if there was none.`,
          }),
          money("california.hsa_earnings", "", "Interest, dividends and gains earned inside an HSA", { span: 6, when: (_, facts) => (facts.hsa ?? []).length > 0 || hsaAtWork(_, facts), hint: "California taxes them each year. Enter 0 if there were none." }),
        ],
      },
      {
        title: "California payments", when: (_, facts) => inCalifornia(facts),
        fields: [
          rows("california.estimated", "Add a payment", [date("date", "Date paid", { span: 3 }), money("amount", "", "Amount", { span: 3 })]),
          money("california.prior_overpayment", "", "2025 California refund applied to 2026", { span: 3 }), money("california.extension", "", "Paid with Form FTB 3519", { span: 3 }),
          money("california.withheld_592b", "", "California tax withheld on Forms 592-B and 593", { span: 3, hint: "Add a copy of each form to the state return" }),
          money("california.other_withheld", "", "California tax withheld on other papers", { span: 3, hint: "On a Form 1099 or W-2G. Leave out Forms W-2 and 1099-R, which TaxVault adds" }),
        ],
      },
    ],
  },
  { id: "review", title: "Review", group: "Finish", custom: true, intro: "Answer what is left, compare each entry with its paper, then read the return." },
  { id: "return", title: "Your return, line by line", group: "Finish", custom: true, intro: "Open any line to see how it was worked out and where the numbers came from." },
  { id: "file", title: "File", group: "Finish", custom: true, intro: "TaxVault does not send anything to the IRS. You file the finished return yourself." },
  { id: "privacy", title: "Your privacy", group: "Finish", custom: true, intro: "What stays on your device, how you can check it, and what TaxVault cannot promise." },
  { id: "about", title: "About TaxVault", group: "Finish", custom: true, intro: "What it covers, what it does not, and where the rules come from." },
];

export const section = (id) => SECTIONS.find((entry) => entry.id === id) ?? SECTIONS[0];

/** What an entry is called: its own name, or its number while it has none. */
export const entryName = (list, item, index) => list.title(item)?.trim() || `${list.one[0].toUpperCase()}${list.one.slice(1)} ${/^Form/.test(list.one) ? "number " : ""}${index + 1}`;

/** The title of a page inside a sentence: "self-employment", but "Form 1042-S". */
export function titleInText(id) {
  const { title } = section(id);
  return /^(Form|Social Security)\b/.test(title) ? title : title[0].toLowerCase() + title.slice(1);
}

/** Which screen a finding belongs to. A few questions stand on another page than the rest of their section. */
const HOME = { filing: "people", dependents: "people", screening: "situations", credits: "choices", california: "state" };
const ELSEWHERE_ON = {
  "digital.question": "situations", "dividend.#.california_half": "dividends", "documents.complete": "review", "f8843.steps": "residency", "oi.days": "residency", "residency.spouse_work_authorized": "people",
};
export const screenFor = (issueSection, code) => ELSEWHERE_ON[code.replace(/\.\d+(?=\.|$)/g, ".#")] ?? HOME[issueSection] ?? issueSection;

/**
 * Sections the person opened or that go with the kind of return, plus any that hold entries or
 * need an answer, so nothing entered and nothing asked for is ever hidden.
 */
export function isOpen(entry, facts, result) {
  if (entry.open) return entry.open(facts, result);
  if (entry.shown?.(facts, result)) return true;
  if (!entry.situation && !entry.shown) return true;
  if (facts.situations?.[entry.situation]) return true;
  if (result?.issues?.some((issue) => ["fix", "unsupported"].includes(issue.level) && screenFor(issue.section, issue.code) === entry.id)) return true;
  const list = LISTS[entry.list];
  if (list) return (facts[list.path] ?? []).length > 0 || (entry.id === "sales" && facts.carryover?.had_losses === "yes") || (entry.id === "other_income" && Boolean(facts.personal_1099k));
  const held = facts[entry.id];
  return Boolean(held) && Object.values(held).some((value) => (Array.isArray(value) ? value.length : value !== "" && value !== null));
}

/** The first page of the interview. Each one opens a section. The name of the paper follows. */
export const SITUATIONS = [
  ["job", "Worked at a job", "Form W-2", "February 1"],
  ["business", "Did contract, freelance or gig work", "Form 1099-NEC", "February 1"],
  ["interest", "Earned interest", "Form 1099-INT", "February 1"],
  ["dividends", "Received dividends", "Form 1099-DIV", "February 1"],
  ["sales", "Sold stocks, funds or digital assets, or had investment losses left over from 2025", "Form 1099-B or 1099-DA", "February 16"],
  ["digital_income", "Earned tokens from rewards, staking or mining", "", ""],
  ["government", "Got unemployment, family leave or a state tax refund", "Form 1099-G", "February 1"],
  ["benefits", "Received Social Security", "Form SSA-1099", "February 1"],
  ["retirement", "Received a pension or annuity, or took money from an IRA, 401(k) or other retirement plan, or moved it", "Form 1099-R", "February 1"],
  ["form_1042s", "Got a Form 1042-S, for a scholarship, treaty-exempt pay or investments", "Form 1042-S", "March 15"],
  ["other_income", "Won a prize, gambled, got a scholarship for living costs, sold used things online or had other income", "", ""],
  ["hsa", "Had a health savings account (HSA)", "Form 1099-SA", "February 1"],
  ["adjustments", "Paid student loan interest, put money in an IRA or ABLE account, or taught school", "Form 1098-E", "February 1"],
  ["car_loan", "Paid interest on a loan for a new car", "Form 1098-VLI", "February 1"],
  ["itemized", "Paid a mortgage or property tax, gave to charity, or had large medical bills", "Form 1098", "February 1"],
  ["care", "Paid for child or dependent care", "", ""],
  ["education", "Paid for college", "Form 1098-T", "February 1"],
  ["marketplace", "Bought insurance on a health marketplace", "Form 1095-A", "February 1"],
  ["payments", "Paid estimated tax", "", ""],
];

/** The headings on that page. */
export const SITUATION_GROUPS = [
  ["Money that came in", ["job", "business", "interest", "dividends", "sales", "digital_income", "government", "benefits", "retirement", "form_1042s", "other_income"]],
  ["Money you paid or set aside", ["hsa", "adjustments", "car_loan", "itemized", "care", "education", "marketplace", "payments"]],
];
export const SCREENING_GROUPS = [
  ["Property and businesses", ["rental", "k1", "farm", "farm_cooperative", "business_credit", "home_sale", "casualty", "energy_or_vehicle_credit"]],
  ["Work and pay", ["stock_options", "foreign_income", "household_employee", "clergy", "unusual_pay"]],
  ["Family", ["alimony", "adoption", "registered_domestic_partner", "trust_or_estate"]],
  ["Investments and accounts", ["foreign_trust", "opportunity_fund", "unusual_investment", "unusual_account"]],
  ["Debts, earlier years and everything else", ["canceled_debt", "earlier_year", "other_complex"]],
];

/** What TaxVault cannot prepare. Marking one stops the return. */
export const SCREENING = [
  ["rental", "Rent from a home, land, equipment or anything else, or royalties"],
  ["k1", "A Schedule K-1 from a partnership, S corporation, trust or estate"],
  ["farm", "Farm income"],
  ["farm_cooperative", "A business that sells or buys through a farm cooperative and shares in its profit", "For example when it buys seed, fertilizer or fuel there. A cooperative of fruit, plant or flower growers counts too. If your Form 1099-PATR has nothing in boxes 7 and 13, do not mark this"],
  ["home_sale", "Sale of a home or other real estate", "Also interest from someone who bought your home and pays you directly, even if you sold it years ago"],
  ["stock_options", "Incentive stock options, or employer stock with special rules (Forms 3921 and 3922)"],
  ["alimony", "Alimony under an agreement from before 2019"],
  ["foreign_income", "Work outside the United States, or foreign tax beyond what your Forms 1099 show"],
  ["household_employee", "Wages you paid a nanny, housekeeper or other household employee"],
  ["clergy", "Pay as a member of the clergy, or from a church that does not pay Social Security tax"],
  ["trust_or_estate", "A return for a trust, an estate or someone who died, other than your spouse on a joint return"],
  ["casualty", "A loss from a disaster or theft"],
  ["adoption", "Adoption costs"],
  ["energy_or_vehicle_credit", "A credit for solar power at home, an electric car or a charger", "For 2026 that is only a solar credit carried over from 2025, an electric car you ordered by September 30, 2025 and got in 2026, or a charger installed by June 30, 2026. Solar panels, heat pumps, insulation and cars bought in 2026 bring no credit, so do not mark this for them"],
  ["business_credit", "A tax credit for a business, or the deduction for an energy-efficient commercial building", "For example a credit for the health insurance, the retirement plan or the paid family leave of your workers, for the tax on their tips, for making your business accessible to disabled people, or one that you bought (Form 3800). The deduction (Form 7205) can also go to the designer of a public building. Do not mark this for the business income deduction, which TaxVault figures for you"],
  ["registered_domestic_partner", "A registered domestic partnership"],
  ["foreign_trust", "Money from, or put into, a foreign trust, or a share of 10% or more in a company outside the United States", "For citizens and residents, also shares, bonds or loans abroad that are not in an account, if everything you own abroad was worth more than $50,000 on December 31, 2026, or $75,000 on any day. On a joint return, that is $100,000 and $150,000"],
  ["opportunity_fund", "An investment in a qualified opportunity fund, even if you did not sell it", "The gain you put off is taxed for 2026"],
  ["unusual_investment", "A less common investment", "Futures, index options or other contracts on Form 6781, a short sale, an installment sale, a like-kind exchange, qualified small business stock, or a Form 2439 from a fund"],
  ["unusual_pay", "Less common pay", "Tips you did not report to your employer, wages your employer called contract pay (Form 8919), combat pay, pay from a foreign embassy or an international organization, Medicaid waiver payments, pay for work in prison, Olympic or Paralympic prize money, railroad pay or retirement, nonqualified deferred pay, or a U.S. job you commuted to from a home in Canada or Mexico"],
  ["unusual_account", "Money from a less common account", "A 529 plan or ABLE account, if any of it was not spent on school or disability costs. A long-term care policy (Form 1099-LTC), an Archer or Medicare Advantage MSA, a Trump account, or IRA money moved into an HSA"],
  ["earlier_year", "Something left over from an earlier year", "A net operating loss, a passive loss or a credit, a school refund for costs you claimed a credit for, or more than $3,000 you paid back that was taxed in an earlier year. Also a health savings account that got the full 2025 amount because of your plan on December 1, 2025, or money from an IRA, if you lost that plan in 2026, even if the account is closed"],
  ["canceled_debt", "A debt that was canceled or forgiven", "A student loan, a credit card, a mortgage or a car loan. For 2026, most forgiven student loans are income again"],
  ["other_complex", "Something else", "Bankruptcy, a pension from outside the United States, income from Puerto Rico or another territory, estimated tax paid together with a spouse you have since divorced, a tax year that does not end on December 31, or an amended return"],
];
