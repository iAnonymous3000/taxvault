# Contributing to TaxVault

Thank you for helping. People sign returns that come out of this program, so correctness comes before features.

## Ground rules

- **Official sources only.** Every rate, limit, line number and rule needs an IRS or Franchise Tax Board document for tax year 2026. Put it in the `source` of the rule. News sites, blogs and other tax software are good for finding a question, not for answering it.
- **Never assume.** If an answer is missing, the engine raises a finding. It does not fill in a zero, a "no" or last year's figure.
- **Stop when it is not covered.** A situation TaxVault cannot prepare gets an `unsupported` finding that says what to do instead. Do not approximate it.
- **Nothing leaves the browser.** No network requests, analytics, fonts or scripts from other hosts. What a person types on the File page, such as Social Security numbers, the home address and bank details, stays out of the engine, the saved file and the browser's storage.
- **People sign reviews.** Do not mark a table `human_verified` or fill in `docs/release-signoff.toml` unless you did that review yourself. You sign it with your own key.
- **No real tax data.** Use made-up people in tests, issues and screenshots. The Social Security Administration never issues numbers that start with 000.

## Setup

You need Rust, `wasm-pack`, Node.js 22 or newer and Python 3.

```sh
npm ci
npm run build
npx playwright install chromium
npm start
```

## Check your change

```sh
npm run check
```

It checks the vendored libraries, lints, runs the unit tests, fills the IRS forms and reads the values back, runs the Rust checks, and goes through the app in a desktop and a phone browser. `ALL_BROWSERS=1 npm run test:browser` adds Firefox and Safari's engine.

The browser tests start a server of their own, on a port that belongs to the folder. So they always test the folder you start them in, also while `npm start` or the tests of another folder are running. If a program already uses that port, the run stops before the first test. End that program, or choose another port with `TEST_PORT=4199 npm run test:browser`. For two runs from one folder at the same time, give one of them another port and an `--output` folder of its own.

If you change how tax is calculated, also run the comparisons in [docs/validation.md](docs/validation.md).

## Where things go

- A new input: add the field to `crates/taxvault-core/src/facts.rs` and to a screen in `web/modules/sections.js`. A test fails if one is missing.
- A new question that decides something: raise a finding while it is unanswered, and show the question whenever the finding can appear. `tests/unit/blanks.test.mjs` and `tests/unit/reach.test.mjs` fail otherwise. A box to tick that raises no finding counts as not marked, also in a return that was saved before the box was there. Of the questions, only the two lists on the page "What happened in 2026" ask again by themselves, when an entry is new or reworded.
- Every answer has to be reachable from an empty page. `tests/unit/journey.test.mjs` types each test return in that way, and `tests/browser/screens.spec.js` does it again in the app itself.
- Never ask for something that is not used. `tests/unit/matters.test.mjs` fails if an answer changes nothing.
- A new form line: add it to the form in the engine with the printed line number, a plain explanation, and the lines it comes from. Then map its box in `scripts/update_forms.py`.
- A change to a federal result: everyone who ticked "I have read the whole return" in a saved return has to read it again. `outcome` in `web/modules/store.js` compares the filed forms and the attached pages. It leaves out names, explanations, the order and the words in a text, but not the `copy` of a form, which tells whose form it is.
- A new figure: put it in `rules/`, with its source and status. Have someone who has not seen it type it into `validation/figures.json` from the same document. A test compares the two, and another one fails when an amount stands in the calculation code instead.
- A mistake someone found: add the return to `validation/situations.json` with the right result, worked out from the official documents and not with TaxVault.
- A new stop: name it in `web/modules/limits.js`, which fills the About page. `tests/unit/limits.test.mjs` compares the two.
- A new file for the app to load: load it in `web/modules/files.js`, at the start and for everyone. A file that is loaded on demand, or asked for again because somebody needs it, tells the server of a website something about the return. It is also missing when the internet is off. `tests/unit/privacy.test.mjs` and `tests/browser/privacy.spec.js` check this.
- A new button that changes the return: add `disabled=${demo}` to it. The demo for the website shows made-up people, and nobody can enter anything in it. Boxes, ticks and lists close there by themselves, and `web/modules/store.js` refuses every change. `tests/unit/demo.test.mjs` fails when the store has a new way to change the return that it does not know.
- A change in what happens to data: change the text and the date in `web/modules/privacy.js`, [SECURITY.md](SECURITY.md), and the part about privacy in the [README](README.md). People rely on these promises.
- A box that stays empty: write in `docs/empty-boxes.md` what belongs there and which question reveals it. `tests/unit/boxes.test.mjs` fails otherwise, and it checks that each stop named there really stops the return.

## Writing

Write for someone who is worried about their taxes. Short sentences, plain words, no jargon without an explanation. Say what to do next.

## Pull requests

Keep them small. Say what changed, which official document it follows, and what you tested. By contributing, you agree to license your original contributions under [AGPL-3.0-or-later](LICENSE). Preserve the licenses and notices of third-party material.
