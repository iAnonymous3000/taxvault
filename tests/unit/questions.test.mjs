// Every open item has to lead to its question. The screens also have to notice what the engine
// cannot see: text no box could read, papers that arrived and were never entered, a person who is
// listed twice, and a list with entries that nobody has seen.
import { describe, expect, it } from "vitest";
import { allItems, formOf, isBlank, listsNow, papersOf, questions, questionsOf } from "../../web/modules/questions.js";
import { SCREENING, SCREENING_GROUPS, screenFor, section, SITUATION_GROUPS, SITUATIONS } from "../../web/modules/sections.js";
import { keysAfterRemoval } from "../../web/modules/values.js";
import { CASES, from } from "./cases.mjs";
import { EXAMPLES, example, run } from "./engine.mjs";
import { get, onScreen, put } from "./screen.mjs";

/** What the screens add to the engine's items. The lists were confirmed as they are now, unless `app` says otherwise. */
function own(facts, app = {}, said) {
  const result = run(facts);
  const engine = new Set(result.issues);
  return allItems(facts, { lists: listsNow(), ...app }, result, questions(facts, result), said).filter((item) => !engine.has(item));
}
/** Drawn by the pages with a design of their own. */
const LAST_WORD = ["situations.answered", "screening.answered", "choices.income_complete"];
const EMPTY = { month_list: [], years: ["", "", "", "", "", ""], count: null, check: false, yesno: undefined, pick: undefined, select: undefined, owner: undefined, dependent: undefined };

describe.each(Object.entries(CASES))("the questions of %s", (_, facts) => {
  const result = run(facts);

  it("are the ones on screen", () => {
    const known = new Set([...questions(facts, result).keys()].map((path) => path.replace(/^(marketplace\.\d+\.\w+)\.\d+$/, "$1")));
    const shown = onScreen(facts, result).map(([path]) => path);
    const folded = new Set([...onScreen(facts, result, { unfold: true }).map(([path]) => path), ...LAST_WORD]);
    expect(shown.filter((path) => !known.has(path)), "not known").toEqual([]);
    expect([...known].filter((path) => !folded.has(path)), "not on screen").toEqual([]);
  });

  it("are where the items lead when an answer is taken out", () => {
    const before = new Set(result.issues.map((issue) => issue.code));
    for (const [path, def] of onScreen(facts, result)) {
      if (isBlank(get(facts, path)) || get(facts, path) === false) continue;
      const next = put(facts, path, def.type in EMPTY ? EMPTY[def.type] : "");
      const after = run(next);
      const shown = questions(next, after);
      for (const issue of after.issues.filter((entry) => entry.level === "fix" && !before.has(entry.code))) {
        const [place] = questionsOf(issue, shown, next);
        // "You said you had interest, but nothing is entered" is about a whole page.
        if (!place) expect(issue.code, `${path} leads nowhere`).toMatch(/^situations\.[a-z_0-9]+$/);
        else expect(shown.get(place).page, `${issue.code} leads to ${place}`).toBe(screenFor(issue.section, issue.code));
      }
    }
  });
});

it.each([
  ["single_wages", "digital_asset_answer", "digital.question", "situations"],
  ["family_two_children", "residency.spouse_work_authorized", "residency.spouse_work_authorized", "people"],
  ["student_from_india", "residency.took_green_card_steps", "f8843.steps", "residency"],
])("in %s, a missing %s leads to the page that asks it", (name, path, code, page) => {
  const facts = put(example(name).facts, path, undefined);
  const result = run(facts);
  const shown = questions(facts, result);
  const issue = result.issues.find((entry) => entry.code === code);
  expect(questionsOf(issue, shown, facts)[0]).toBe(path);
  expect(shown.get(path).page).toBe(page);
});

