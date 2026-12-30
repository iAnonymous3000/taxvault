// The unit tests read the questions from the definitions in sections.js. These tests open the app
// itself and check that a person sees the same questions, and can answer every one of them.
import { isOpen, LISTS, SCREENING, SECTIONS, SITUATIONS } from "../../web/modules/sections.js";
import { showDate } from "../../web/modules/values.js";
import { CASES } from "../unit/cases.mjs";
import { run } from "../unit/engine.mjs";
import { get, onScreen } from "../unit/screen.mjs";
import { expect, kept, open, test, tick } from "./helpers.js";

/** Pages with a design of their own hold these too. */
const OWN = new Set([...SITUATIONS.map(([key]) => `situations.${key}`), ...SCREENING.map(([key]) => `screening.${key}`), "situations.answered", "screening.answered", "choices.income_complete"]);
/** The smaller screens and the other browsers repeat only these. */
const FEW = ["joint_and_everything", "student_from_india", "moved_with_a_business"];
const pages = (facts, result) => SECTIONS.filter((entry) => entry.blocks || entry.list).filter((entry) => isOpen(entry, facts, result));
const lists = (entry) => [entry.list, ...(entry.blocks ?? []).map((block) => block.list)].filter(Boolean).map((name) => LISTS[name]);
const go = async (page, entry) => {
  await page.evaluate((id) => { location.hash = `#/${id}`; }, entry.id);
  await expect(page.locator("h1").first()).toHaveText(entry.title);
};
const box = (page, path) => page.locator(`[data-path="${path}"]`);
/** Tables hold rows of boxes, so they are left out unless `tables` asks for them. */
const paths = (page, tables = false) => page.locator("[data-path]").evaluateAll((all, wanted) =>
  all.filter((element) => (element.classList.contains("rows") && !element.querySelector(":scope > .grid")) === wanted).map((element) => element.dataset.path), tables);

/** Opens one entry of a list, and closes the one that was open. */
async function unfold(page, list, index) {
  const head = page.locator(".paper-head").nth(index);
  if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
}

/** What is on each page is what `onScreen` says, no more and no less. */
async function comparePages(page, facts) {
  const result = run(facts);
  const expected = onScreen(facts, result);
  for (const entry of pages(facts, result)) {
    await go(page, entry);
    const seen = new Set(await paths(page));
    for (const list of lists(entry)) {
      for (let index = 0; index < (facts[list.path] ?? []).length; index += 1) {
        await unfold(page, list, index);
        (await paths(page)).forEach((path) => seen.add(path));
      }
    }
    const wanted = expected.filter(([, , id]) => id === entry.id).map(([path]) => path);
    const shown = new Set([...seen].filter((path) => !OWN.has(path)).map((path) => path.replace(/^(marketplace\.\d+\.\w+)\.\d+$/, "$1")));
    expect([...shown].filter((path) => !wanted.includes(path)), `${entry.id}: on the page only`).toEqual([]);
    expect(wanted.filter((path) => !shown.has(path)), `${entry.id}: missing from the page`).toEqual([]);
  }
}

/** Puts one answer in the way a person would. */
async function put(page, path, def, value) {
  const at = box(page, path);
  if (["yesno", "pick"].includes(def.type)) await at.locator(`input[value="${value}"]`).check();
  else if (def.type === "check") await at.locator("input").setChecked(Boolean(value));
  else if (["select", "owner", "dependent"].includes(def.type)) await at.locator("select").selectOption(String(value));
  else if (def.type === "years") for (const [index, visa] of [...value].reverse().entries()) await at.locator("input").nth(index).fill(visa);
  else if (def.type === "month_list") for (const [month, amount] of value.entries()) await box(page, `${path}.${month}`).locator("input").fill(String(amount));
  else {
    const input = at.locator("input, textarea");
    await input.fill(def.type === "date" ? showDate(String(value)) : String(value));
    await input.blur();
    await expect(at.locator(".error"), path).toHaveCount(0);
  }
}

