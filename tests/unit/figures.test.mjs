// validation/figures.json is a second list of every figure in rules/. It was taken from the
// official documents without seeing the first list, with the words each figure comes from.
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { json, read, sources } from "./engine.mjs";

const second = json("validation/figures.json");
const { federal, california } = sources();

/** Every figure of a set of rules, such as `{ "brackets.single.1": 12400 }`. */
function figures(rules, prefix = "") {
  const found = {};
  for (const [key, value] of Object.entries(rules)) {
    if (["meta", "source", "status"].includes(key)) continue;
    if (value !== null && typeof value === "object") Object.assign(found, figures(value, `${prefix}${key}.`));
    else found[prefix + key] = value;
  }
  return found;
}
/** Numbers compare by size, so 0.10 equals 0.1. Dates compare as text. */
const plain = (value) => (Number.isNaN(Number(value)) ? String(value) : Number(value));

describe("the figures in rules/", () => {
  const first = { ...figures(federal), ...figures(california, "cal.") };

  it("are all on the second list", () => {
    expect(Object.keys(first).filter((key) => !second[key])).toEqual([]);
    expect(Object.keys(second).filter((key) => !(key in first))).toEqual([]);
  });

  it("match the second list", () => {
    const different = Object.entries(second).filter(([key, entry]) => plain(first[key]) !== plain(entry.value));
    expect(different.map(([key, entry]) => `${key} is ${first[key]} here and ${entry.value} in ${entry.document}`)).toEqual([]);
  });

  it("are marked final only when the second list has a final document", () => {
    // Set by law, so a document that is still a draft only repeats them.
    const fixed = ["amt.phaseout_rate", "sep.self_employed_rate"];
    const status = (key) => (key.startsWith("cal.") ? california[key.split(".")[1]] : federal[key.split(".")[0]]).status;
    const early = Object.keys(second).filter((key) => /draft|not posted/.test(second[key].document) && !fixed.includes(key));
    expect(early.filter((key) => status(key) === "final")).toEqual([]);
  });

  it("have a document and its words behind each one", () => {
    for (const [key, entry] of Object.entries(second)) expect(entry.document && entry.words, key).toBeTruthy();
  });
});

// The amounts and rates that may stand in the calculation code, with the reason. Any other one
// belongs in rules/, where the second list covers it. Halves, months and percent are left out.
const IN_THE_CODE = {
  "california.rs": {
    300: "What the state's own website CalFile accepts, for a hint about it",
  },
  "credits.rs": {
    3: "Line 20 of Schedule 8812 asks for three children",
    10_000: "The table of Form 8962 holds ten-thousandths",
  },
  "federal.rs": {
    4: "Four payment dates, and a few dollars of rounding",
    180: "Letters that fit into a note",
  },
  "rules.rs": {
    100_000: "Where the two tax tables end",
    70_250: "Where the table of the earned income credit ends",
    401: "Where the table of Form 8962 ends",
    2100: "Room for the rows of a table",
  },
  "wages.rs": {
    0.001: "How far a box may be from the usual rate before a question comes",
  },
};

/** The amounts, rates and other numbers from 100 on in a file of the engine, without its tests, comments and texts. */
function numbers(file) {
  const code = String(read(`crates/taxvault-engine/src/${file}`)).split("#[cfg(test)]")[0]
    .replace(/"(?:[^"\\]|\\[^])*"/g, '""').replace(/\/\/.*/g, "").replace(/(?<=\d)_(?=\d)/g, "");
  const found = [...code.matchAll(/Decimal::new\((\d+), (\d+)\)/g)].map(([, value, places]) => Number(value) / 10 ** Number(places));
  found.push(...[...code.matchAll(/(?:dollars|Decimal::from)\((\d+)\)|(?<![\w.{])(\d{3,})(?!\w)/g)].map(([, amount, other]) => Number(amount ?? other)));
  return [...new Set(found)].filter((number) => ![0, 1, 2, 12, 100].includes(number));
}

describe("the calculation code", () => {
  const files = readdirSync(new URL("../../crates/taxvault-engine/src/", import.meta.url)).filter((file) => file.endsWith(".rs"));

  it("takes every amount and rate from rules/", () => {
    const found = files.flatMap((file) => numbers(file).map((number) => `${file} ${number}`)).sort();
    expect(found).toEqual(Object.entries(IN_THE_CODE).flatMap(([file, known]) => Object.keys(known).map((number) => `${file} ${number}`)).sort());
  });
});
