# TaxVault

Prepare a 2026 U.S. federal tax return on your own computer. TaxVault asks questions, works out the return on the official IRS forms, shows where every number came from, and fills the PDF you file. Nothing you type leaves your device.

It is free and open source. There is no account, no tracking, and no server that gets your data.

## Read this first

- **No tax professional has reviewed the 2026 rules.** Automated tests and nine returns worked line by line from the IRS instructions agree with the results. Two independent tax models agreed with an earlier version, for the parts that they cover. [docs/validation.md](docs/validation.md) has the details. That is not the same as a review. You sign the return, so check it.
- **Some IRS forms are still drafts.** On December 28, 2026, 25 of the 30 forms in this build were final. Schedule A, Schedule A (Form 1040-NR), Schedule 3-A, Form 8949 and Form 8995 were not. A return that uses one of them comes out as a review copy until the final form is added.
- **TaxVault does not send anything to the IRS.** You file the finished return yourself, online or by mail.
- **You cannot do your own return on a website yet.** [The release checklist](docs/release-checklist.md) needs named reviewers first, and the workflow that publishes the app stops without them. What you may find online is a demo of this version, titled "TaxVault 2026 demo". It shows made-up people, and nobody can enter anything in it. If you find a TaxVault page online titled "TaxVault Estimate", it is the old 2025 version and does not use this code.

## Run it

