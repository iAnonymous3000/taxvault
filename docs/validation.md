# How the results were checked

Checked on December 28, 2026, against the IRS and California documents published by that day.

**No tax professional has reviewed TaxVault, and no person has confirmed these results.** Every check below was automated, also the returns that were worked line by line from the official documents and the reviews of whole situations. The programs and the returns are in this repository, so you can repeat them.

## Results

| Check | Size | Result |
| --- | --- | --- |
| Federal tax on Form 1040 against [Tax-Calculator](https://github.com/PSLmodels/Tax-Calculator) 6.9.1 | 14,953 of 17,000 random households | 14,951 within $15. The other two are explained below |
| Federal income tax against [PolicyEngine US](https://github.com/PolicyEngine/policyengine-us) 2.276.19, without the premium tax credit | 1,718 of 2,150 random households | All within $16 |
| California income tax before refundable credits against PolicyEngine US | 1,876 of the same households | All within $10 |
| Premium tax credit, worked out from the income and the share to pay in PolicyEngine US | 284 of the same households | All within $12 |
| Form 1040-NR against Tax-Calculator with the rules for nonresidents | 5,355 of 6,000 random returns | All within $15 |
| Returns worked line by line from the official forms, outside the program | 9 returns, 185 lines | 182 lines show the same amount. The other 3 stay blank, as the forms say |
| Ordinary situations, almost all from separate reviews, with the right result worked out from the official documents | 138 returns | All met what is stored for them, after the corrections described below. That is a federal amount for 106, and the reason why TaxVault stops for the other 32. One also tests a California amount |
| The amounts, rates and payment dates that the calculation uses | 366 figures | Typed a second time from the official documents by automated readers who had not seen the first list. The two lists are equal. A test finds amounts and rates that stand in the calculation code instead. Ages and numbers of months are in the code, and not on the lists |
| The federal, earned income credit and California tables | 4,468 rows | Every row matches the published rates |
| Filled IRS forms | 100 returns | Every number, name and text was read back from the PDF, inside its own box |
| Empty boxes | Every box on all 30 forms | Filled by one of the 100 returns, or listed in [empty-boxes.md](empty-boxes.md) with what keeps it empty |
| Checkboxes, names and dates on the forms | All 30 forms | Read page by page next to the IRS instructions |
| Stops | Every stop in the program | Named on the About page. A test compares the two |

The first five rows come from runs of an earlier version, before the corrections described in [The audit after the reviews](#the-audit-after-the-reviews). The models have not been run since. That section says how the later versions were compared with the earlier one.

The IRS makes most people use a tax table printed in $50 rows. The models use the exact rate instead, so a gap of up to about $12 is normal.

These checks look at the questions, with 66 test returns that together show every question:

| Check | Result |
| --- | --- |
| Blank answers | Taking out an answer or a main amount raises a question. `tests/unit/blanks.test.mjs` lists the few exceptions, with the reason |
| Dead ends | After any choice is changed, nothing is asked for without a question on screen |
| Ignored answers | Every answer changes the result, a form or the next questions, except the few labels listed in `tests/unit/matters.test.mjs` |
| Old answers | An answer that has left the screen, for example after a change of filing status, no longer counts |
| Order | It does not matter which spouse is named first, or in which order papers are entered |
| From an empty page | Someone who answers only what is on screen ends up with the same return. The browser tests type every one of the 66 returns into the app |
| The whole journey, from the first question to the packet | Passes in Chromium at desktop and phone size, Firefox at desktop size and Safari's engine at iPhone size, with no request leaving the computer |

## What the models did not compare

- **Returns that TaxVault stops on.** That is 2,047 of the 17,000 households, 274 of the 2,150, and 645 of the 6,000 returns on Form 1040-NR. All of the first group and most of the last have the business income deduction with a taxable income above the limit of Form 8995. In the second group the most frequent reason is an IRA contribution that cannot be deducted in full.
- **The federal tax of 158 households that repay a part of the premium tax credit.** PolicyEngine US does not add the repayment to the tax.
- **The premium tax credit of 253 more households with Marketplace insurance.** Their income is outside 100% to 400% of the poverty line, or they get no credit and have nothing to repay.
- **What no random return has:** digital assets, an exemption that a treaty gives, or a California return for part of the year. Everyone on Form 1040-NR comes from India or France.

18,419 of the 22,184 compared returns use a form that is still a draft. A match says that the amounts agree, and not that the return can be filed.

Returns worked line by line cover some of the rest: reward tokens in return I, two treaties in A and B, repaid premium tax credits in C and D, and a move to California in F. The [scenarios](../validation/hand/scenarios.md) describe them. Of the ordinary situations, 29 have a treaty claim, and one is a citizen with reward tokens and a sale of bitcoin.

## What the separate reviews found

Six automated reviewers worked in five rounds. They invented people, worked out their returns from the official documents, and then answered TaxVault's questions the way such a person would. The calculation was right almost everywhere. What went wrong were questions: a missing one, or a sentence that led an honest person to the wrong answer. Examples are a spouse who died during the year, a child born in September, a care account that paid for everything, and a student in the sixth year who needs Form 1040 and not Form 1040-NR.

All of these are corrected. The returns are in [situations.json](../validation/situations.json) with the right results, and they run with every change.

Later rounds found rarer mistakes than earlier ones, but none of them found nothing. In the last two rounds, most of what was wrong had come in with the corrections of the round before, and most of that was about tax treaties. So one reviewer looked once more at only the corrections of the fifth round. It found four rare mistakes, three of them about treaties.

After those were corrected too, everything on this page was run again. So were the calculators that two of the reviewers had written for themselves, on about 73,000 random returns, and no difference was left unexplained. Those calculators are not in the repository. Expect that some mistakes are left.

## The audit after the reviews

Then a separate audit, also automated, looked for returns that come out wrong without a warning. It worked through 110 invented cases and reported 85 problems. Most were again a missing question or a sentence that led to the wrong answer, for example about a loan from a relative, a loss on shares that were bought back, or customers in California. Some were mistakes in the calculation. The returns that came out wrong are corrected, and [audit.test.mjs](../tests/unit/audit.test.mjs) checks them with every change.

Five remarks were about the release records, the tests and this page. A release now needs signatures, and TaxVault calculates nothing with a table that is unchecked or has a gap. 57 more figures moved from the code to the lists, and seven of the 134 situations of that time got the amount that they did not test before. The numbers of compared returns on this page are given for each output.

Three corrections for people who moved to or from California follow the state's instructions only as the audit quotes them, because the state's website does not let programs read it. They are about payroll money for a health savings account, early retirement withdrawals and the IRA deduction.

The two models were not run again after these corrections. The audit had repeated all runs with the version before them, with the results in the table above. For the version after them, the program from before and the program from after worked out the 25,150 random returns of the runs listed at the end of this page. No federal amount is different. Form 1040-NR has two more checkboxes, both empty on these returns. Two California results differ by $1, because the state's rate schedules round to cents before they round to dollars, and TaxVault had skipped that step. Those random returns do not reach most of the corrected cases, so these rest on the official rules and on tests, and on neither model.

When the 57 figures moved from the code to the lists, no answer changed. The program before that and the program after it gave the same answer, word for word, for 52,996 returns, among them the same 25,150 random ones.

Four more situations came with a later correction, for students and trainees from Luxembourg. The treaty table had left them out, because Publication 4011 prints the paragraph for teachers next to them. The row now comes from Tax Treaty Table 2, and Publication 901 describes the same rule.

## The households that differ

Two final amounts differ. Both come from rounding to whole dollars right at the edge of a rule. The IRS allows rounding, and whoever rounds has to round every amount. TaxVault always does.

- Business income of $999.98 is $1,000 on Form 8995. That is just enough for the new $400 minimum deduction. Tax difference: $27.
- Income of $221,000.21 is $221,000 on Schedule 8812. That is one step less in the phase-out of the child tax credit. Tax difference: $50.

In a third household only the business income deduction differs, for the same reason as in the first one. It has no taxable income, so the tax is the same.

## Changes made to the models

- Tax-Calculator assumes that some people never claim refundable credits. That was turned off.
- PolicyEngine fills in Medicare premiums and sales tax that the household did not enter. That was turned off.
- PolicyEngine still estimates the income at which California starts to reduce exemption credits. The published 2026 amounts were used.
- Neither model knows Form 1040-NR. For that comparison, the standard deduction, the earned income credit, Social Security tax and the net investment income tax were switched off in Tax-Calculator. Students from India kept the standard deduction, because their treaty gives it to them. The flat tax on investment income was worked out separately from the law.

## Returns worked line by line

The models do not cover everything, so nine more returns were worked from the forms and instructions, one line at a time. They cover Form 1040-NR with and without a treaty, the premium tax credit and its repayment, a health savings account, an early withdrawal, two jobs with too much Social Security tax, a move to California, Schedule 3-A and a freelancer. The ninth is a student with contract work, a job, reward tokens and a move between states.

Eight were worked without access to the program. The ninth was worked before the program was run on it, but with knowledge of how the program is built, so it is less independent.

The [scenarios](../validation/hand/scenarios.md) and the [workings](../validation/hand/workings.md) are in the repository, with a source for each rule and a list of judgment calls. They are written so that a person can check them.

## What rests on fewer checks

Neither model covers these. They rest on the nine returns, on the situations from the reviews, on unit tests and on reading the instructions:

- Schedule OI, Form 8843 and tax treaties
- Form 5329, the limits on Form 8889 and excess Social Security tax
- California part-year and nonresident returns
- Schedule 3-A, which is new and still a draft
- The residency tests, the due dates and mailing addresses, and the advice on each page

## What these checks cannot show

- That a rule was read correctly, if TaxVault and the check make the same mistake.
- That the answers you type are true. Compare every entry with its paper.
- What the final versions of five draft forms will say, or the 2026 instructions for Form 8949. The rules for sales follow the 2025 instructions.
- What California's Form 540, Form 540NR and Schedule CA for 2026 will say. The state has drafts, but sends them only by email and asks people not to rely on them, so nobody has compared the worksheet with them. It uses the 2026 rates and tables on the 2025 line numbers.

## Repeat the checks

```sh
npm run check                                        # everything except the two models

cargo build -p taxvault-engine --examples
python3 -m venv .venv                                # with Python 3.13 or 3.14
.venv/bin/pip install -r validation/requirements.txt  # the versions named above
.venv/bin/python validation/compare_taxcalc.py --count 6000 --seed 41
.venv/bin/python validation/compare_taxcalc.py --count 6000 --seed 42
.venv/bin/python validation/compare_taxcalc.py --count 3000 --seed 43
.venv/bin/python validation/compare_taxcalc.py --count 2000 --seed 44
.venv/bin/python validation/compare_policyengine.py --count 1500 --seed 42
.venv/bin/python validation/compare_policyengine.py --count 400 --seed 43
.venv/bin/python validation/compare_policyengine.py --count 250 --seed 44
.venv/bin/python validation/compare_nonresident.py --count 2000 --seed 1
.venv/bin/python validation/compare_nonresident.py --count 2000 --seed 2
.venv/bin/python validation/compare_nonresident.py --count 2000 --seed 3
```

For every output, the scripts print how many returns were compared, how many were left out and why, and how many differ. The first three runs end with exit code 1, because of the three households above. With `--save FILE` a script keeps every return with both results, one on each line.
