// Every box on every official form is either filled by one of the test returns or explained in
// docs/empty-boxes.md. A new box on a new edition of a form fails here until someone decides
// which question reveals it.
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "../../web/vendor/pdf-lib.js";
import { addresses, layout, packetForms, voucher } from "../../web/modules/packet.js";
import { SCREENING } from "../../web/modules/sections.js";
import { CASES, FULL } from "./cases.mjs";
import { ABROAD, IDENTITY, json, read, run } from "./engine.mjs";

const maps = json("web/forms/2026/maps.json");
const hand = readdirSync(new URL("../../validation/hand/", import.meta.url)).filter((name) => name.endsWith(".json"));
const RETURNS = [...Object.values(CASES), ...Object.values(FULL), ...hand.map((name) => json(`validation/hand/${name}`).facts)];
const KINDS = /^(Stops: .|Says so\b|Left out\b|Not asked\b|Not used\b)/;

/** Form id to the rows of its table: `{ boxes: "`1c` `2a` to `2e`", does: "Stops: ..." }`. */
function explained() {
  const ids = Object.fromEntries(Object.entries(maps.forms).map(([id, form]) => [form.title, id]));
  const tables = {};
  for (const part of read("docs/empty-boxes.md").toString().split(/^## /m).slice(1)) {
    const title = part.slice(0, part.indexOf("\n")).trim();
    expect(ids[title], `"${title}" is not the title of a form`).toBeTruthy();
    tables[ids[title]] = part.split("\n").filter((line) => line.startsWith("| `")).map((line) => {
      const [boxes, holds, does] = line.split(" | ").map((cell) => cell.replace(/^\| | \|$/g, "").trim());
      return { boxes, holds, does };
    });
  }
  return tables;
}

/** The boxes the test returns fill, by form. */
function filled() {
  const boxes = {};
  const add = (id, line) => maps.forms[id].fields[line] && (boxes[id] ??= new Set()).add(maps.forms[id].fields[line]);
  for (const entry of RETURNS) {
    const { federal } = run(entry);
    if (!federal) continue;
    const facts = { you: {}, spouse: {}, filing: {}, dependents: [], businesses: [], ...entry };
    for (const identity of [IDENTITY, ABROAD]) {
      for (const form of packetForms(federal)) {
        for (const copy of layout(form, maps.forms[form.id], identity, facts)) {
          for (const [line, text] of Object.entries(copy.values)) if (text) add(form.id, line);
          for (const line of copy.checks) add(form.id, line);
        }
      }
      for (const [line, text] of Object.entries(voucher(federal, facts, identity))) if (text) add("f1040v", line);
      for (const [line, text] of Object.entries(addresses(identity))) if (text) add("f8843", line);
    }
  }
  return boxes;
}

const w2 = (name, change) => ({ w2: [{ ...CASES[name].w2[0], ...change }] });
const code = (letters) => w2("single_wages", { box12: [{ code: letters, amount: 100 }] });
const from1099r = (codes) => ({ situations: { retirement: true }, retirement: [{ owner: "you", payer: "Plan", gross: 9000, taxable: 9000, codes, is_ira: "no", federal_withheld: 0 }] });
const work = (change) => ({ businesses: [{ ...CASES.business_with_a_loss.businesses[0], ...change }] });
const provider = CASES.family_two_children.care.providers[0];
const policy = CASES.parent_with_marketplace.marketplace[0];
/** Reasons for stopping that are not on the list everyone reads: a return and the change that must stop it. */
const REASONS = {
  "box 8 of Form W-2": [["single_wages", w2("single_wages", { box8: 100 })]],
  "box 13 of Form W-2": [["single_wages", w2("single_wages", { statutory: true })]],
  "code K on Form W-2": [["single_wages", code("K")]],
  "code T on Form W-2": [["single_wages", code("T")]],
  "code Z on Form W-2": [["single_wages", code("Z")]],
  "codes A, B, M and N on Form W-2": ["A", "B", "M", "N"].map((letter) => ["single_wages", code(letter)]),
  "distribution code A on Form 1099-R": [["single_wages", from1099r("7A")]],
  "the questions about which return you file": [["student_from_india", { residency: { ...CASES.student_from_india.residency, exempt_group: "none", days_prior1: 0, days_prior2: 0, days_current: 200, resident_last_year: "no", first_day: "2026-06-15", moved_away: "no" } }]],
  "the equipment question of each business": [["business_with_a_loss", work({ buys_equipment: "yes" })]],
  "the question about when you count income": [["business_with_a_loss", work({ cash_method: "no" })]],
  "the question about goods": [["business_with_a_loss", work({ has_inventory: "yes" })]],
  "the question that comes up with a loss": [["business_with_a_loss", work({ all_at_risk: "no" })]],
  "the question about taking part in the business": [["business_with_a_loss", work({ materially_participated: "no" })]],
  "the size of the loss": [["business_with_a_loss", work({ supplies: 900000 })]],
  "the question about funds outside the United States": [["parent_on_h1b", { screening: { ...CASES.parent_on_h1b.screening, foreign_funds: "yes" } }]],
  "the mortgage question": [["high_income_couple", { itemized: { ...CASES.high_income_couple.itemized, mortgage_within_limit: "no" } }]],
  "the question about each provider": [["family_two_children", { care: { ...CASES.family_two_children.care, providers: [{ ...provider, household_employee: "yes" }] } }]],
  "the choice about a nonresident spouse": [["citizen_with_a_nonresident_spouse", { interest: [{ payer: "Bank", taxable: 400000 }] }]],
  "the question about each policy": [
    ["parent_with_marketplace", { marketplace: [{ ...policy, shared: "yes" }] }],
    ["parent_with_marketplace", { marketplace: [{ ...policy, alaska_or_hawaii: "yes" }] }],
  ],
  "filing status": [["student_from_india", { filing: { ...CASES.student_from_india.filing, status: "surviving_spouse" } }]],
  "any dependent": [["student_from_india", { dependents: [CASES.family_two_children.dependents[0]] }]],
  "any such entry": [
    ["student_from_india", { other_income: [{ kind: "strike", description: "Strike pay", amount: 900 }] }],
    ["student_from_india", { care: CASES.family_two_children.care }],
    ["student_from_india", w2("student_from_india", { box10: 900 })],
  ],
  "any Form 1099-R": [["student_from_india", from1099r("7")]],
  "any Form 1099-R or SSA-1099": [
    ["student_from_india", from1099r("7")],
    ["student_from_india", { social_security: [{ net_benefits: 9000, federal_withheld: 0 }] }],
  ],
  "gambling winnings on this return": [["student_from_india", { other_income: [{ kind: "gambling", description: "Casino", amount: 900, federal_withheld: 0 }] }]],
  "two such rates": [["nonresident_who_lent_money", { nonresident: { ...CASES.nonresident_who_lent_money.nonresident, interest_rate: 12, dividend_rate: 20 } }]],
  "the question about a treaty for gains": [["student_from_india", { nonresident: { ...CASES.student_from_india.nonresident, gains_treaty: "yes" } }]],
};
const refusals = (facts) => run(facts).issues.filter((issue) => issue.level === "unsupported").map((issue) => issue.code);

const tables = explained();
const used = filled();

describe.each(Object.entries(maps.forms))("%s", (id, form) => {
  it("has no box that is neither filled nor explained", async () => {
    const document = await PDFDocument.load(read(`web/forms/2026/${id}.pdf`));
    const names = document.getForm().getFields().map((field) => field.getName());
    const lineOf = Object.fromEntries(Object.entries(form.fields).map(([line, name]) => [name, line]));
    const place = (token) => {
      const plain = names.map((name) => name.replaceAll("[0]", ""));
      const at = form.fields[token] ? names.indexOf(form.fields[token]) : plain.findIndex((name) => name === token || name.endsWith(`.${token}`));
      expect(at, `there is no box ${token}`).toBeGreaterThanOrEqual(0);
      if (!form.fields[token]) expect(plain.filter((name) => name.endsWith(`.${token}`)).length, `${token} names more than one box`).toBeLessThan(2);
      return at;
    };
    const listed = (tables[id] ?? []).flatMap(({ boxes }) =>
      [...boxes.matchAll(/`([^`]+)`(?: to `([^`]+)`)?/g)].flatMap(([, from, to]) => names.slice(place(from), place(to ?? from) + 1)));
    const label = (name) => lineOf[name] ?? name;
    const empty = names.filter((name) => !used[id]?.has(name));
    expect(empty.filter((name) => !listed.includes(name)).map(label), "empty and not explained").toEqual([]);
    expect(listed.filter((name) => !empty.includes(name)).map(label), "explained but filled").toEqual([]);
    expect(listed.length, "explained twice").toBe(new Set(listed).size);
  });
});

