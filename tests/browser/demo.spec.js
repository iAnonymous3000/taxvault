// The demo for the website: the whole app with made-up people, in which nobody can enter anything.
// The workflow that publishes it runs these tests on the finished files too.
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { DEMO } from "../../playwright.config.js";
import { EXAMPLES } from "../../web/modules/pages.js";
import { isOpen, SECTIONS } from "../../web/modules/sections.js";
import { example, expect, filesHere, goTo, heading, kept, load, savedPages, test, type } from "./helpers.js";

const MARK = "REVIEW COPY, DO NOT FILE";
/** Everything that takes an answer or a file, unless it is closed. Safari puts a suggestion into a closed box too. */
const OPEN_BOX = "input:not([readonly], :disabled, [data-view]), input[list], textarea:not([readonly]), select:not(:disabled), [contenteditable]";
const visit = (page, hash) => load(page, `${DEMO}#/${hash}`);

/** The return and the numbers for the PDF, as the app has them. */
const state = (page) => page.evaluate(async () => {
  const store = await import(new URL("modules/store.js", document.baseURI).href);
  return JSON.stringify([store.content(), store.identity]);
});
const stored = (page) => page.evaluate(() => [Object.entries(sessionStorage), Object.entries(localStorage), document.cookie]);

/** Opens everything that is folded on this page, one entry after the other, and counts the boxes and those of them that are open. */
const boxesOf = (page) => page.evaluate(async (open) => {
  const drawn = () => new Promise((done) => { setTimeout(done, 20); });
  const count = { all: 0, open: [] };
  const papers = document.querySelectorAll("main .paper-head").length;
  for (let n = 0; n < Math.max(1, papers); n += 1) {
    const paper = document.querySelectorAll("main .paper-head")[n];
    if (paper?.ariaExpanded === "false") paper.click();
    await drawn();
    for (let folded = document.querySelector("main .folded button"); folded; folded = document.querySelector("main .folded button")) {
      folded.click();
      await drawn();
    }
    count.all += document.querySelectorAll("input, select, textarea").length;
    count.open.push(...[...document.querySelectorAll(open)].map((box) => box.outerHTML.slice(0, 160)));
  }
  return count;
}, OPEN_BOX);

/** The pages that this return has. The app itself says which, and the list here says that none is left out. */
async function pagesOf(page, facts) {
  const result = await page.evaluate(async () => JSON.parse(JSON.stringify((await import(new URL("modules/store.js", document.baseURI).href)).store.result)));
  return SECTIONS.filter((entry) => isOpen(entry, facts, result));
}

