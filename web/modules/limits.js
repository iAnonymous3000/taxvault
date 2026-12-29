// What TaxVault does not do, for the About page. The first group of stops is the list of situations
// that people mark themselves, so it is not repeated here. A test compares these lists with every
// stop in the engine.

/** Each of these ends the return. TaxVault says so and makes no packet to file. */
export const STOPS = [
  ["Income", [
    "Foreign accounts and assets above the Form 8938 limit, and funds based outside the United States above a small amount (Form 8621)",
    "Your own sales of collectibles held for more than a year, and gain from qualified small business stock in box 2c of Form 1099-DIV",
    "Sales with adjustment codes other than B, D, E, L, M, T and W",
    "Allocated tips in box 8 of a Form W-2, and a Form W-2 marked statutory employee",
    "A rare code in box 12 of a Form W-2: A, B, H, K, M, N, Q, R, T, Z, GG, HH or II. Examples are combat pay (Q) and adoption benefits (T).",
    "Unemployment or Social Security that you paid back, when it was more than you got in 2026",
    "Forms 1042-S with income codes other than the common ones for scholarships, treaty pay, dividends and interest, and payouts beyond the cost of the shares (code 37)",
    "A Form W-2 or 1099-R that never comes (Form 4852)",
  ]],
  ["Businesses", [
    "Goods for sale, income counted before it is paid, and depreciation or equipment over $2,500 (Form 4562)",
    "More than $5,000 spent on a business before it opened in 2026 (Form 4562-B)",
    "The price of a business, a customer list or a franchise (Forms 4562-B and 8594)",
    "The business income deduction above $201,750 of taxable income ($403,500 on a joint return)",
    "Losses from a business you did not take part in, losses of money you did not have at risk, and very large losses",
    "Several businesses with one health plan, or a business owner who deducts the premiums of a Marketplace plan with a premium credit or advance payments",
  ]],
  ["Retirement and savings", [
    "After-tax money in a traditional IRA, backdoor Roth contributions and Roth conversions (Form 8606)",
    "Forms 1099-R with a code in box 7a other than 1, 2, 3, 4, 7, B, D, G, H, L, M, Q and Y. For example J and T for a Roth IRA, or 8 and P for money put in by mistake.",
    "Money taken early from an annuity that you bought yourself",
    "Money from a workplace plan that you put into a Roth IRA yourself within 60 days",
    "Too much money put into an HSA or an IRA, until it is taken out, and too much in some plans at work. In an ordinary 401(k) the extra is taxed, and the return goes on.",
    "Two HSAs of a married couple when the family health plan lasted only part of the year",
    "More than $2,500 from employers in a Trump account",
    "A gift to a charity straight from an IRA in a year for which the same person puts money into a traditional IRA",
  ]],
  ["Deductions and credits", [
    "A foreign tax credit above $300 ($600 on a joint return), or with foreign income that no Form 1099 shows (Form 1116), unless you give it up",
    "Gifts of goods over $500 (Form 8283), gifts over 20% of income, and mortgages over the limit",
    "A credit that the IRS reduced or denied before (Form 8862)",
    "A joint return for only one of the years 2025 and 2026, when the 2025 tax was lower and $1,000 or more of the 2026 tax was not withheld (Form 2210)",
    "A student with more than two schools in the year",
    "Marketplace policies shared with another household, in Alaska or Hawaii, or with different benchmark premiums for one month. The same goes for the policy of someone who is claimed as a dependent, and for a policy together with a health arrangement at work (code FF).",
    "Care for a disabled spouse, and a nanny or sitter who was your employee",
  ]],
  ["People", [
    "Dual-status years, and people who gave up citizenship or a long-held green card",
    "The family of a student, teacher or trainee (such as F-2 and J-2), people in A or G status, and people who broke the rules of a status in F, J, M or Q",
    "On Form 1040-NR: dependents, child care, retirement income, Social Security, gambling, prizes, most other income, a Marketplace plan, a qualifying surviving spouse, two different treaty rates, and treaty claims for investment gains or interest",
    "On a joint return with a nonresident spouse: that spouse's self-employment, and the net investment income tax",
    "Children and students taxed at a parent's rate (Form 8615)",
    "Community income that has to be split with a spouse, or with a former spouse after a divorce in 2026 (Form 8958)",
    "Dependents whom someone else may claim too, until that is settled, and dependents who are not citizens or residents",
  ]],
];

