# Releasing TaxVault to other people

Anyone can build TaxVault and use it for their own return. Publishing it for other people is a different step, because they will trust results they did not check. It needs people to review it and put their names to it.

`scripts/release_gate.py` enforces this. The publish workflow runs it first and stops if it fails. The workflow only starts by hand.

```sh
python3 scripts/release_gate.py
```

## Current status

**Do not publish.** On December 28, 2026:

- no named person has checked the tax tables (they are `machine_checked`)
- no tax professional has reviewed the rules
- 5 of 30 IRS forms, and many groups of rules, still rest on drafts or on last year's state instructions. The gate lists each one.
- no one has approved a release

## What the gate requires

| Requirement | Where it is recorded | Who can record it |
| --- | --- | --- |
| Each tax table was compared with the official PDF | The header of each file in `tax-table/`: `human_verified`, `reviewed_by`, `reviewed_at`, and `reviewed_rows`, which the gate prints for the rows it finds | The person who compared it |
| A tax professional reviewed the rules, forms and limits | `[tax_review]` in `docs/release-signoff.toml` | A CPA, enrolled agent or tax attorney |
| Someone confirmed that no tax data leaves or stays behind in the browser | `[privacy_review]` in `docs/release-signoff.toml` | The reviewer |
| Every IRS form and every rule source is final | `web/forms/2026/maps.json` and `rules/*.toml` | The update scripts and whoever reads the final documents |
| Each review and the approval name an exact commit, and nothing but these records changed after it | `[approval]` in `docs/release-signoff.toml` | The person who decides to publish |

Never fill in a review that did not happen. A script does not count as a reviewer, however careful the check was.

## Trust levels of a tax table

- `unverified`: TaxVault refuses to calculate with it.
- `machine_checked`: a script read every row from the official PDF and matched it with the published rates. Good enough for your own return. The app says that no person has signed off.
- `human_verified`: a named person did the comparison. Without a name, the engine treats it as `machine_checked`.

## Before asking for approval

1. Bring in the final forms and rules, as described in [yearly-update.md](yearly-update.md).
2. Run `npm run check` and the comparisons in `validation/`. Record the results in [validation.md](validation.md).
3. Read a filled packet for each example on paper, next to the IRS instructions.
4. Read the list of limits in the app and in the README. Both have to match what the engine stops on.
5. Decide, with a lawyer if needed, whether offering this to other people brings duties where you live, such as rules for tax return preparers or software providers.
6. Check that [incident-runbook.md](incident-runbook.md) names someone who will answer.

## After approval

1. Put the approved commit in `[approval]` and commit only that file and the table headers. Any other change closes the gate again, also when it is a single row of a tax table.
2. Start the "Publish to GitHub Pages" workflow by hand.
3. Open the published page, load an example, make a review copy, and confirm in the browser's network panel that nothing goes to another host.
