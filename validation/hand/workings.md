# Workings for the nine synthetic returns, tax year 2026

Worked on December 27, 2026. A to H were worked from the documents alone and without access to the
program. I was added later: it was worked before the program was run on it, but with knowledge of how the
program is built, so it is less independent. Every line was then compared with TaxVault: all 185 lines
agree, and so does the SEP limit. `cargo test` repeats the comparison. No tax professional has reviewed
these workings yet.

Page numbers are PDF page numbers of the file named (the cover sheet of a draft counts as page 1).
F is a final file from irs.gov/pub/irs-pdf, D is a draft from irs.gov/pub/irs-dft, and FTB is a file
from ftb.ca.gov.

**Documents used**

- Final 2026: F/f1040, f1040s1, f1040s2, f1040s3, f1040s8, f1040sc, f1040sse, f1040nr, f1040nrn, f5329, f8889, f8959, f8960, f8962, p1040 (Tax Table and EIC Table), p596, i1040sc, i5329, i8889, i8959.
- Draft 2026 (no final 2026 version yet): D/i1040gi, i1040nr, i1040s8, i8962, i8960, i8995, f8995, f1040nra (Schedule A for 1040-NR), f1040s3a (Schedule 3-A).
- Older, used for method only: F/p519 (2025), F/p901 (9-2024), FTB 2025 Form 540NR, Schedule CA (540NR) and booklet.
- 2026 indexed amounts: Rev. Proc. 2025-32, Notice 2025-67, the FTB indexing memorandum of September 3, 2026 (called "memo" below), and the FTB 2026 tax rate schedules.
- SEP limit in H: Pub. 560, 2026 draft, https://www.irs.gov/pub/irs-dft/p560--dft.pdf

**Rounding**: cents are added first and only the total is rounded, 50 cents and up goes to the next dollar (D/i1040gi p. 27).
**Tax method**: Tax Table under $100,000, Tax Computation Worksheet from $100,000 (D/i1040gi p. 40; F/p1040 p. 14).

---

## A. Student from India, Form 1040-NR

Status: F-1 since August 2023, so 2026 is the 4th calendar year. A student is exempt from the day count for up to 5 calendar years, so nonresident (D/i1040nr p. 14; F/p519 p. 7).

| Line | Amount | Rule and source |
|---|---:|---|
| 1z | 68,400 | W-2 box 1, 68,400.40 rounded |
| Bank interest 212 | not reported | U.S. bank interest not connected with a trade or business is exempt and is left off line 2b (D/i1040nr pp. 21, 49) |
| 11a | 68,400 | No Schedule 1 items |
| 12a | 16,100 | Standard deduction allowed under Article 21(2) (D/i1040nr p. 23; F/p519 p. 39); amount for single (D/i1040gi p. 7). Itemizing would give only about 4,105 |
| 12b | 300 | Cash gifts for non-itemizers, cap 1,000 (D/i1040nr p. 23; D/i1040gi p. 38) |
| 15 | 52,000 | 68,400 - 16,400 |
| 16 | 6,158 | Tax Table, 52,000 to 52,050, single (F/p1040 p. 8) |

Schedule NEC (F/f1040nrn; D/i1040nr pp. 48 to 50):

- Line 1a, column (d) at 25%: 1,310 x 25% = 327.50, rounded to 328. Qualified status does not matter here.
- Lines 16 to 18: present 360 days, which is 183 or more, so U.S.-source net gain is taxed at 30% (F/p519 p. 32). Tax home is in the United States, so both sales are U.S. source (F/p519 p. 20). Most treaties exempt such gains, but Article 13 of the India treaty leaves them to U.S. law (irs.gov/pub/irs-trty/india.pdf). Gain 1,300 less bitcoin loss 650 = 650. Column (c): 650 x 30% = 195.
- Line 15: 328 + 195 = **523**, to line 23a.

24c = 6,158 + 523 = **6,681**. Line 33 = 7,912. Line 35a = **1,231** refund.

## B. Student from Germany, Form 1040-NR