it.each([
  ["a stay that is too long for the treaty", 41, {}, "treaty.0.years"],
  ["a resident who left out the months", null, { exempt_years_before: 5, prior1_exempt: "all", prior2_exempt: "all", resident_last_year: "yes", moved_away: "no" }, "treaty.0.months"],
])("%s leads to the months of the claim", (_, months, residency, code) => {
  const path = "nonresident.treaty.0.months_claimed_before";
  const facts = put(from("student_with_treaty", { residency }), path, months);
  const result = run(facts);
  const issue = result.issues.find((entry) => entry.code === code);
  expect(issue.level).toBe("fix");
  expect(questionsOf(issue, questions(facts, result), facts)).toEqual([path]);
});

it("a treaty claim that is the only place of an income says so, because the income would go with it", () => {
  const { hint, options } = section("treaty").blocks[1].fields[0].columns.find(({ key }) => key === "entered");
  const said = Object.fromEntries(options.map(([entered]) => [entered, hint({ entered })]));
  expect(said.nowhere).toBe("Then it is only here. If you lower this claim or take it out, enter that income where it belongs.");
  for (const place of ["w2", "form1042s", "other_income", "business"]) expect(said[place], place).toBe("TaxVault takes it out there.");
  expect(hint({})).toBe("TaxVault takes it out there.");
});

describe("papers on the list", () => {
  const { facts } = example("single_wages");
  const listed = (...papers) => ({ ...facts, documents: [...facts.documents, ...papers] });
  const states = (all, said) => papersOf(all, said).map((paper) => paper.state);
  const second = { form: "Form W-2", from: "Second job", state: "received" };

  it("are all entered in the examples", () => {
    for (const name of EXAMPLES) expect(own(example(name).facts), name).toEqual([]);
  });

  it("keep the return open when they came and were never entered", () => {
    expect(states(listed(second))).toEqual(["entered", "missing"]);
    const [item, ...more] = own(listed(second));
    expect(more).toEqual([]);
    expect(item).toMatchObject({ level: "fix", section: "wages", title: "Form W-2 from Second job is not entered yet" });
    expect(item.detail).toContain("You marked 2 papers of this kind as received, and 1 is entered.");
    // One entry accounts for one paper, so a tick is not enough here.
    expect(item).not.toHaveProperty("confirm");
    expect(states(listed(second), () => true)).toEqual(["entered", "missing"]);
    expect(states({ ...listed(second), w2: [...facts.w2, { owner: "you", employer: "Second Job, Inc.", box1: 10000 }] })).toEqual(["entered", "entered"]);
    for (const state of ["waiting", "not_coming"]) expect(states(listed({ ...second, state }))).toEqual(["entered", ""]);
  });

  it("do not count an entry that has nothing in it", () => {
    expect(states({ ...listed(second), w2: [...facts.w2, { owner: "you", states: [{}] }] })).toEqual(["entered", "missing"]);
  });

  it("can be settled by the person where TaxVault cannot tell", () => {
    const other = listed({ form: "Statement from my bank", from: "", state: "received" });
    const [item] = own(other);
    expect(item).toMatchObject({ level: "fix", section: "review", confirm: 1, title: 'Is everything on "Statement from my bank" entered?' });
    expect(own(other, {}, (index) => index === 1)).toEqual([]);
    const loan = listed({ form: "Form 1098-E", from: "Lender", state: "received" });
    expect(own(loan)[0]).toMatchObject({ section: "adjustments", confirm: 1 });
    expect(own(put(loan, "adjustments.student_loan_interest", 300))).toEqual([]);
  });

  it("are noticed in test returns that list a paper and leave it out", () => {
    const found = Object.fromEntries(Object.entries(CASES).map(([name, entry]) => [name, own(entry).map((item) => item.code)]).filter(([, codes]) => codes.length));
    expect(found).toEqual({
      two_students_with_children: ["paper.3"], both_disabled_for_a_while: ["paper.3"], student_with_forms_1042s: ["paper.2"],
      au_pair: ["paper.0", "paper.1", "paper.2", "paper.3"], couple_with_a_treaty: ["paper.3"],
    });
  });

  it.each([
    ["Form W-2", "W-2"], ["Form W-2 from a second job", "W-2"], ["w2", "W-2"], ["W-2c", "W-2"], ["Form W-2G", "W-2G"], ["form 1099 int", "1099-INT"], ["1099-int", "1099-INT"], ["1099INT", "1099-INT"], ["1098 from the bank", "1098"], ["W 2", "W-2"],
    ["Form 1099-B or 1099-DA", "1099-B"], ["SSA-1099", "SSA-1099"], ["Form 1042-S", "1042-S"], ["Form 1098", "1098"], ["Form 1098-VLI", "1098-VLI"], ["Statement from my bank", ""], ["", ""],
  ])('knows "%s" as %s', (name, form) => expect(formOf(name)).toBe(form));
});

