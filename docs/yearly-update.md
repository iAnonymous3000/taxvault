# Updating forms, tables and rules

TaxVault never falls back to an older year. A return for another year is refused, and a draft form can only produce a review copy.

## Bringing in the final 2026 forms

The IRS usually posts the last final forms in December and January. Five were still drafts on December 28, 2026.

```sh
pip install pymupdf
python3 scripts/update_forms.py            # what is new
python3 scripts/update_forms.py --write    # download, map and store
npm run test:unit                          # every value lands in its own box
```

The stored PDFs are the IRS files without the draft cover sheet, the XFA layer and the encryption that get in the way of filling. The script gives the same bytes every time, so anyone can rebuild them and compare.

Then, for each form that changed:

1. Compare the final PDF with the draft line by line. Look for new lines, moved lines and changed amounts.
2. If `tests/unit/boxes.test.mjs` finds a box that is new, decide which question shows that something belongs in it. Fill it, stop the return, or say why it stays empty in [empty-boxes.md](empty-boxes.md).
3. Read the final instructions for every rule group that cites them in `rules/federal_2026.toml`. Correct the figures if needed, then change its `status` to `final`, and take the group off the list `DRAFTS` in `tests/test_release_gate.py`. The list is there so that a draft is never passed off as final by accident.
4. Correct the same figures in `validation/figures.json`, a second list that a test compares with the first. Someone who has not looked at `rules/` should type them from the document.
5. Make a review copy of the examples that use the form, and look at the page. The tests check that each value is inside its box, not that the box is the right one for the meaning of the line.

One point to settle this way: the draft Schedule A (Form 1040-NR) puts the worksheet result for gifts on line 4, while its newer draft instructions reserve line 4 and put the result on line 6. TaxVault follows the instructions. The deduction is the same either way.

## Tax tables

```sh
python3 scripts/extract_tables.py          # compare the stored tables with the official PDFs
python3 scripts/extract_tables.py --write  # rebuild them
```

Requires `pdftotext` (poppler). The script reads each row by its position on the page and compares it with the published rate schedules. Rebuilding resets the tables to `machine_checked`, because no person has looked at the new rows. A person who compares a table with the official PDF records it in the header of the file, with the `reviewed_rows` that the release gate prints, and signs the file as described in [release-checklist.md](release-checklist.md). If a row or the source changes later, neither matches any more, and the gate closes.

## California

The Franchise Tax Board [lists drafts](https://www.ftb.ca.gov/forms/draft-tax-forms.html) of its 2026 forms and sends them by email. They help to prepare, but only the final forms count. When it publishes the 2026 Form 540, Form 540NR, Schedule CA and their booklets:

1. Compare the line numbers in `crates/taxvault-engine/src/california.rs` with the new forms. They follow the 2025 layout.
2. Read the Schedule CA instructions for new differences from federal law, and update `[differences]` in `rules/california_2026.toml`.
3. Read the new "CalFile Qualifications" page and update `calfile_blockers`.
4. Set `forms_published = true` only when all of that is done.

## Moving to tax year 2027

Treat it as a new product built from this one, not as a find and replace.

1. Read "What's New" in the 2027 instructions, the inflation notice (a Revenue Procedure each autumn) and the retirement limits notice before touching any code.
2. Copy `rules/`, `tax-table/` and `web/forms/` to the new year. Set every `status` to `draft` until you have read its source. Start `validation/figures.json` again from empty values, typed by someone else.
3. Change the tax year in one place at a time: `rules/*.toml` `[meta]`, `TAX_YEAR` in `web/modules/values.js`, and the year in `scripts/`. The engine refuses a file from another year.
4. Work through the forms in order. Renumbered lines are the usual source of mistakes.
5. Do the same with the papers people copy from: Forms W-2, 1098, 1099 and 1042-S. For 2026 the IRS moved the distribution code on Form 1099-R from box 7 to box 7a and split box 14 of Form W-2. The box numbers are in `LISTS` in `web/modules/sections.js`.
6. Look for new editions of Publication 4011 and the IRS Tax Treaty Tables, which `scripts/extract_tables.py` reads for the treaty rows. They change rarely, but a treaty can end. Compare the rows for students and teachers with Publication 901 too. Both lists kept the exemption for teachers from Japan for years after it had ended.
7. Recreate the examples by hand from the new instructions, and only then compare them with the engine. The amounts in `validation/situations.json` have to be worked out again too.
8. Update both models in `validation/` to versions that include the new year.
9. Take the new test returns of the IRS for `validation/irs`. For 2026 they came out from September to November. Write down what the IRS prints before you run TaxVault on them.
