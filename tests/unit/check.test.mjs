// The marks a person sets on Review, a return from an earlier version, and whether a return has to be
// filed at all.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { federal, filingNeed, gate, isReviewed, papers, review } from "../../web/modules/check.js";
import { open8843 } from "../../web/modules/finish.js";
import { listsNow } from "../../web/modules/questions.js";
import { SCREENING, SITUATIONS } from "../../web/modules/sections.js";
import { accept, confirmList, content, identity, load, set, store } from "../../web/modules/store.js";
import { fingerprint } from "../../web/modules/values.js";
import { example, json } from "./engine.mjs";

beforeAll(() => { store.maps = json("web/forms/2026/maps.json"); });
const step = (id) => gate(identity).find((entry) => entry.id === id);
const point = (code) => store.result.issues.find((issue) => issue.code === code);

describe("a point the person checked", () => {
  const { facts } = example("single_wages");
  const shares = { description: "Company shares", kind: "security", reporting: "basis_reported", term: "short", proceeds: "12000", basis: "8500", summary: true };
  const other = { ...shares, description: "Other shares", proceeds: "300", basis: "200" };
  beforeEach(() => load({ facts: { ...structuredClone(facts), situations: { ...facts.situations, sales: true }, sales: [shares, other] } }));
  const code = () => store.result.issues.find((issue) => issue.level === "review" && issue.section === "sales").code;

  it("opens again when an answer behind it changes", () => {
    const about = code();
    expect(isReviewed(point(about))).toBe(false);
    review(point(about), true);
    expect(isReviewed(point(about))).toBe(true);
    set("sales.0.basis", "500");
    expect(isReviewed(point(about))).toBe(false);
    // Typing the old amount again is the same return again.
    set("sales.0.basis", "8500");
    expect(isReviewed(point(about))).toBe(true);
  });

  it("stays when something else changes", () => {
    const about = code();
    review(point(about), true);
    set("you.first_name", "Sam");
    expect(isReviewed(point(about))).toBe(true);
  });
});

describe("a return that was saved by an earlier version", () => {
  const { facts } = example("single_wages");

  it.each([["situations", SITUATIONS], ["screening", SCREENING]])("asks about what is new on the list %s, once", (name, [[key]]) => {
    const lists = listsNow();
    delete lists[name][key];
    load({ facts, app: { lists } });
    expect(step("answers")).toMatchObject({ done: false, detail: "1 question left." });
    expect(store.places.get(point(`list.${name}`))).toEqual({ page: "situations", path: `${name}.${key}`, entry: "" });
    // Another change to the return does not settle it.
    set("you.first_name", "Sam");
    expect(step("answers").done).toBe(false);
    confirmList(name, true);
    expect(step("answers").done).toBe(true);
    load(structuredClone(content()));
    expect(step("answers").done).toBe(true);
    expect(store.facts).toEqual({ ...facts, you: { ...facts.you, first_name: "Sam" } });
  });

  it("asks about both lists when it does not tell what they said", () => {
    load({ facts, app: {} });
    expect(step("answers")).toMatchObject({ done: false, detail: "2 questions left." });
    confirmList("situations", true);
    expect(step("answers")).toMatchObject({ done: false, detail: "1 question left." });
    confirmList("screening", true);
    expect(step("answers").done).toBe(true);
  });

  it("does not count a list whose tick was taken away", () => {
    load({ facts, app: { lists: listsNow() } });
    confirmList("screening", false);
    expect(step("answers")).toMatchObject({ done: false, detail: "1 question left." });
    expect(store.result.issues.filter((issue) => issue.level === "fix").map((issue) => issue.code)).toEqual(["screening.answered"]);
  });
});

