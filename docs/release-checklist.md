# Releasing TaxVault to other people

Anyone can build TaxVault and use it for their own return. Publishing it for other people is a different step, because they will trust results they did not check. It needs people to review it and put their names to it.

`scripts/release_gate.py` enforces this. The workflow "Publish to GitHub Pages" runs it first and stops if it fails. It only starts by hand. The gate does not apply to [the demo](#the-demo), in which nobody can enter anything.

```sh
python3 scripts/release_gate.py
```

## Current status

**Do not publish the app.** On December 28, 2026:

- no named person has checked the tax tables (they are `machine_checked`)
- no tax professional has reviewed the rules
- nobody is listed as a reviewer or approver in [release-signers](release-signers)
- 5 of 30 IRS forms, and many groups of rules, still rest on drafts or on last year's state instructions. The gate lists each one.
- no one has approved a release, and GitHub does not yet ask anyone to approve a build

## What the gate requires

| Requirement | Where it is recorded | Who can record it |
| --- | --- | --- |
| Each tax table was compared with the official PDF | The header of each file in `tax-table/`: `human_verified`, `reviewed_by`, `reviewed_at`, and `reviewed_rows`, which the gate prints for the table it finds | The person who compared it |
| A tax professional reviewed the rules, forms and limits | `[tax_review]` in `docs/release-signoff.toml` | A CPA, enrolled agent or tax attorney |
| Someone confirmed that no tax data leaves or stays behind in the browser | `[privacy_review]` in `docs/release-signoff.toml` | The reviewer |
| Every IRS form and every rule source is final | `web/forms/2026/maps.json` and `rules/*.toml` | The update scripts and whoever reads the final documents |
| Each review and the approval name an exact commit by its full ID, and nothing but these records changed after it | `[approval]` in `docs/release-signoff.toml` | The person who decides to publish |
| The people named are the ones who signed | A signature for each table and each record, by a key in [release-signers](release-signers) | The person named |
| Someone approved the finished build | On GitHub, when the workflow waits | A required reviewer of the environment `github-pages` |

Never fill in a review that did not happen. A script does not count as a reviewer, however careful the check was.

## How a person signs

A signature needs an SSH key, such as the one that many people already use for GitHub. `ssh-keygen -t ed25519` makes one. Before the review starts, whoever runs the project adds the person to [release-signers](release-signers), after getting the public key from that person directly.

For a tax table, fill in its header, then sign the file:

```sh
ssh-keygen -Y sign -f ~/.ssh/id_ed25519 -n table_review@taxvault tax-table/federal_2026_table.csv
```

For a review or the approval, fill in that part of `docs/release-signoff.toml`, read the text that will be signed, then sign it. The parts are `tax_review`, `privacy_review` and `approval`:

```sh
python3 scripts/release_gate.py tax_review
python3 scripts/release_gate.py tax_review | ssh-keygen -Y sign -f ~/.ssh/id_ed25519 -n tax_review@taxvault > docs/release-signoff.tax_review.sig
```

Any later change to the table or the record makes the signature invalid. A signature proves that the holder of the key signed exactly this text. That the key belongs to the person, and that the person really is a tax professional, is for whoever adds them to the list to find out.

## Trust levels of a tax table

- `unverified`: TaxVault calculates nothing while one of its tables has this level. The same happens when a row or a column is missing.
- `machine_checked`: a script read every row from the official PDF and matched it with the published rates. Good enough for your own return. The app says that no person has signed off.
- `human_verified`: a named person did the comparison. Without a name, the engine treats it as `machine_checked`.

## Before asking for approval

1. Bring in the final forms and rules, as described in [yearly-update.md](yearly-update.md).
2. Run `npm run check` and the comparisons in `validation/`. Record the results in [validation.md](validation.md).
3. Read a filled packet for each example on paper, next to the IRS instructions.
4. Read the list of limits in the app and in the README. Both have to match what the engine stops on.
5. Decide, with a lawyer if needed, whether offering this to other people brings duties where you live, such as rules for tax return preparers or software providers.
6. Check that [incident-runbook.md](incident-runbook.md) names someone who will answer. Switch on private vulnerability reporting in the security settings of the repository, because [SECURITY.md](../SECURITY.md) points to it.
7. Check the [WebAssembly notices](../web/wasm-notices.txt) against the locked Rust dependencies and the [library and font notices](../web/vendor/licenses/) against the files in `web/vendor/`.
8. Decide on the web address. It has to belong to TaxVault alone, because pages that share an address can read what TaxVault keeps in a tab. The server has to send the headers in `scripts/serve.py`. Without them, another website can show TaxVault in a frame. GitHub Pages, where the workflow publishes, does not let a project set headers.
9. Have a lawyer read the page **Privacy** in the app. Add who is responsible for the website and how to reach them. The page also says that no independent expert has checked its promises. Change that sentence in the commit that the privacy reviewer signs, because any later change closes the gate again.

## After approval

1. Put the approved commit in `[approval]`, sign it, and commit only the records, the table headers and the signatures. Any other change closes the gate again, also when it is a single row of a tax table or the source in its header.
2. In the repository on GitHub, list who may approve a build: **Settings**, **Environments**, **github-pages**, **Required reviewers**. This is needed once. The workflow stops if nobody is listed.
3. Start the "Publish to GitHub Pages" workflow by hand. When it waits, the approver compares the commit in the summary with the approved one, downloads the artifact `github-pages` from the same page, tries it, and only then approves. The summary lists the SHA-256 of every file, to compare with the published ones.
4. Open the published page, load an example, make a review copy, and confirm in the browser's network panel that nothing goes to another host. Then do the test on the page **Privacy**: switch the internet off and make a review copy of another example.
5. Open **Source code and licenses**. Download the license and the source ZIP. Run `unzip -z taxvault-source.zip` and check that the commit ID matches the commit the workflow built.

## The demo

The demo is the whole app with its made-up examples. Nobody can enter anything or open a file in it. It is not a release, and the gate for the app stays as it is. The demo may be public before the reviews:

- The reviews protect people who trust a result for their own return. The demo gives nobody a result of their own. Its first page says that no tax professional has reviewed TaxVault, and what is still missing.
- It takes nothing and stores nothing. So the two points about GitHub Pages in step 8 of "Before asking for approval" matter much less. Another page at the same address finds nothing of the visitor in the demo, and neither does a website that shows it in a frame.
- Each page of a PDF from it has the mark "REVIEW COPY, DO NOT FILE".

To publish it:

1. Run `npm run build` and `npm run demo`, open `http://127.0.0.1:4174`, and go through it. Check that the first page and the page **Privacy** are still true.
2. On GitHub, open **Actions** and **Publish the demo**, and choose **Run workflow** with the branch `main`. It runs the same tests as the workflow for the app. Then it makes the copy with `scripts/demo.py`, tests that copy too, and stops if it is not locked.
3. If the environment `github-pages` has required reviewers, one of them has to approve the demo as well. If it has none, the demo is online as soon as the tests pass.
4. Open the published page. It has to say that it is a demo with made-up people. Open an example, try to type into a box, and make a review copy. If you see the old page, or a broken one, wait ten minutes and load it again. GitHub Pages lets a browser keep old files that long.

The demo replaces what was at the address before, such as the old page "TaxVault Estimate". When the app is published later, it replaces the demo.

To take it down:

1. In the repository on GitHub, open **Settings** and **Pages**. Next to the address of the site, open the menu with the three dots and choose **Unpublish site**.
2. A new run would bring it back. To prevent that, open **Actions** and **Publish the demo**, and choose **Disable workflow** in the menu with the three dots.
3. If something was wrong with it, go on with [incident-runbook.md](incident-runbook.md).
