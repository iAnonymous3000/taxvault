// Asking for something and then ignoring it would mislead people. This changes every answer in
// the test returns and expects a different result, form or set of questions. An answer that is no
// longer on screen, such as one from before a change of filing status, must change nothing.
import { expect, it } from "vitest";
import { layout, packetForms } from "../../web/modules/packet.js";
import { CASES, FULL } from "./cases.mjs";
import { IDENTITY, json, run } from "./engine.mjs";
import { general, get, onScreen, put } from "./screen.mjs";

/** Answers that only help the person tell their own entries apart. */
const LABELS = {
  "businesses[].receipts[].payer": "Whose payment it was.",
  "businesses[].receipts[].form": "Which paper to look for.",
  "digital_income[].description": "What was received.",
  "form_1042s[].payer": "Who sent the paper.",
  "government_payments[].payer": "Which office paid.",
  "marketplace[].policy": "Which plan it was.",
};

/** Form 1040-NR does not name the payers of interest and dividends. */
const NONRESIDENT_LABELS = {
  "businesses[].receipts[].form": LABELS["businesses[].receipts[].form"],
  "businesses[].receipts[].payer": LABELS["businesses[].receipts[].payer"],
  "digital_income[].description": LABELS["digital_income[].description"],
  "dividends[].payer": "Whose dividends they were.",
  "form_1042s[].payer": LABELS["form_1042s[].payer"],
  "government_payments[].payer": LABELS["government_payments[].payer"],
  "interest[].payer": "Whose interest it was.",
  "other_income[].description": "What was received. Line 1b names no types.",
};

const maps = json("web/forms/2026/maps.json");
const values = (def) => (def.options ?? []).map(([value]) => value).filter((value) => value !== "");
const others = (def, now) => ({
  yesno: ["yes", "no"], check: [!now], pick: values(def), select: values(def).slice(0, 4), owner: ["you", "spouse"], dependent: [0, 1], text: [`${now ?? ""}Q`], date: ["2026-02-11", "2024-05-06"],
  money: [Number(now || 0) + 137, Number(now || 0) + 90000, 0], count: [Number(now || 0) + 1, Math.max(0, Number(now || 0) - 5), 0], business_code: ["541510", "711510"], years: [Array(6).fill("B-2")], month_list: [Array(12).fill(90)],
}[def.type] ?? []).filter((value) => value !== now);

/** Results, findings and everything printed on the forms. */
function outcome(facts, result = run(facts)) {
  const whole = { you: {}, spouse: {}, filing: {}, dependents: [], businesses: [], ...facts };
  const printed = (result.federal ? packetForms(result.federal) : []).map((form) => layout(form, maps.forms[form.id], IDENTITY, whole));
  return JSON.stringify([result, printed]);
}

/** Everything a person could notice: the outcome and the questions. */
function effect(facts) {
  const result = run(facts);
  return outcome(facts, result) + onScreen(facts, result).map(([path]) => path);
}

/** The questions these returns ask that make no difference to any of them. */
function ignored(returns) {
  const asked = new Set();
  const used = new Set();
  for (const facts of returns) {
    const before = effect(facts);
    for (const [path, def] of onScreen(facts, run(facts))) {
      const name = general(path);
      asked.add(name);
      if (!used.has(name) && others(def, get(facts, path)).some((value) => effect(put(facts, path, value)) !== before)) used.add(name);
    }
  }
  return [...asked].filter((name) => !used.has(name)).sort();
}

it("every answer has an effect", () => {
  expect(ignored(Object.values(CASES))).toEqual(Object.keys(LABELS).sort());
}, 120_000);

it("a nonresident is not asked for things that Form 1040-NR ignores", () => {
  // Without California, which taxes some of what the federal return leaves out.
  const returns = Object.values({ ...CASES, ...FULL }).filter((facts) => run(facts).residency?.track === "nonresident").map((facts) => ({ ...facts, california: { status: "none" } }));
  expect(ignored(returns)).toEqual(Object.keys(NONRESIDENT_LABELS).sort());
}, 120_000);

it("an answer that is not on screen does not count", () => {
  const counted = new Set();
  for (const facts of Object.values({ ...CASES, ...FULL })) {
    const result = run(facts);
    const before = outcome(facts, result);
    const shown = new Set(onScreen(facts, result, { unfold: true }).map(([path]) => path));
    for (const [path, def] of onScreen(facts, result, { hidden: true }).filter(([path]) => !shown.has(path))) {
      for (const value of others(def, get(facts, path))) {
        const changed = put(facts, path, value);
        if (outcome(changed) !== before && !onScreen(changed, run(changed), { unfold: true }).some(([now]) => now === path)) counted.add(general(path));
      }
    }
  }
  expect([...counted].sort()).toEqual([]);
}, 240_000);