You need [Rust](https://rustup.rs), [wasm-pack](https://github.com/rustwasm/wasm-pack), Node.js 22 or newer, and Python 3.

```sh
npm ci
npm run build
npm start
```

Then open the address it prints, `http://127.0.0.1:4173`. The local server answers only to your own computer. After the first build, `npm start` is all you need, and it works without an internet connection. If Safari shows an empty page at first, reload it once ([a WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=327297)).

`npm run demo` shows the demo instead, at `http://127.0.0.1:4174`.

## From papers to a filed return

1. **Which return you file.** Citizens and residents file Form 1040. Nonresidents file Form 1040-NR. TaxVault applies the green card and substantial presence tests, including the student and teacher rules, and explains the answer.
2. **What happened in 2026.** You mark what applies. TaxVault opens only the pages you need, lists the papers to expect, and stops early if you have something it cannot prepare.
3. **Enter the papers.** Each page looks like the form it copies, with the same box numbers. You can open your own PDF or photo beside it and click a number to fill the box. Sales can be imported from a CSV file.
4. **See the result build up.** The return stays in view, and any line opens to show how it was worked out and which lines fed it.
5. **Review.** Settle what is open, check the points that need your judgment, and compare every entry with its paper.
6. **File.** TaxVault fills the official PDFs, then explains how to file online or by mail, how to pay, and what to do for your state.

A finished packet needs all of this: covered situations only, every question answered, every point checked, every entry compared, final IRS forms, your numbers, and your own confirmation. Anything less is marked "Review copy, do not file" on each page.

A question without an answer is never read as a "no", and the main boxes of each paper cannot be left empty. A box to tick counts as not marked until you tick it, and a box that is often empty on the real paper, such as box 2a of Form 1099-DIV, counts as empty. The last step puts every entry next to its paper, so that a missed box shows up. If a newer version adds or rewords an entry on the list of what happened in 2026, or on the list of situations it does not prepare, your saved return asks you to look at that list again. If it works out a different federal return from the same answers, you have to read the return again before TaxVault makes a copy to sign.

## What it covers

| Area | Covered |
| --- | --- |
| Returns | Form 1040 for every filing status, including the choice to treat a nonresident spouse as a resident. Form 1040-NR with Schedules A, NEC and OI and Form 8843 |
| Income | Wages, interest, dividends, sales of investments and digital assets, digital asset rewards, self-employment, unemployment, state refunds, Social Security, pensions and IRAs, gambling, prizes and other income |
| Deductions | Standard or itemized, whichever is better. Tips, overtime, car loan interest and the senior deduction (Schedule 1-A). Student loans, IRA, HSA, educator costs, self-employed health insurance, SEP, business income deduction, mileage and simplified home office |
| Credits | Child tax credit, other dependents, child care, education, saver's credit, earned income credit, premium tax credit, foreign tax credit up to $300 ($600 on a joint return), and the 2026 public benefit rules on Schedule 3-A |
| Other taxes | Self-employment tax, Additional Medicare Tax, net investment income tax, alternative minimum tax, early withdrawal and HSA penalties, repayment of premium credits |
| California | A worksheet for full-year, part-year and nonresident returns, with the 2026 rates and tables. The state's main forms for 2026 were not final on December 28, 2026 |
| Other states | No calculation. You get the federal numbers most state returns ask for |

## What it does not cover

TaxVault says so and stops when one of these comes up. The app has the full list under About.

- Rental property, partnerships, S corporations, trusts, farms and home sales
- Goods for sale, depreciation, equipment over $2,500, and more than $5,000 spent before a business opened
- After-tax IRA money and Roth conversions (Form 8606), stock options, foreign earned income and foreign funds
- The business income deduction above $201,750 of taxable income ($403,500 on a joint return), and for a business that shares in the profit of a farm cooperative
- Credits for a business (Form 3800) and the deduction for energy-efficient commercial buildings (Form 7205)
- Dual-status years, treaty claims for investment gains, a child two people both want to claim, and community income that has to be split with a spouse or former spouse

It leaves out some things that are allowed, so a person can pay more than the law asks. Examples are actual home office and car costs, bond premium, the deductions for tips and overtime on Forms 1099, and the credit for elderly or disabled people. The app lists these under About too.

[docs/empty-boxes.md](docs/empty-boxes.md) names every box on the 30 IRS forms that TaxVault never fills, and what reveals that something belongs there.

## Privacy

- Everything runs in the browser tab, in JavaScript and WebAssembly. The page's security policy makes the browser refuse background requests to any other site, also from the part that reads PDFs. It does not cover WebRTC, and in some browsers not `preconnect`, so a test checks that neither TaxVault nor its libraries have code for these.
- All of these files are loaded at the start, and they are the same for everyone. So the server of a website cannot tell from them which forms you need, and you can do the whole return with the internet switched off. The page **Privacy** in the app explains how to try that. It also says what TaxVault promises and what it cannot promise, and it holds the privacy policy.
- Your answers stay in the tab until you close it. Browsers keep that copy in their own files on your disk and can bring it back if you reopen a closed tab, so press Clear when you are done on a shared computer. To keep your answers, save a file. It is encrypted with AES-256-GCM under a key derived from your passphrase (PBKDF2-SHA256, 600,000 rounds).
- What is kept that way includes names, dates of birth, income and the numbers of employers and businesses. Social Security numbers, your home address and bank details are typed on the File page only. They are never saved, not even in the encrypted file, and never reach the calculation engine.
- Every PDF holds what you typed, review copies and payment vouchers too. Keep them somewhere safe.

To report a security or tax-correctness problem, see [SECURITY.md](SECURITY.md).

## How it is built

| Folder | What is in it |
| --- | --- |
| `crates/taxvault-core` | The facts a person enters, money and dates |
| `crates/taxvault-engine` | The calculations. Each IRS form is a list of lines with a value, an explanation and its sources |
| `crates/taxvault-wasm` | The small bridge to the browser: one call in, one answer out |
| `rules/`, `tax-table/` | The amounts, rates and tables of the calculation, each with its official source |
| `web/` | The app. Plain JavaScript modules, no build step, and the official IRS PDFs |
| `scripts/` | Local server, the demo, form and table updates, vendored libraries, release gate |
| `validation/` | Comparisons with two independent open-source tax models, a second list of the figures in `rules/`, nine returns worked line by line outside the program, the test returns of the IRS, and ordinary situations that TaxVault once got wrong |
| `tests/` | Unit, filled-PDF and browser tests |

Check everything with one command, then see [CONTRIBUTING.md](CONTRIBUTING.md):

```sh
npm run check
```

[docs/yearly-update.md](docs/yearly-update.md) explains how to bring in the final 2026 forms and how to move to a new tax year.

## License

Copyright © 2026 TaxVault contributors.

You can redistribute and modify TaxVault under the [GNU Affero General Public License](LICENSE), version 3 or any later version published by the Free Software Foundation (`AGPL-3.0-or-later`). TaxVault comes without warranty to the extent permitted by law.

If you distribute a build, include the license and provide the corresponding source for that build. If you modify TaxVault and people use your version over a network, prominently offer those users its corresponding source at no charge.

IRS forms are works of the U.S. government. Third-party libraries and fonts retain their own licenses. See the [browser library and font notices](web/vendor/licenses/) and [WebAssembly dependency notices](web/wasm-notices.txt).

TaxVault is an independent project. It is not connected to the IRS, the California Franchise Tax Board or any tax company, and it is not tax advice.