| Line | Amount | Rule and source |
|---|---:|---|
| 1a | 32,250 | 41,250 - 9,000. Exempt pay left in box 1 is taken off line 1a (D/i1040nr p. 20, Example 2) |
| 1k | 9,000 | Schedule OI item L. Article 20(4), up to 9,000 a year, stay of not more than 4 years (F/p901 p. 33) |
| 1z | 32,250 | Lines 1a through 1h only; 1k is not added (F/f1040nr p. 1) |
| 11a | 32,250 | |
| Sch. A 1b | 1,905 | Smaller of tax withheld and 40,400 (D/i1040nr pp. 42, 43). See judgment call 1 |
| Sch. A 6 | 339 | Worksheet: 500 - 0.5% x 32,250 (161.25, rounded to 161) (D/i1040nr p. 45) |
| Sch. A 9 = 12a | 2,244 | 1,905 + 339. Income is far below the itemized deduction limit |
| 15 | 30,006 | |
| 16 | 3,355 | Tax Table, 30,000 to 30,050, single (F/p1040 p. 6) |
| 23a | 60 | Schedule NEC line 1a, column (b): 400 x 15% |

24c = **3,415**. Line 33 = 3,310. Line 37 = **105** owed. Line 12b stays empty because the student itemizes.

## C. Marketplace insurance, one person

- Line 9: 47,500 + 120 = 47,620. Student loan interest 900 in full (income under 85,000, D/i1040gi p. 104). **11a = 46,720**.
- Line 15: 46,720 - 16,100 = **30,620**. Line 16: **3,427** (30,600 to 30,650, F/p1040 p. 6).

Form 8962 (F/f8962; D/i8962):

| Line | Amount | Rule and source |
|---|---:|---|
| 3 | 46,720 | AGI, no tax-exempt income |
| 4 | 15,650 | Table 1-1, family of 1, 2025 poverty line (p. 10) |
| 5 | 298 | 46,720 / 15,650 = 2.9853; decimals dropped (Worksheet 2, p. 10) |
| 7 | 0.0990 | Table 2, row 298 (p. 12) |
| 8a, 8b | 4,625 and 385 | 46,720 x 0.0990 = 4,625.28; divided by 12 |
| 11 | a 6,144; b 5,976; c 4,625; d 1,351; e 1,351; f 2,520 | Same amounts all 12 months, so line 11 |
| 24 | 1,351 | |
| 25 | 2,520 | |
| 26 | blank | The form says to leave it blank when line 25 is larger |
| 27 | 1,169 | No repayment cap for 2026 (p. 2; D/i1040gi p. 9). To Schedule 2 line 1a |

24a = 3,427 + 1,169 = **4,596**. Line 33 = 4,100. Line 37 = **496** owed.

## D. Marketplace insurance to pay back, a family

- 11a = **118,000**. 12e = **32,200**. Line 15 = **85,800**. Line 16 = **9,803** (85,800 to 85,850, married filing jointly, F/p1040 p. 12).
- Form 8962: line 3 = 118,000. Line 4 = 26,650 (family of 3). Four times that is 106,600, so income is above 400% and **line 5 = 401** (D/i8962 p. 10).
- Above 400% there is no credit. Skip lines 7 and 8, fill only column (f), line 24 = 0, and lines 25 and 27 = 9 x 900 = **8,100** (D/i8962 p. 11). Coverage under 12 months, so lines 12 to 20 are used (p. 15). Lines 28 and 29 are reserved on the final 2026 form.
- Line 17 = 8,100 (Schedule 2 lines 1a and 3). Line 18 = 17,903.
- Line 19 = **2,200**: one child under 17 x 2,200, below the 400,000 threshold and below line 18 (F/f1040s8 p. 1).
- 24a = **15,703**. Line 33 = 9,000. Line 37 = **6,703** owed.

## E. Two jobs, HSA, early withdrawal

Form 8889 (F/f8889; F/i8889 p. 4): line 3 = **4,400**. Line 9 = 1,500 (code W). Line 12 = **2,900**. Line 13 = smaller of 1,200 and 2,900 = **1,200**. Line 16 = 2,000 - 1,400 = **600**. Line 17b = 20% x 600 = **120**.

- Line 9: 200,000 wages + 1,800 + 900 + 15,000 (line 5b) + 600 (Schedule 1 line 8f) = 218,300.
- **11a = 217,100** (less HSA deduction 1,200). **Line 15 = 201,000**.
- Line 16: Qualified Dividends and Capital Gain Tax Worksheet (D/i1040gi p. 42). 200,300 x 24% - 7,402 = 40,670, plus 700 x 15% = 105, total **40,775**. Regular tax on 201,000 would be 40,838.