describe("the list of empty boxes", () => {
  it("says what TaxVault does about each one", () => {
    for (const { boxes, holds, does } of Object.values(tables).flat()) {
      expect(holds, boxes).toBeTruthy();
      expect(does, boxes).toMatch(KINDS);
    }
  });

  it("points only at entries that are on the list everyone goes through", () => {
    const labels = SCREENING.map(([, label]) => label);
    for (const { boxes, does } of Object.values(tables).flat()) {
      if (!does.startsWith("Stops: ")) continue;
      for (const reason of does.slice(7).split("; ")) {
        const known = /^[A-Z]/.test(reason) ? labels.some((label) => label.startsWith(reason)) : reason in REASONS;
        expect(known, `${boxes}: ${reason}`).toBe(true);
      }
    }
  });
});

describe("a situation TaxVault does not prepare", () => {
  it.each(SCREENING)("%s stops the return when it is marked", (key) => {
    const facts = CASES.single_wages;
    expect(refusals(facts)).toEqual([]);
    expect(refusals({ ...facts, screening: { ...facts.screening, [key]: true } })).toHaveLength(1);
  });

  it.each(Object.entries(REASONS))("%s", (_, changes) => {
    for (const [name, change] of changes) {
      const before = refusals(CASES[name]);
      expect(refusals({ ...CASES[name], ...change }).filter((entry) => !before.includes(entry)), JSON.stringify(change)).not.toEqual([]);
    }
  });
});