describe("text that no box can read", () => {
  const { facts } = example("single_wages");

  it("keeps the return open, with the text and the box", () => {
    const [item, ...more] = own(facts, { unread: { "w2.0.box4": "46,50" } });
    expect(more).toEqual([]);
    expect(item).toMatchObject({ level: "fix", section: "wages", path: "w2.0.box4", title: 'TaxVault cannot read the amount "46,50"' });
    expect(item.detail).toContain('It is in the box "Social Security tax withheld" of Example Co.');
  });

  it("is not also called an empty box", () => {
    const open = put(facts, "you.date_of_birth", "");
    const result = run(open);
    const items = allItems(open, { lists: listsNow(), unread: { "you.date_of_birth": "31/31/1990" } }, result, questions(open, result));
    expect(result.issues.filter((issue) => issue.code === "people.you.dob")).toHaveLength(1);
    expect(items.filter((issue) => issue.level === "fix").map((issue) => issue.code)).toEqual(["unread.you.date_of_birth"]);
  });

  it("holds up only the estimate when it is a California answer", () => {
    const mover = example("moved_to_california").facts;
    const [item] = own(mover, { unread: { "california.part_wages": "40,00" } });
    expect(item).toMatchObject({ level: "fix", section: "california", path: "california.part_wages" });
  });

  it("does not count on a page that is closed", () => {
    expect(own(facts, { unread: { "education.0.qualified_expenses": "12,3" } })).toEqual([]);
  });

  it("follows its entry when another one is removed", () => {
    const kept = { "w2.0.box1": "a", "w2.1.box1": "b", "w2.2.states.0.wages": "c", "w2.10.box1": "d", "interest.1.taxable": "e" };
    expect(keysAfterRemoval(kept, "w2", 1)).toEqual({ "w2.0.box1": "a", "w2.1.states.0.wages": "c", "w2.9.box1": "d", "interest.1.taxable": "e" });
    expect(keysAfterRemoval({ "w2.2.states.0.wages": "c", "w2.2.states.1.wages": "f" }, "w2.2.states", 0)).toEqual({ "w2.2.states.0.wages": "f" });
  });
});

describe("a person who is listed twice", () => {
  const { facts } = example("family_two_children");
  const [child] = facts.dependents;
  const codes = (...dependents) => own({ ...facts, dependents }).map((item) => item.code);

  it("keeps the return open", () => {
    expect(codes(child, { ...child })).toEqual(["same_person.1"]);
    expect(codes(child, { ...child, first_name: " KAI", last_name: "sample" })).toEqual(["same_person.1"]);
    expect(own({ ...facts, dependents: [{ ...child, ...facts.you }] }).map((item) => item.code)).toEqual(["same_person.0"]);
  });

  it("is not a twin, a namesake or a blank row", () => {
    expect(codes(child, { ...child, first_name: "Kim" })).toEqual([]);
    expect(codes(child, { ...child, date_of_birth: "2019-05-02" })).toEqual([]);
    expect(codes({ ...child, first_name: "", date_of_birth: "" }, { ...child, first_name: "", date_of_birth: "" })).toEqual([]);
  });
});