Schedule 2 (F/f1040s2):

| Line | Amount | Rule and source |
|---|---:|---|
| 5 | 1,100 | Form 5329: 15,000 - 4,000 (exception 05) = 11,000 x 10% (F/f5329 p. 1; F/i5329 p. 4) |
| 6 | 103 | Form 8960: 3.8% x smaller of 2,700 (interest and dividends) and 17,100 (AGI over 200,000) = 102.60 (D/i8960 p. 23). The scenario does not name this tax, but it is part of line 24a |
| 13c | 120 | Form 8889 line 17b |
| 17b | 63 | Form 8959: 137,000 + 70,000 - 200,000 = 7,000 x 0.9% (F/f8959; F/i8959) |
| 21 | 1,386 | To line 23 |

- Additional Medicare Tax withheld: 3,001.50 - 1.45% x 207,000 = 0, so line 25c = 0.
- Excess Social Security, Schedule 3 line 11: 8,494 + 4,340 - 11,439 = **1,395** (D/i1040gi p. 121).
- 24a = 40,775 + 1,386 = **42,161**. 25d = 29,700 + 3,000 = **32,700**. Line 33 = **34,095**. Line 37 = **8,066** owed.
- No alternative minimum tax: tentative tax is about 32,943, below the regular tax (exemption 90,100, Rev. Proc. 2025-32).

## F. Moving to California

Federal:

- 11a = 34,000 + 82,000 + 640 + 1,500 + 6,000 = **124,140**. Line 15 = **108,040**.
- Line 16: worksheet. 100,840 x 22% - 5,288 = 16,896.80, plus 7,200 x 15% = 1,080, total 17,976.80, rounded to **17,977**. Regular tax would be 18,527.60.
- 24a = 17,977. Line 33 = 16,300. Line 37 = **1,677** owed. No excess Social Security (wages 116,000).

California (2025 Form 540NR line order, 2026 amounts):

| 540NR line | Amount | Rule and source |
|---|---:|---|
| 17 total AGI | 124,140 | No California differences |
| 18 standard deduction | 5,900 | memo p. 1 |
| 19 total taxable income | 118,240 | |
| 31 tax | 7,314 | Over 100,000, so Schedule X: 3,310.88 + 9.3% x 43,043 = 7,313.88 |
| 32 California AGI | 89,430 | Income while a resident: 82,000 + 430 + 1,000 + 6,000 gain (booklet p. 63) |
| Sch. CA Part IV | 0.7204; 4,250 | 89,430 / 124,140; 5,900 x 0.7204 (booklet p. 67) |
| 35 California taxable income | 85,180 | |
| 36 tax rate | 0.0619 | 7,314 / 118,240, four decimals as FTB does (booklet p. 14) |
| 37 before exemption credits | 5,273 | 85,180 x 0.0619 = 5,272.64 |
| 38 and 39 | 0.7204; 114 | 158 (memo p. 1) x 0.7204 = 113.82 |
| 74 total tax | 5,159 | Renter's credit fails the income test, 55,830 for 2026 (booklet p. 25; memo) |
| 81 withheld | 4,350 | SDI is not income tax withheld |
| 121 owed | 809 | |

## G. H-1B parent, Schedule 3-A

- Head of household. 11a = **31,000**. Line 15 = 31,000 - 24,150 = **6,850**. Line 16 = **688** (6,850 to 6,900, F/p1040 p. 3).
- Schedule 8812 (F/f1040s8): line 12 = 2 x 2,200 = 4,400. Line 13 = 688. **Line 14 = 688**. Line 16a = 3,712. Line 16b = 2 x 1,700 = 3,400. Line 17 = 3,400. Line 18a = 31,000. Line 19 = 28,500. Line 20 = 4,275. **Line 27 = 3,400**.
- 24a = **0**.
- 27a = **5,813**: EIC Table, 31,000 to 31,050, two children, not joint (F/p1040 p. 20; same in F/p596 p. 32).
- 28 = **3,400**. 32a = **9,213**.