const blank = (value) => value === undefined || value === null || value === "" || value === false || (Array.isArray(value) && value.every((one) => one === ""));
const same = (now, wanted) => String(now ?? "") === String(wanted ?? "") || (now !== "" && now !== undefined && now !== null && !Array.isArray(wanted) && Number(now) === Number(wanted));

for (const [name, facts] of Object.entries(CASES)) {
  test(`typed in from an empty page: ${name}`, async ({ page }, { project }) => {
    test.skip(project.name !== "desktop" && !FEW.includes(name), "A few returns are enough here");
    test.setTimeout(240_000);
    await open(page, { tax_year: 2026 }, "#/situations");
    for (const group of ["situations", "screening"]) {
      for (const [key, on] of Object.entries(facts[group] ?? {})) if (on === true && OWN.has(`${group}.${key}`)) await box(page, `${group}.${key}`).locator("input").check();
    }
    const now = async () => JSON.parse(await kept(page)).facts;
    for (let round = 0, changed = true; changed; round += 1) {
      expect(round, "the questions never end").toBeLessThan(12);
      changed = false;
      let typed = await now();
      for (const entry of pages(typed, run(typed))) {
        await go(page, entry);
        // Every answer can open more questions on the same page, so look again after each pass.
        for (let again = true; again; ) {
          again = false;
          typed = await now();
          for (const list of lists(entry)) {
            const wanted = facts[list.path] ?? [];
            for (let count = (typed[list.path] ?? []).length; count < wanted.length; count += 1) {
              await page.locator(".papers > button").click();
              again = true;
            }
          }
          typed = await now();
          const parts = lists(entry).length ? lists(entry).flatMap((list) => (typed[list.path] ?? []).map((_, index) => [list, index])) : [];
          for (const part of [null, ...parts]) {
            if (part) await unfold(page, ...part);
            for (const more = page.locator(".folded button", { hasText: /^Add/ }); await more.count(); ) await more.first().click();
            if (part && get(facts, `${part[0].path}.${part[1]}.street`)) await tick(page, "The business address is not my home address");
            typed = await now();
            for (const path of await paths(page, true)) {
              for (let count = (get(typed, path) ?? []).length; count < (get(facts, path) ?? []).length; count += 1) {
                await box(page, path).locator(":scope > button").click();
                again = true;
              }
            }
            typed = await now();
            for (const [path, def, id] of onScreen(typed, run(typed), { unfold: true })) {
              if (id !== entry.id || blank(get(facts, path)) || same(get(typed, path), get(facts, path))) continue;
              const there = def.type === "month_list" ? `${path}.0` : path;
              if (!(await box(page, there).count())) continue;
              await put(page, path, def, get(facts, path));
              again = true;
              typed = await now();
            }
          }
          changed ||= again;
        }
      }
    }
    await page.evaluate(() => { location.hash = "#/documents"; });
    await expect(page.locator("h1").first()).toHaveText("Your documents");
    await expect(page.locator(".documents li, .empty-state").first()).toBeVisible();
    for (const received of await page.getByRole("radio", { name: "Received" }).all()) await received.check();
    await page.evaluate(() => { location.hash = "#/review"; });
    await expect(page.locator("h1").first()).toHaveText("Review");
    if (facts.choices?.income_complete) await box(page, "choices.income_complete").locator("input").check();
    const typed = await now();
    const [mine, theirs] = [run(typed), run(facts)];
    const left = onScreen(typed, mine, { unfold: true }).map(([path]) => path).filter((path) => !blank(get(facts, path)) && !same(get(typed, path), get(facts, path)));
    expect(left, "not typed in").toEqual([]);
    expect(mine.issues.map((issue) => issue.code)).toEqual(theirs.issues.map((issue) => issue.code));
    expect({ federal: mine.federal, california: mine.california }).toEqual({ federal: theirs.federal, california: theirs.california });
    await comparePages(page, typed);
  });
}
