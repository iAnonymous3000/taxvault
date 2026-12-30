import { describe, expect, it } from "vitest";
import { EXAMPLES as ON_START } from "../../web/modules/pages.js";
import { isOpen, LISTS, screenFor, SCREENING, SECTIONS, SITUATIONS } from "../../web/modules/sections.js";
import { EXAMPLES, example, json, read, run } from "./engine.mjs";

const SAMPLE = { money: "1", text: "x", date: "2026-01-02", count: 1, yesno: "yes", check: true, owner: "you", dependent: 0 };

function sample(def) {
  if (def.type === "pick" || def.type === "select") return def.options[0][0];
  if (def.type === "rows") return [Object.fromEntries(def.columns.map((column) => [column.key, sample(column)]))];
  if (def.type === "years") return Array(6).fill("F-1");
  return SAMPLE[def.type];
}

const nest = (path, value) => path.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);
const fieldsOf = (blocks) => (blocks ?? []).flatMap((block) => [...(block.fields ?? []), ...(block.after ?? [])]).filter((def) => def.key && !def.virtual);

/** Every path the screens can write, with an example value. */
function everyField() {
  const out = [];
  for (const entry of SECTIONS) for (const def of fieldsOf(entry.blocks)) out.push([def.key, sample(def), def]);
  for (const list of Object.values(LISTS)) {
    for (const def of fieldsOf(list.blocks)) out.push([`${list.path}[]`, nest(def.key, sample(def)), def]);
    out.push([`${list.path}[]`, structuredClone(list.start), {}]);
  }
  for (const [key] of SITUATIONS) out.push([`situations.${key}`, true, {}]);
  for (const [key] of SCREENING) out.push([`screening.${key}`, true, {}]);
  return out;
}

describe("the screens and the engine agree", () => {
  it.each(everyField().map(([path, value, def]) => [`${path} ${def.key ?? ""}`, path, value]))("%s", (_, path, value) => {
    const facts = { tax_year: 2026, ...(path.endsWith("[]") ? { [path.slice(0, -2)]: [value] } : nest(path, value)) };
    expect(run(facts).error).toBeUndefined();
  });

  it("take a minus sign in the same boxes", () => {
    for (const [path, , def] of everyField()) {
      const boxes = def.type === "rows" ? def.columns.map((column) => [column, (value) => nest(def.key, [{ [column.key]: value }])]) : [[def, (value) => nest(def.key, value)]];
      for (const [box, wrap] of boxes) {
        if (box.type !== "money") continue;
        const value = wrap("-50");
        const { error } = run({ tax_year: 2026, ...(path.endsWith("[]") ? { [path.slice(0, -2)]: [value] } : value) });
        expect(Boolean(error), `${path} ${box.key}`).toBe(!box.negative);
      }
    }
  });

  it("offers every choice under the name the engine knows", () => {
    for (const [path, , def] of everyField()) {
      for (const [key] of def.options ?? []) {
        const value = nest(def.key, key);
        const facts = { tax_year: 2026, ...(path.endsWith("[]") ? { [path.slice(0, -2)]: [value] } : value) };
        expect(run(facts).error, `${path} ${key}`).toBeUndefined();
      }
    }
  });

  it("offers every country with a tax treaty under its name in the table", () => {
    const table = read("tax-table/treaty_2026_table.csv").toString().split("\n").filter((line) => line && !line.startsWith("#")).slice(1);
    const claims = everyField().find(([path]) => path === "nonresident.treaty")[2];
    const offered = claims.columns.find((column) => column.key === "country").options.map(([name]) => name);
    expect(offered).toEqual([...new Set(table.map((line) => line.split(",")[0]))].sort());
  });

  it("has a place on screen for every answer the engine can use", () => {
    const source = read("crates/taxvault-core/src/facts.rs").toString().split("#[cfg(test)]")[0];
    const known = [...source.matchAll(/^\s+pub ([a-z0-9_]+): /gm)].map((match) => match[1]);
    const screens = ["sections", "pages", "fields", "review", "../app"].map((name) => read(`web/modules/${name}.js`).toString()).join("\n");
    const keys = new Set(everyField().flatMap(([, , def]) => [def.key ?? "", ...(def.columns ?? []).map((column) => column.key ?? "")]).flatMap((key) => key.split(".")));
    // Each name has to be a field, or appear as a whole key somewhere in the code of the screens.
    const missing = [...new Set(known)].filter((name) => !keys.has(name) && !new RegExp(`[".\`\\[]${name}["\`.\\]]|\\b${name}:`).test(screens));
    expect(missing).toEqual(["tax_year"]);
  });
});

describe("findings", () => {
  it("always lead to a screen that exists", () => {
    const ids = new Set(SECTIONS.map((entry) => entry.id));
    const returns = [{ tax_year: 2026 }, ...[...EXAMPLES, "nothing_assumed", "changed_visa_midyear"].map((name) => example(name).facts)];
    for (const [path, value] of everyField()) {
      const facts = structuredClone(example("single_wages").facts);
      if (path.endsWith("[]")) facts[path.slice(0, -2)] = [value];
      returns.push(facts);
    }
    for (const facts of returns) for (const issue of run(facts).issues) expect(ids, `${issue.code} in ${issue.section}`).toContain(screenFor(issue.section, issue.code));
  });
});

describe("what is shown", () => {
  const facts = example("freelancer_crypto_california").facts;
  const ids = (input) => SECTIONS.filter((entry) => isOpen(entry, input, run(input))).map((entry) => entry.id);

  it("opens only the pages a person needs", () => {
    expect(ids(facts)).toEqual(expect.arrayContaining(["wages", "business", "sales", "digital_income"]));
    expect(ids(facts)).not.toEqual(expect.arrayContaining(["retirement"]));
    expect(ids({ tax_year: 2026 })).toEqual(["start", "residency", "people", "situations", "documents", "payments", "choices", "state", "review", "return", "file", "privacy", "about"]);
  });

  it("never hides a page that holds entries", () => {
    const changed = { ...facts, situations: { answered: true } };
    expect(ids(changed)).toEqual(expect.arrayContaining(["wages", "business", "interest", "dividends", "sales", "digital_income"]));
  });

  it("calls an example the same on the start page and after it is opened", () => {
    expect(ON_START.map(([id]) => [id, example(id).name])).toEqual(ON_START);
  });
});

it("ships a form file for every form the engine can make", () => {
  const { forms } = json("web/forms/2026/maps.json");
  const source = ["federal", "nonresident", "business", "capital", "credits", "deductions", "income", "adjustments", "tax"].map((name) => read(`crates/taxvault-engine/src/${name}.rs`).toString()).join("\n");
  const made = [...new Set([...source.matchAll(/Form::new\(\s*"(\w+)"/g)].map((match) => match[1]))].filter((id) => !id.startsWith("ws_"));
  expect(made.length).toBeGreaterThan(20);
  expect(made.filter((id) => !forms[id])).toEqual([]);
});