Schedule 3-A (D/f1040s3a; D/i1040gi pp. 123 to 125):

| Line | 1a | 1b | 2 | 3 | 4 | 5 | 6 | 8 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Amount | 9,213 | 0 | 9,213 | 0 | 0 | 0 | 9,213 | 9,213 |

Line 7 "Yes" (the parent wants the benefit). Line 8 "No": not a citizen, national or qualified alien, so the full refunded part goes to 32b. 32b = **9,213**, 32c = **0**. The 688 that offsets tax is kept. Line 33 = 800, line 35a = **800**.

## H. Freelancer

Schedule C (F/f1040sc; F/i1040sc):

| Line | Amount | Rule and source |
|---|---:|---|
| 7 | 38,000 | All receipts, with or without a form |
| 9 | 2,242 | 1,100 x 0.725 + 1,900 x 0.76 = 797.50 + 1,444.00 = 2,241.50. The rate changed on July 1, 2026 (pp. 1, 6) |
| 24b | 450 | 50% of 900 (p. 10) |
| 28 | 6,032 | 2,242 + 1,200 + 640 + 1,500 + 450 |
| 30 | 700 | 140 x 5, below the income limit 31,968 (pp. 10, 13) |
| 31 | 31,268 | |

Schedule SE (F/f1040sse): 31,268 x 0.9235 = 28,876. Line 10 = 3,581. Line 11 = 837. **Line 12 = 4,418**. **Line 13 = 2,209**.

Largest SEP contribution: 25% plan rate becomes 20% for the owner, applied to net profit less half of the SE tax. (31,268 - 2,209) x 0.20 = 5,811.80, or **5,812** in whole dollars (Pub. 560 draft, chapter 5). The 72,000 cap (Notice 2025-67) does not bind. The 2,500 paid is fully deductible.

- Line 8 = **31,268**. Line 9 = 31,358.
- Line 10 = 2,209 + 2,500 + 3,600 = **8,309**. Health insurance limit is 31,268 - 2,209 - 2,500 = 26,559 (D/i1040gi p. 99).
- 11a = **23,049**.
- Form 8995 (D/f8995; D/i8995 pp. 4, 6): business income 31,268 - 2,209 - 2,500 - 3,600 = 22,959, 20% = 4,592. Income limit: 20% x (23,049 - 16,100) = 1,390. Line 15 = 1,390, minimum on line 16 = 400, **line 17 = 1,390**, to line 13b.
- Line 15 = 23,049 - 16,100 - 1,390 = **5,559**. Line 16 = **558** (5,550 to 5,600, F/p1040 p. 3).
- Line 23 = **4,418**. 24a = **4,976**. Line 33 = 4,800. Line 37 = **176** owed.
- No EIC: income is above the 19,540 limit for no children.

## I. Student who freelanced and moved

Status: F-1 since August 2024, so 2026 is the 3rd calendar year and the days do not count: nonresident (D/i1040nr p. 14).

Form 1040-NR:

| Line | Amount | Rule and source |
|---|---:|---|
| Sch. C 31 | 6,220 | 6,400 - 180. Work done in the United States is business income there (F/p519, chapters 2 and 4). To line 8 |
| 1a | 88,250 | W-2 box 1 |
| 11a | 94,470 | 88,250 + 6,220. No self-employment tax for a nonresident without a totalization agreement, so no deduction for half of it (F/p519, chapter 8, Self-Employment Tax) |
| Sch. A 1b | 5,966 | 1,650.22 + 3,480.61 + 835.25 = 5,966.08, below the 40,400 cap. SDI counts as state income tax |
| Sch. A 6 | 0 | 250 is less than 0.5% x 94,470 = 472 |
| 12a | 5,966 | Itemized. No standard deduction, because the India treaty does not apply |
| 12b | 0 | Only for people who do not itemize |
| 13b | 1,244 | Form 8995: 20% x 6,220 = 1,244. Income limit 20% x (94,470 - 5,966) = 17,701 |
| 15 | 87,260 | 94,470 - 7,210 |
| 16 | 13,913 | Tax Table, 87,250 to 87,300, single (F/p1040 p. 12) |

Schedule NEC, all in column (c) at 30%, because there is no treaty:

