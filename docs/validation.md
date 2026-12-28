# How the results were checked

Checked on December 28, 2026, against the IRS and California documents published by that day.

**No tax professional has reviewed TaxVault, and no person has confirmed these results.** Every check below was automated, also the returns that were worked line by line from the official documents and the reviews of whole situations. The programs and the returns are in this repository, so you can repeat them.

## Results

| Check | Size | Result |
| --- | --- | --- |
| Form 1040 against [Tax-Calculator](https://github.com/PSLmodels/Tax-Calculator) 6.9.1 | 14,953 random households | 14,951 within $15 of the final tax. The other two are explained below |
| Deductions, credits and California tax against [PolicyEngine US](https://github.com/PolicyEngine/policyengine-us) 2.276.19 | 1,876 random households | All within $16 on the federal tax and $10 on the California tax |
| Form 1040-NR against Tax-Calculator with the rules for nonresidents | 5,355 random returns | All within $15 |
| Returns worked line by line from the official forms, outside the program | 9 returns, 185 lines | Every line is equal |
| Ordinary situations from separate reviews, with the right result worked out from the official documents | 134 returns | All right, after the corrections described below |
| Every rate, limit and date | 309 figures | Taken from the official documents a second time, without seeing the first list. The two lists are equal |
| The federal, earned income credit and California tables | 4,468 rows | Every row matches the published rates |
| Filled IRS forms | 93 returns | Every number, name and text was read back from the PDF, inside its own box |
| Empty boxes | Every box on all 30 forms | Filled by one of the 93 returns, or listed in [empty-boxes.md](empty-boxes.md) with what keeps it empty |
| Checkboxes, names and dates on the forms | All 30 forms | Read page by page next to the IRS instructions |
| Stops | Every stop in the program | Named on the About page. A test compares the two |

The IRS makes most people use a tax table printed in $50 rows. The models use the exact rate instead, so a gap of up to about $12 is normal.

These checks look at the questions, with 59 test returns that together show every question:

| Check | Result |
| --- | --- |
| Blank answers | Taking out an answer or a main amount raises a question. `tests/unit/blanks.test.mjs` lists the few exceptions, with the reason |
| Dead ends | After any choice is changed, nothing is asked for without a question on screen |
| Ignored answers | Every answer changes the result, a form or the next questions, except the few labels listed in `tests/unit/matters.test.mjs` |
| Old answers | An answer that has left the screen, for example after a change of filing status, no longer counts |
| Order | It does not matter which spouse is named first, or in which order papers are entered |
| From an empty page | Someone who answers only what is on screen ends up with the same return. The browser tests type every one of the 59 returns into the app |
| The whole journey, from the first question to the packet | Passes in Chromium at desktop and phone size, Firefox at desktop size and Safari's engine at iPhone size, with no request leaving the computer |

## What the separate reviews found

Six automated reviewers worked in five rounds. They invented people, worked out their returns from the official documents, and then answered TaxVault's questions the way such a person would. The calculation was right almost everywhere. What went wrong were questions: a missing one, or a sentence that led an honest person to the wrong answer. Examples are a spouse who died during the year, a child born in September, a care account that paid for everything, and a student in the sixth year who needs Form 1040 and not Form 1040-NR.

All of these are corrected. The returns are in [situations.json](../validation/situations.json) with the right results, and they run with every change.

Later rounds found rarer mistakes than earlier ones, but none of them found nothing. In the last two rounds, most of what was wrong had come in with the corrections of the round before, and most of that was about tax treaties. So one reviewer looked once more at only the corrections of the fifth round. It found four rare mistakes, three of them about treaties.

After those were corrected too, everything on this page was run again. So were the calculators that two of the reviewers had written for themselves, on about 73,000 random returns, and no difference was left unexplained. Those calculators are not in the repository. Expect that some mistakes are left.

## The two households that differ

Both come from rounding to whole dollars, which the forms require, right at the edge of a rule.

- Business income of $999.98 is $1,000 on Form 8995. That is just enough for the new $400 minimum deduction. Tax difference: $27.
- Income of $221,000.21 is $221,000 on Schedule 8812. That is one step less in the phase-out of the child tax credit. Tax difference: $50.

## Changes made to the models

- Tax-Calculator assumes that some people never claim refundable credits. That was turned off.
- PolicyEngine fills in Medicare premiums and sales tax that the household did not enter. That was turned off.
- PolicyEngine still estimates the income at which California starts to reduce exemption credits. The published 2026 amounts were used.
- Neither model knows Form 1040-NR. For that comparison, the standard deduction, the earned income credit, Social Security tax and the net investment income tax were switched off in Tax-Calculator. The flat tax on investment income was worked out separately from the law.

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
python3 -m venv .venv
.venv/bin/pip install taxcalc policyengine-us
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

Some households are left out of each count because TaxVault stops on them on purpose, for example when business income is over the limit it supports. The scripts print how many, and why.
