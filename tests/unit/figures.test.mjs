// validation/figures.json is a second list of every figure in rules/. It was taken from the
// official documents without seeing the first list, with the words each figure comes from.
import { describe, expect, it } from "vitest";
import { json, sources } from "./engine.mjs";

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