- Line 1a: dividends 216. Lines 16 to 18: 345 days, so the net gain of 450 - 320 = 130 is taxed. Line 12: tokens 312.
- 658 x 30% = 197.40. Line 15: **197**, to line 23a.
- The bank interest of 148 is exempt and is left out.

24c = 13,913 + 197 = **14,110**. Line 33 = 11,903 + 500 = 12,403. Line 37 = **1,707** owed. No underpayment
penalty: the tax withheld is more than the 8,000 of tax for 2025. The Social Security and Medicare of
6,751.15 is not claimed on the return. The employer refunds it, or Form 843 does.

California (2025 Form 540NR line order, 2026 amounts):

| 540NR line | Amount | Rule and source |
|---|---:|---|
| 13 | 94,470 | Form 1040-NR line 11b |
| 16 | 806 | Income that California taxes and line 13 leaves out: 148 + 216 + 130 + 312 |
| 17 and 19 | 95,276; 89,376 | Less the standard deduction of 5,900 (memo p. 1) |
| 31 | 4,632 | FTB 2026 tax table, 89,351 to 89,450, single (p. 5) |
| 32 | 64,810 | Income while a resident: 64,250 + 100 + 140 + 130 + 190. The January work was in Oregon |
| 35 | 60,797 | 64,810 / 95,276 = 0.6802. 5,900 x 0.6802 = 4,013 |
| 36 and 37 | 0.0518; 3,149 | 4,632 / 89,376. 60,797 x 0.0518 = 3,149.28 |
| 38 and 39 | 0.6802; 107 | 158 x 0.6802 = 107.47 |
| 74 | 3,042 | Income is over the 55,830 limit for the renter's credit |
| 81 and 125 | 3,481; 439 | Refund |

---

## Second-route check

Scenarios A to H were recomputed by a separate path, and all totals agreed.

- Tax Table values: rebuilt from the Rev. Proc. 2025-32 brackets at the midpoint of each 50-dollar row, and compared with the second printing of the table in D/i1040gi.
- Form 8962 figure in C: interpolation between the 250% and 300% rows gives 0.098992, rounded to 0.0990.
- EIC in G: 7,316 - 21.06% x (31,025 - 23,890) = 5,813.37.
- E and F: tax built bracket by bracket, balances computed with exact cents to the end.
- California: tax rebuilt from the memo brackets.
- H: self-employment tax as net profit x 0.9235 x 0.153 = 4,418.

## Judgment calls and document conflicts

1. **B, state tax.** The line instruction allows tax withheld on pay connected with a U.S. business and says not to reduce it for an expected refund. A general note bars deductions that relate to exempt income. The full 1,905 is used here. If it is cut to the taxable share of pay (32,250 / 41,250): line 1b 1,489, line 9 1,828, line 15 30,422, tax 3,403, line 24c 3,463, owed 153. TaxVault asks whether the state taxes the exempt pay and gives both results.
2. **B, Schedule A line 4.** The draft form tells the filer to put worksheet line 6 on line 4. The newer draft instructions call line 4 reserved, and their worksheet line 6 is the 161 floor itself. The instructions are followed here. Line 6 is 339 either way if the net amount is carried.
3. **A, bitcoin loss.** Netted against the stock gain, because the tax home is in the United States and it is treated as investment property. Without the netting: Schedule NEC line 15 718, line 24c 6,876, refund 1,036.
4. **F, four-decimal ratios.** FTB rounds the rate to 0.0619. Truncating to 0.0618 gives total tax 5,150 and 800 owed. An unrounded rate gives 5,155 and 805 owed.
5. **G, Schedule 3-A.** Only a draft exists. Its form and instructions agree with each other. The instructions warn that claiming a credit now, while not eligible, blocks the refundable part for 2026 even if status changes later.
6. **H, SEP limit.** The final 2026 Pub. 560 is not out, so this figure rests on the draft.
7. **I, reward tokens.** The IRS has not said where rewards come from or whether they are connected with a business. They are taxed at 30% on Schedule NEC here, which is the cautious answer.
8. **Blank lines.** Form 8962 line 26 in C, and lines 28 and 29 in D, have to stay blank, because the 2026 form says so or reserves them. In the files they are `null`. A line that has to show 0 is `"0"`.