/** These do not end the return. The person can pay more than the law asks. */
export const LEFT_OUT = [
  "Actual home office or car costs. TaxVault uses the simplified home office method and the standard mileage rate.",
  "Contributions of a business owner to a solo 401(k) or a SIMPLE plan, and the higher share of meal costs for truck drivers",
  "A business that both spouses run together. You can split it yourself and enter one part for each. For costs from before it opened, $5,000 is the limit for both parts together.",
  "The new deductions for tips and overtime when they are on a Form 1099",
  "Rare business deductions, such as depletion and the costs of energy-efficient buildings",
  "Exemptions from self-employment tax for the fees of a notary public, for some religious groups and under agreements with other countries, and the optional methods on Schedule SE",
  "Bond premium, and interest you paid to the seller of a bond. Both stay in your taxable interest.",
  "The line on Schedule B for interest and dividends that belong partly to someone else. You enter only your part.",
  "Savings bond interest spent on college (Form 8815)",
  "Up to $3,000 of health premiums for retired police officers, firefighters and other public safety officers",
  "The lump-sum election for Social Security paid for earlier years",
  "The earned income credit on a separate return that rests on a written separation agreement. TaxVault only covers 6 months apart.",
  "The premium credit on a separate return for victims of domestic abuse or abandonment",
  "The extra deduction on a separate return for a spouse who is 65 or older or blind, had no income and files no return",
  "A parent whom several people support together, none of them with more than half (Form 2120)",
  "On Schedule A: foreign tax, interest on money borrowed to invest, classroom costs above $350, work costs of disabled people and other rare deductions",
  "On Schedule 1: travel of reservists and performing artists, moving costs of the armed forces, and legal fees in discrimination cases",
  "Credits for elderly or disabled people, for mortgage credit certificates, for fuel, and for businesses (Schedule R, Forms 8396, 4136 and 3800)",
  "Care from 2025 that you paid for in 2026",
  "The other way to figure the premium credit for the year you married",
  "State tax and costs that lower the net investment income tax",
  "A child's interest and dividends on a parent's return (Form 8814). The child can file instead.",
  "A refund split between accounts (Form 8888), or sent to another address abroad. It goes to one account, or to the address on the return.",
  "On Form 1040-NR: a treaty rate below 30% for digital asset rewards",
  "A treaty exemption for pay on a Form W-2 when the first person on the return is a citizen or holds a green card. If your spouse is on a visa and may have one, enter your spouse first.",
];

/** The made-up returns that the IRS publishes for testing tax software. docs/validation.md has all of them. */
export const IRS_RETURNS = {
  agrees: "1 agrees in every amount: a job and two children, with the earned income credit.",
  differs: "1 differs: a job and a design business. The IRS comes to a refund of $8,097, and TaxVault to $3,071 to pay. TaxVault leaves out a credit for businesses and the deduction for energy-efficient buildings, and the IRS leaves out the deduction for business income. If that business started in 2026, which the IRS leaves open, TaxVault stops instead.",
  prepared: "1 can be prepared, but the IRS prints no results to compare: a job, and a refund split between two accounts.",
  stops: "9 stop, because TaxVault does not cover something on them: a household employee, a statutory employee, a farm, rent, a Schedule K-1, a loss from a disaster, a credit that was denied before, or a year with two residency statuses.",
};

export const STATES_COVERED = [
  "California: a worksheet only, on the lines of the 2025 forms. The state's main forms for 2026 are not final yet. It leaves out the California earned income, young child, child care and other-state tax credits, the credits for joint custody, a dependent parent and seniors who were head of household, moving costs, the exclusion for military retirement pay, and the state minimum tax. It leaves out the split of a business between states (Schedule R). It stops for a couple who did not both live in California on the same dates, for months without qualifying health coverage, for a mortgage over the state's limit, and when that minimum tax may apply.",
  "Every other state: no calculation. You get a sheet of numbers to carry over.",
];