describe("the word that the whole return was read", () => {
  const { facts } = example("freelancer_crypto_california");
  /** Opens what was saved in another version of TaxVault, which works out `change` from the same answers. */
  const openElsewhere = (change = () => {}) => {
    load(structuredClone(content()));
    change(store.result.federal);
  };
  const lineOf = (made, form, id) => made.forms.find((entry) => entry.id === form).lines.find((entry) => entry.id === id);
  beforeEach(() => {
    load({ facts, app: { lists: listsNow() } });
    accept(true);
  });

  it("holds for the same answers and the same result", () => {
    openElsewhere();
    expect(step("accepted")).toMatchObject({ done: true, detail: "" });
    set("you.first_name", "Sam");
    expect(step("accepted")).toMatchObject({ done: false, detail: "" });
  });

  it.each([
    ["an amount", (made) => { lineOf(made, "f1040", "16").value = "7698"; }],
    ["a box to tick", (made) => { lineOf(made, "f8949", "A").value = false; }],
    ["a number in a text", (made) => { lineOf(made, "f1040sc", "B").value = "541511"; }],
    ["whose form it is", (made) => { made.forms.find((form) => form.id === "f1040sse").copy = "Your spouse"; }],
    ["whose business it is", (made) => { made.forms.find((form) => form.id === "f1040sc").spouse = true; }],
    ["a form", (made) => { made.forms.find((form) => form.id === "f8995").attach = false; }],
    ["an attached page", (made) => { made.statements.push({ title: "Other income", text: "Prize" }); }],
  ])("does not hold when another version works out something else: %s", (_, change) => {
    openElsewhere(change);
    expect(step("accepted")).toMatchObject({ done: false, detail: expect.stringContaining("The result is not the one you read") });
    accept(true);
    expect(step("accepted")).toMatchObject({ done: true, detail: "" });
  });

  it("holds when another version only uses other words or another order, or has an empty line more", () => {
    openElsewhere((made) => {
      made.filing_need.reasons = ["Other words"];
      made.forms.reverse();
      for (const form of made.forms) {
        Object.assign(form, { name: "Other words", title: "Other words", why: "Other words" });
        for (const line of form.lines) Object.assign(line, { label: "Other words", how: "Other words", ...(line.kind === "text" && { value: line.value.replace(/[a-z]+/gi, "word") }) });
        form.lines.push({ id: "new", label: "New", kind: "money", value: "0", how: "" });
        form.lines.reverse();
      }
    });
    expect(step("accepted")).toMatchObject({ done: true, detail: "" });
  });

  it("reads what earlier versions kept about a result", () => {
    // Saved returns hold this. If it changes, everyone has to read the return again, for a reason that is not true.
    const lines = [{ id: "16", kind: "money", value: "7676" }, { id: "A", kind: "check", value: true }, { id: "B", kind: "text", value: "Box 12, $5,000" }];
    Object.assign(store.result.federal, { forms: [{ id: "f1040", attach: true, copy: "You", spouse: false, lines }], statements: [{ title: "Other income", text: "Prize $300" }] });
    accept(true);
    expect(content().app.accepted.split(".")[1]).toBe("2m4bnb9h1w7wq");
  });

  it("does not hold when the file does not tell which result was read", () => {
    load({ facts, app: { lists: listsNow(), accepted: fingerprint(facts) } });
    expect(step("accepted")).toMatchObject({ done: false, detail: expect.stringContaining("which did not keep the result") });
    accept(true);
    expect(step("accepted")).toMatchObject({ done: true, detail: "" });
  });
});