test.describe("the demo", () => {
  test.describe.configure({ mode: "parallel" });
  test.use({ baseURL: DEMO });

  test("says what it is, and has no way to start or open a return", async ({ page }) => {
    await visit(page, "start");
    await expect(page).toHaveTitle("TaxVault 2026 demo");
    const main = page.locator("main");
    for (const words of ["This is a demo with made-up people", "No tax professional has reviewed TaxVault yet", "nothing from this demo can be filed", "A tax professional and a privacy expert have to review TaxVault"]) await expect(main).toContainText(words);
    await expect(main.getByRole("link", { name: "on GitHub" })).toHaveAttribute("href", "https://github.com/iAnonymous3000/taxvault");
    for (const name of [/Start a return/, /Continue your return/, /Open a saved file/]) await expect(page.getByText(name)).toHaveCount(0);
    await expect(main.getByRole("link", { name: "you can check that yourself" })).toHaveAttribute("href", "#/privacy");
    await expect(main.getByRole("button", { name: EXAMPLES[0][1] })).toBeVisible();
  });

  for (const [id, name] of EXAMPLES) {
    test(`shows every page of an example and changes nothing: ${name}`, async ({ page }) => {
      const { facts, name: title } = await example(id);
      await visit(page, "start");
      await page.getByRole("button", { name }).click();
      await heading(page, "Your return, line by line");
      const before = await state(page);
      expect(JSON.parse(before)[0].facts).toEqual(facts);

      const pages = await pagesOf(page, facts);
      expect(pages.length).toBeGreaterThan(12);
      let boxes = 0;
      for (const { id: here, title: words } of pages) {
        await goTo(page, here);
        if (here !== "start") {
          await heading(page, words);
          await expect(page.locator(".demo-note")).toContainText("You cannot enter or file anything here");
        }
        await expect(page.getByRole("button", { name: /^(Save|Open|Clear|Close the example)$/, includeHidden: true })).toHaveCount(0);
        await expect(page.locator(".save-status")).toHaveText(`Demo: ${title}`);
        const { all, open } = await boxesOf(page);
        expect(open, here).toEqual([]);
        boxes += all;
      }
      // A page that shows no boxes at all would prove nothing.
      expect(boxes).toBeGreaterThan(100);

      await goTo(page, "file");
      await expect(page.locator("main")).toContainText("every PDF is a review copy with a mark across each page");
      await expect(page.getByRole("button", { name: "Make the return" })).toBeDisabled();
      for (const voucher of await page.getByRole("button", { name: "Make a voucher for a check" }).all()) await expect(voucher).toBeDisabled();
      await page.getByRole("button", { name: "Make a review copy" }).click();
      const printed = await savedPages(page);
      expect(printed.length).toBeGreaterThan(1);
      expect(printed.filter((text) => !text.includes(MARK))).toEqual([]);

      expect(await state(page)).toBe(before);
      expect(await stored(page)).toEqual([[], [], ""]);
    });
  }

  test("takes no key, no click and no event from a page", async ({ page }) => {
    await visit(page, "wages");
    await heading(page, "Wages");
    const before = await state(page);
    const box = page.locator('main input[type="text"]').first();
    const text = await box.inputValue();
    await box.focus();
    await page.keyboard.type("123");
    await expect(box).toHaveValue(text);
    for (const here of ["residency", "people", "situations", "documents", "wages", "sales", "review", "file"]) {
      await goTo(page, here);
      await page.locator("main .paper-head").first().click({ timeout: 300 }).catch(() => {});
      // Every button, and then what a password manager or another extension does to a box.
      await page.evaluate(() => {
        for (const button of document.querySelectorAll("main button, .top button")) button.click();
        for (const item of document.querySelectorAll("input, select, textarea")) {
          item.click();
          if (item.type === "file") continue;
          item.value = item.tagName === "SELECT" ? item.options[item.options.length - 1].value : "12345";
          for (const kind of ["input", "change", "blur"]) item.dispatchEvent(new Event(kind, { bubbles: true }));
        }
        for (const form of document.querySelectorAll("form")) form.requestSubmit();
      });
      expect(await state(page), here).toBe(before);
      await expect(page.getByRole("dialog", { name: /Save|Open|Clear|Replace/ })).toHaveCount(0);
    }
    expect(await stored(page)).toEqual([[], [], ""]);
  });

  test("refuses every change that the app itself can make", async ({ page }) => {
    await visit(page, "wages");
    await heading(page, "Wages");
    const before = await state(page);
    const refused = await page.evaluate(async () => {
      const store = await import(new URL("modules/store.js", document.baseURI).href);
      store.set("you.first_name", "Me");
      store.setUnread("w2.0.box1", "19,50", "");
      store.add("w2", { employer: "Mine" });
      store.remove("w2", 0, "Form W-2");
      store.mark("checked", "w2.0", {}, true);
      store.markPaper(0, true);
      store.confirmList("situations", false);
      store.accept(true);
      store.setIdentity("ssn", "123-45-6789");
      store.clearAll();
      try { store.load({ facts: { tax_year: 2026 } }); } catch (error) { return error.message; }
      return "";
    });
    expect(refused).toBe("The demo opens its own examples only.");
    expect(await state(page)).toBe(before);
    await expect(page.getByRole("button", { name: /W-2 Example Co/ })).toBeVisible();
  });

  test("never shows an empty return, or one that something else left in the tab", async ({ page }) => {
    const left = [["taxvault-2026", JSON.stringify({ facts: { tax_year: 2026, you: { first_name: "Planted" } }, app: {} })], ["taxvault:draft:session:2025", "{}"]];
    await page.addInitScript((entries) => { for (const [key, value] of entries) sessionStorage.setItem(key, value); }, left);
    const { name } = await example(EXAMPLES[0][0]);
    for (const [here, words] of [["people", "You and your household"], ["wages", "Wages"], ["file", "File"], ["return/f1040/16", "Your return, line by line"]]) {
      await visit(page, here);
      // Safari's engine complains when a page is left while it still starts its PDF reader.
      await expect.poll(() => page.evaluate(async () => {
        const { files } = await import(new URL("modules/files.js", document.baseURI).href);
        return files.needed > 0 && files.here === files.needed;
      })).toBe(true);
      await page.reload();
      await heading(page, words);
      await expect(page.locator(".save-status")).toHaveText(`Demo: ${name}`);
      expect(await state(page)).not.toContain("Planted");
    }
    expect((await stored(page))[0].sort()).toEqual(left);
  });

  test("stays locked when the browser still has the first page of another version", async ({ page }) => {
    // Here it is the first page of the app.
    let given = 0;
    await page.route(DEMO, async (route) => { given += 1; await route.fulfill({ contentType: "text/html", body: await readFile("web/index.html", "utf8") }); });
    await visit(page, "people");
    expect(given).toBe(1);
    await expect(page.locator(".demo-note")).toBeVisible();
    expect((await boxesOf(page)).open).toEqual([]);
  });

  test("works without the internet, as its page about privacy says", async ({ page, context }) => {
    await visit(page, "privacy");
    await expect(page.locator("main")).toContainText("It stores nothing in your browser.");
    await filesHere(page);
    await context.setOffline(true);
    await page.locator("main").getByRole("link", { name: "an example" }).click();
    await page.getByRole("button", { name: EXAMPLES[4][1] }).click();
    await heading(page, "Your return, line by line");
    await goTo(page, "file");
    await page.getByRole("button", { name: "Make a review copy" }).click();
    expect((await savedPages(page)).every((text) => text.includes(MARK))).toBe(true);
  });

  test("can be read by everyone and fits every screen", async ({ page, isMobile }) => {
    for (const here of ["start", "residency", "people", "documents", "wages", "return", "review", "file", "privacy", "about"]) {
      await visit(page, here);
      await expect(page.locator("h1").first()).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((v) => `${here}: ${v.id} ${v.nodes[0].html.slice(0, 160)}`)).toEqual([]);
      // The start page and the note above the others are what differs from the app.
      const usual = page.viewportSize();
      for (const width of isMobile || !["start", "wages", "privacy"].includes(here) ? [usual.width] : [320, 820, 1180, usual.width]) {
        await page.setViewportSize({ ...usual, width });
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${here} at ${width} scrolls sideways`).toBeLessThanOrEqual(width);
      }
    }
  });
});

test("the app itself starts empty, takes answers and keeps them", async ({ page }) => {
  await load(page, "/");
  await expect(page).toHaveTitle("TaxVault 2026");
  await expect(page.locator("main")).not.toContainText("demo");
  await expect(page.getByRole("button", { name: "Open a saved file" })).toBeEnabled();
  await page.getByRole("link", { name: "Start a return" }).click();
  await heading(page, "Which return you file");
  await expect(page.locator(".demo-note")).toHaveCount(0);
  await goTo(page, "people");
  await type(page, "First name", "Robin");
  expect(JSON.parse(await kept(page)).facts.you.first_name).toBe("Robin");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(await page.locator(OPEN_BOX).count()).toBeGreaterThan(5);
});
