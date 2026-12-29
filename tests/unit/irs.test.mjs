// The made-up returns that the IRS publishes for testing tax software, box by box. validation/irs holds
// what the IRS prints and what came out. A change in any result fails here, and so does a table in
// docs/validation.md or a number on the About page that no longer fits.
import { describe, expect, it } from "vitest";
import { amounts, change, compare, load, outcome, prepare, RETURNS, table, versions } from "../../validation/compare_irs.mjs";
import { IRS_RETURNS } from "../../web/modules/limits.js";
import { json, read } from "./engine.mjs";
import { typed } from "./screen.mjs";

const maps = json("web/forms/2026/maps.json");
const count = (list) => list.reduce((counts, name) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }), {});
/** Every value inside, with its key. */
const leaves = (value, key) => (value && typeof value === "object" ? Object.entries(value).flatMap(([name, inner]) => leaves(inner, name)) : [[key, value]]);
const sorted = (list) => list.map((item) => item.join(", ")).sort();
const boxes = (forms) => Object.entries(forms).flatMap(([title, names]) => names.map((name) => [title, name]));

describe("the test returns of the IRS", () => {
  it("are all in the table of docs/validation.md", () => {
    expect(read("docs/validation.md").toString()).toContain(table());
  });
  it("are counted on the About page", () => {
    const said = Object.fromEntries(Object.entries(IRS_RETURNS).map(([outcome, text]) => [outcome, parseInt(text, 10)]));
    expect(said).toEqual(count(RETURNS.map((id) => load(id).result.outcome)));
  });
  // The About page describes all returns with the same outcome, and the table in the docs describes each one.
  it.each([...Object.entries(IRS_RETURNS), ...RETURNS.map((id) => [id, load(id).result.words])])("are described with amounts that stand on them: %s", (name, text) => {
    const amounts = RETURNS.filter((id) => [id, load(id).result.outcome].includes(name)).map(load).flatMap(({ printed, result }) => leaves({ printed, result }).map(([, value]) => value));
    const named = (text.match(/\$[\d,]*\d/g) ?? []).map((amount) => Number(amount.replace(/\D/g, "")));
    expect(named.filter((amount) => !amounts.includes(amount))).toEqual([]);
  });
});

describe.each(RETURNS.map((id) => [id, load(id)]))("%s", (_, entry) => {
  const { given, printed, facts, result, reasons = [], proof } = entry;
  const list = versions(entry).map((version) => prepare(entry, version));
  const done = list.filter((made) => !made.stops.length && !made.questions.length);

  it("comes out as recorded, whatever the answer to an open question", () => {
    const found = list.map((made) => outcome(entry, made));
    expect(found[0]).toBe(result.outcome);
    expect(count(found)).toEqual(result.versions);
    expect([...new Set(list.flatMap((made) => made.stops))]).toEqual(result.stops);
  });

  it("has the recorded amounts in every box", () => {
    if (entry.prints_results && done.length) {
      const { same, zeros, different, only_irs, only_taxvault } = result;
      expect(compare(printed, done[0].boxes)).toEqual({ same, zeros, different, only_irs, only_taxvault });
      for (const made of done) expect(sorted(amounts(compare(printed, made.boxes).different))).toEqual(sorted(amounts(different)));
    }
    if (result.outcome === "prepared") {
      for (const made of done) {
        for (const [title, lines] of Object.entries(result.taxvault)) expect(compare({ [title]: lines }, { [title]: made.boxes[title] }).same).toBe(Object.keys(lines).length);
      }
    }
    if (proof) expect(sorted(amounts(compare(printed, prepare(entry, change(versions(entry)[0], proof.facts)).boxes).different))).toEqual(sorted(amounts(proof.different)));
  });

  it("has a reason for each difference", () => {
    const { different = {}, only_irs = [], only_taxvault = [] } = result;
    expect(sorted(reasons.flatMap((reason) => boxes(reason.boxes)))).toEqual(sorted(Object.entries(different).flatMap(([title, lines]) => boxes({ [title]: Object.keys(lines) }))));
    expect(reasons.flatMap((reason) => reason.forms ?? []).sort()).toEqual([...only_irs, ...only_taxvault].sort());
  });

  it("takes every number from the IRS", () => {
    const numbers = new Set(leaves({ given, printed }).flatMap(([, value]) => (typeof value === "number" ? [value] : value.match(/\d[\d,]*/g) ?? []).map((text) => Number(String(text).replace(/,/g, "")))));
    // `dependent` says which child a cost was for, and not an amount.
    const mine = leaves(facts).filter(([key, value]) => typeof value === "number" && !["tax_year", "dependent"].includes(key));
    expect(mine.filter(([, value]) => !numbers.has(value))).toEqual([]);
    for (const { title, fields } of Object.values(maps.forms)) {
      expect(Object.keys(printed[title] ?? {}).filter((box) => !fields[box] && !box.includes(" ")), title).toEqual([]);
    }
  });

  if (done.length || proof) {
    it("can be typed in from an empty page", () => {
      const [first] = versions(entry);
      expect(sorted(leaves(typed(first)))).toEqual(sorted(leaves(first)));
    });
  }
});