describe("the steps before a packet", () => {
  it("count a paper that was never entered as a question left", () => {
    const { facts } = example("single_wages");
    const app = { lists: listsNow() };
    load({ facts, app });
    expect(step("answers").done).toBe(true);
    load({ facts: { ...facts, documents: [...facts.documents, { form: "Form W-2", from: "Second job", state: "received" }] }, app });
    expect(step("answers")).toMatchObject({ done: false, detail: "1 question left." });
  });

  it("list every page and paper with entries once", () => {
    load({ facts: example("freelancer_crypto_california").facts });
    const keys = papers().map((paper) => paper.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(step("papers").detail).toBe(`${keys.length} entries left to compare.`);
  });
});

describe("whether the return has to be filed", () => {
  const { facts } = example("single_wages");
  const little = { ...facts, w2: [{ ...facts.w2[0], box1: 5000 }] };

  it("is settled below the filing limit, also when only California is stopped", () => {
    load({ facts: little });
    expect(filingNeed().required || filingNeed().unsure).toBeFalsy();
    load({ facts: { ...little, california: { status: "full_year", renter: "no", health_coverage_all_year: "no", bought_without_tax: "no" } } });
    expect(store.result.issues.filter((issue) => issue.level === "unsupported").map((issue) => issue.section)).toEqual(["california"]);
    expect(filingNeed().required || filingNeed().unsure).toBeFalsy();
  });

  it.each(SCREENING)("is not settled while something stops the return: %s", (key) => {
    load({ facts: { ...little, screening: { ...facts.screening, [key]: true } } });
    expect(federal(["unsupported"])).toHaveLength(1);
    expect(filingNeed()).toMatchObject({ required: false, unsure: true, reasons: [], alone: false });
  });

  it("stays certain for someone who has to file anyway", () => {
    load({ facts: { ...facts, screening: { ...facts.screening, rental: true } } });
    expect(federal(["unsupported"])).toHaveLength(1);
    expect(filingNeed().required).toBe(true);
    expect(filingNeed().unsure).toBeFalsy();
    expect(filingNeed().reasons.join(" ")).toMatch(/above the filing limit/);
  });
});

describe("whether Form 8843 can go by itself", () => {
  const { facts } = example("student_from_india");
  const quiet = { ...facts, situations: { answered: true }, w2: [], interest: [], dividends: [], sales: [], form_1042s: [], documents: [], payments: { ...facts.payments, estimated: [] } };

  it("does when there is nothing else to report", () => {
    load({ facts: quiet });
    expect(filingNeed()).toMatchObject({ required: false, alone: true });
  });

  it("does not when tax or another form has to be sent", () => {
    load({ facts });
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
    const saver = (change) => ({ ...quiet, situations: { answered: true, hsa: true }, hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 0, distributions: 0, qualified_expenses: 0, ...change }] });
    load({ facts: saver({ distributions: 900, qualified_expenses: 900 }) });
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
    expect(filingNeed().reasons.join(" ")).toMatch(/took money out of a health savings account/);
    load({ facts: saver({ your_contributions: 900 }) });
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
    expect(filingNeed().reasons.join(" ")).toMatch(/has to go with a return/);
    // Something that is not covered does not change that.
    load({ facts: { ...saver({ your_contributions: 900 }), screening: { ...quiet.screening, rental: true } } });
    expect(federal(["unsupported"])).toHaveLength(1);
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
  });

  // Work abroad is no stop for a nonresident.
  it.each([
    ...SCREENING.filter(([key]) => key !== "foreign_income").map(([key, label]) => [label, { screening: { ...quiet.screening, [key]: true } }]),
    ["A Form W-2 that never comes", { documents: [{ form: "Form W-2", from: "Example Co", state: "not_coming" }] }],
    ["A Form W-2 with a code that is not covered", { situations: { answered: true, job: true }, w2: [{ owner: "you", employer: "Example Co", box1: "0", box12: [{ code: "A", amount: "100" }] }] }],
    ["A former citizen", { nonresident: { ...quiet.nonresident, ever_citizen: "yes" } }],
  ])("does not when something stops the return: %s", (_, change) => {
    load({ facts: { ...quiet, ...change } });
    expect(federal(["unsupported"])).toHaveLength(1);
    expect(filingNeed()).toMatchObject({ required: false, alone: false });
    expect(filingNeed().reasons.join(" ")).not.toMatch(/only send Form 8843/);
  });

  it("does when only California is stopped", () => {
    load({ facts: { ...quiet, california: { ...quiet.california, health_coverage_all_year: "no" } } });
    expect(store.result.issues.filter((issue) => issue.level === "unsupported")).toHaveLength(1);
    expect(filingNeed()).toMatchObject({ required: false, alone: true });
  });

  /** The questions that the form itself waits for. What it needs from the File page is in words, without a question. */
  const waitsFor = (change) => {
    load({ facts: { ...quiet, ...change }, app: { lists: listsNow() } });
    expect(filingNeed().alone).toBe(true);
    return open8843().flatMap((item) => item.props?.issue.code ?? []);
  };

  it.each([
    ["a paper that is still on its way", { documents: [{ form: "Form W-2", from: "Example Co", state: "waiting" }] }, "documents.waiting"],
    ["a paper that came and is not entered", { documents: [{ form: "Form 1042-S", from: "Example University", state: "received" }] }, "paper.0"],
    ["a paper that may not matter, until the person says so", { documents: [{ form: "Form 1095-C", from: "Example University", state: "received" }] }, "paper.0"],
    ["no word that all income is entered", { choices: { income_complete: false } }, "documents.complete"],
    // The name alone counts as entered, so this one follows on a paper that came.
    ["an entry without its amount", { situations: { answered: true, job: true }, w2: [{ owner: "you", employer: "Example Co" }], documents: [{ form: "Form W-2", from: "Example Co", state: "received" }] }, "w2.0.box1"],
    ["a joint return, which only goes with Form 1040 and all income", { filing: { ...quiet.filing, status: "married_joint" }, residency: { ...quiet.residency, spouse_resident: "yes", spouse_election: "no" } }, "filing.nr_joint"],
  ])("waits for what can mean that it is not enough: %s", (_, change, code) => {
    expect(waitsFor({})).toEqual([]);
    expect(waitsFor(change)).toContain(code);
  });

  it("does not wait for a question about California", () => {
    expect(waitsFor({ california: { ...quiet.california, health_coverage_all_year: "" } })).toEqual([]);
    expect(store.result.issues.filter((issue) => issue.level === "fix").map((issue) => issue.section)).toEqual(["california"]);
  });
});