describe("a list that was confirmed in an earlier version", () => {
  const { facts } = example("single_wages");
  const entries = [...SITUATIONS.map((entry) => ["situations", ...entry]), ...SCREENING.map((entry) => ["screening", ...entry])];
  const earlier = (name, change) => {
    const lists = listsNow();
    change(lists[name]);
    return { lists };
  };

  it.each(entries)("is open again when %s.%s is new", (name, key, label) => {
    const items = own(facts, earlier(name, (list) => { delete list[key]; }));
    expect(items).toMatchObject([{ level: "fix", paths: [`${name}.${key}`, `${name}.answered`] }]);
    expect(items[0].detail).toContain(`"${label}"`);
    expect(screenFor(items[0].section, items[0].code)).toBe("situations");
  });

  /** What `look` finds while an entry of a list says something else. */
  const reworded = (entry, words, look) => {
    const before = [...entry];
    try {
      Object.assign(entry, words);
      return look();
    } finally {
      entry.splice(0, entry.length, ...before);
    }
  };

  it.each([["situations", "label", 1, SITUATIONS], ["situations", "form", 2, SITUATIONS], ["screening", "label", 1, SCREENING], ["screening", "hint", 2, SCREENING]])("is open again when on the list %s the %s of an entry says something else", (name, _, part, list) => {
    const lists = listsNow();
    const entry = list.find((words) => words[part]);
    const label = part === 1 ? `${entry[1]}, and one more thing` : entry[1];
    const items = reworded(entry, { [part]: `${entry[part]}, and one more thing` }, () => own(facts, { lists }));
    expect(items).toMatchObject([{ paths: [`${name}.${entry[0]}`, `${name}.answered`], detail: expect.stringContaining(`"${label}"`) }]);
  });

  it("reads what earlier versions kept about an entry", () => {
    // Saved returns hold these. If one changes, all of them are asked about every entry again.
    const kept = (words) => reworded(SCREENING[0], words, () => listsNow().screening[SCREENING[0][0]]);
    expect(kept({ 1: "Rent from a home", 2: "Also from a room" })).toBe("22011l33qgyeb");
    expect(kept({ 1: "Rent from a home", 2: undefined })).toBe("gf59ib8twlte");
  });

  it("names a few of many changes, and leads to all of them in the order of the page", () => {
    const keys = SCREENING_GROUPS.flatMap(([, group]) => group).slice(0, 9);
    const [item] = own(facts, earlier("screening", (list) => { for (const key of keys) delete list[key]; }));
    expect(item.detail).toContain(`"${SCREENING.find(([key]) => key === keys[2])[1]}" and 6 more. `);
    expect(item.paths).toEqual([...keys.map((key) => `screening.${key}`), "screening.answered"]);
  });

  it("is open again as a whole when the return does not tell what it said", () => {
    const items = own(facts, { lists: undefined });
    expect(items.map((item) => item.paths)).toEqual([["situations.answered"], ["screening.answered"]]);
    expect(items.map((item) => item.detail)).toEqual([0, 1].map(() => expect.stringContaining("It may have new entries")));
  });

  it("stays confirmed when an entry is gone, and while nothing has changed", () => {
    expect(own(facts)).toEqual([]);
    expect(own(facts, earlier("screening", (list) => { list.prepared_by_now = "old words"; }))).toEqual([]);
  });

  it("is asked for once when it was never confirmed", () => {
    const open = { ...facts, situations: { ...facts.situations, answered: false }, screening: { ...facts.screening, answered: false } };
    expect(own(open, { lists: {} })).toEqual([]);
    expect(run(open).issues.filter((item) => item.level === "fix").map((item) => item.code).sort()).toEqual(["screening.answered", "situations.answered"]);
  });
});

it("shows every situation under one heading", () => {
  for (const [groups, list] of [[SITUATION_GROUPS, SITUATIONS], [SCREENING_GROUPS, SCREENING]]) {
    expect(groups.flatMap(([, keys]) => keys).sort()).toEqual(list.map(([key]) => key).sort());
  }
});
