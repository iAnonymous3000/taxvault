import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { test as plain } from "@playwright/test";
import { answer, choose, clear, example, expect, goTo, heading, kept, load, open, openFile, openPaper, scan, test, tick, type } from "./helpers.js";

const freelancer = await example("freelancer_crypto_california");
const family = await example("family_two_children");
const student = await example("student_from_india");

test.describe("which return", () => {
  test("a student in the first five years is told to file Form 1040-NR, and why", async ({ page }) => {
    await open(page, { tax_year: 2026 }, "#/residency");
    await choose(page, /^Neither of these/);
    await type(page, "Days in 2026", "360");
    await type(page, "Days in 2025", "350");
    await type(page, "Days in 2024", "340");
    await choose(page, /^F, J, M or Q student/);
    await type(page, "Calendar years before 2026", "3");
    await answer(page, /hold that status for all of your 2026 days/, "Yes");
    await expect(page.locator(".verdict")).toContainText("You file Form 1040-NR as a nonresident.");
    await expect(page.locator(".verdict")).toContainText("calendar year 4 in student status");
    // The sixth year flips the result, with the reason on screen.
    await type(page, "Calendar years before 2026", "5");
    await expect(page.locator(".verdict")).not.toContainText("1040-NR as a nonresident");
  });

  test("changing status in the year stops the return and says why", async ({ page }) => {
    await open(page, (await example("changed_visa_midyear")).facts, "#/residency");
    await expect(page.locator(".verdict")).toContainText("dual-status year, which TaxVault does not prepare");
    await page.goto("/#/file");
    await expect(page.getByRole("button", { name: "Make the return" })).toHaveCount(0);
  });
});

test("a situation TaxVault does not cover blocks the packet", async ({ page }) => {
  await open(page, freelancer.facts, "#/situations");
  await tick(page, "Rent from a home, land, equipment");
  await expect(page.getByText("You had rental property")).toBeVisible();
  await page.goto("/#/file");
  await expect(page.locator(".gate")).toContainText("You had rental property. Use a preparer or full tax software");
  await expect(page.getByRole("button", { name: "Make the return" })).toBeDisabled();
});

test("draft IRS forms keep the packet a review copy", async ({ page }) => {
  await open(page, freelancer.facts, "#/file");
  await expect(page.locator(".gate")).toContainText("only a draft of Form 8949 and Form 8995");
  await page.getByRole("button", { name: "Make a review copy" }).click();
  await expect(page.getByText("Review copy", { exact: false }).first()).toBeVisible();
  await expect(page.locator(".pdf-ready")).toContainText("17 pages");
});

test("the steps for each way to file can be read on every screen", async ({ page }) => {
  await open(page, family.facts, "#/file");
  for (const [way, words] of [["Online, free, on the IRS website", "your return was accepted"], ["On paper, by mail", "Sign and date page 2. Both of you sign"], ["With a preparer or other software", "preparer"]]) {
    await page.getByRole("button", { name: way }).click();
    const steps = page.locator("ol.how");
    await expect(steps).toBeVisible();
    await expect(steps).toContainText(words);
  }
});

test("a line opens to its explanation and leads to its sources", async ({ page }) => {
  await open(page, freelancer.facts, "#/return");
  await page.getByRole("button", { name: /23 Other taxes/ }).click();
  await page.getByRole("link", { name: "Schedule 2, line 21" }).click();
  await expect(page.getByRole("heading", { name: "Additional Taxes" })).toBeVisible();
  await expect(page.locator('[data-line="21"] .line-how')).toBeVisible();
  await page.goto("/#/return/ws_qdcg/25");
  await expect(page.getByRole("heading", { name: "Qualified Dividends and Capital Gain Tax Worksheet" })).toBeVisible();
});

test("an address that cannot be read opens a page, not an error", async ({ page }) => {
  await open(page, family.facts, "#/%");
  await heading(page, /^Prepare your 2026 federal tax return/);
  await goTo(page, "wages");
  await heading(page, "Wages");
  await goTo(page, "%");
  await heading(page, /^Prepare your 2026 federal tax return/);
  await goTo(page, "wages/%E0%A4%A");
  await heading(page, "Wages");
});

test("a school's address in several lines is kept as one, and its box shows all of it", async ({ page }) => {
  await open(page, student.facts, "#/nonresident");
  const school = page.getByLabel("School or institution, with address and phone");
  await school.fill("\nExample State University,\nDepartment of Electrical Engineering\n1234 College Way West\nColumbus OH 43201\n614-555-0100\n");
  await school.blur();
  const line = "Example State University, Department of Electrical Engineering, 1234 College Way West, Columbus OH 43201, 614-555-0100";
  await expect(school).toHaveValue(line);
  expect(JSON.parse(await kept(page)).facts.nonresident.school).toBe(line);
  expect(await school.evaluate((box) => [box.scrollWidth - box.clientWidth, box.scrollHeight - box.clientHeight])).toEqual([0, 0]);
});

test("an amount that cannot be read is refused, not guessed", async ({ page }) => {
  await open(page, freelancer.facts, "#/wages");
  await type(page, "2 Federal income tax", "19,50");
  await expect(page.getByText("Enter an amount such as 1,234.56")).toBeVisible();
  await expect(page.getByLabel("2 Federal income tax")).toHaveAttribute("aria-invalid", "true");
  expect(JSON.parse(await kept(page)).facts.w2[0].box2).toBe("");
});

test("a removed paper can be put back", async ({ page }) => {
  await open(page, freelancer.facts, "#/interest");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Harbor Bank removed.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /Harbor Bank/ })).toBeVisible();
  // Undo brings back the whole return, so the offer ends as soon as something else is typed.
  await page.getByRole("button", { name: /Harbor Bank/ }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.evaluate(() => { location.hash = "#/wages"; });
  await type(page, "2 Federal income tax", "19,000");
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("saving and opening the encrypted file", async ({ page }) => {
  await open(page, freelancer.facts, "#/review");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Passphrase", { exact: true }).fill("short");
  await dialog.getByRole("button", { name: "Save the file" }).click();
  await expect(dialog.getByText("Use at least 12 characters")).toBeVisible();
  await dialog.getByLabel("Passphrase", { exact: true }).fill("four plain words here");
  await dialog.getByLabel("Passphrase again").fill("four plain words here");
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save the file" }).click()]);
  const path = await download.path();
  expect(await readFile(path, "utf8")).not.toContain("Harbor Bank");
  // The browser can refuse a download without a word, so only the person can say that the file is there.
  await expect(page.locator(".save-status")).toHaveText("Kept in this tab only");
  await dialog.getByRole("button", { name: "The file is there" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".save-status")).toHaveText("Saved to your file");

  await load(page, "/");
  await page.getByRole("button", { name: "Open a saved file" }).click();
  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({ name: "my.taxvault", mimeType: "application/json", buffer: await readFile(path) });
  await page.getByRole("dialog").getByLabel("Passphrase").fill("four plain words there");
  await page.getByRole("button", { name: "Open the file" }).click();
  await expect(page.getByText("That passphrase does not open this file")).toBeVisible();
  await page.getByRole("dialog").getByLabel("Passphrase").fill("four plain words here");
  await page.getByRole("button", { name: "Open the file" }).click();
  await heading(page, "Review");
  await expect(page.locator(".result-line")).toContainText("$9,089");
});

test("importing sales from a file shows totals before anything is added", async ({ page }) => {
  await open(page, { ...family.facts, sales: [], situations: { ...family.facts.situations, sales: true } }, "#/sales");
  await page.getByRole("button", { name: "Import many sales from a file" }).click();
  const csv = "Asset,Date Acquired,Date Sold,Proceeds,Cost Basis\n0.1 BTC,2024-01-05,2026-02-01,\"9,000.129\",4500\nETH,1/2/2026,3/4/2026,100,";
  await page.locator('.importer input[type="file"]').setInputFiles({ name: "trades.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByRole("button", { name: /^Add/ })).toBeDisabled();
  await page.getByLabel("These are").selectOption("digital");
  await page.getByLabel("The broker sent").selectOption("not_reported");
  await expect(page.locator(".totals")).toContainText("$9,100.13");
  await expect(page.locator(".totals")).toContainText("Without a cost");
  await expect(page.locator(".totals")).toContainText("0.1 BTC, bought on January 5, 2024 and sold on February 1, 2026");
  await page.getByRole("button", { name: "Add 2 sales" }).click();
  await expect(page.locator(".paper")).toHaveCount(2);
  // The sale with no cost stays open until the person enters one.
  await expect(page.locator(".paper").nth(1)).toContainText("left");
});

test("a number clicked in a document fills the box", async ({ page, isMobile }) => {
  test.skip(isMobile, "The document sits beside the form on wide screens");
  const { PDFDocument, StandardFonts } = await import("../../web/vendor/pdf-lib.js");
  const paper = await PDFDocument.create();
  const sheet = paper.addPage([400, 300]);
  const font = await paper.embedFont(StandardFonts.Helvetica);
  sheet.drawText("61,234.50", { x: 200, y: 200, size: 14, font });
  sheet.drawText("Form 1099-INT, 2026", { x: 200, y: 100, size: 14, font });
  await open(page, freelancer.facts, "#/wages");
  await page.getByRole("button", { name: "Your document" }).click();
  await page.locator('.paper-pane input[type="file"]').setInputFiles({ name: "w2.pdf", mimeType: "application/pdf", buffer: Buffer.from(await paper.save()) });
  await page.getByLabel("1 Wages, tips").click();
  await expect(page.locator(".paper-pane")).toContainText("Click a number to put it in 1 Wages".replace("1 ", ""));
  await page.getByRole("button", { name: "Use 61,234.50" }).click();
  await expect(page.getByLabel("1 Wages, tips")).toHaveValue("61,234.50");
  // The form's name and the year are not amounts.
  await expect(page.locator(".pdf-number")).toHaveCount(1);
  // On another page, the number has nowhere to go until a box is chosen there.
  await page.evaluate(() => { location.hash = "#/interest"; });
  await heading(page, "Interest");
  await expect(page.locator(".paper-pane")).toContainText("Click into an amount box first");
  await type(page, "4 Federal income tax withheld", "12");
  await page.getByLabel("1 Interest income").click();
  await page.getByRole("button", { name: "Use 61,234.50" }).click();
  const { facts } = JSON.parse(await kept(page));
  expect([facts.w2[0].box1, facts.interest[0].taxable, facts.interest[0].federal_withheld]).toEqual(["61234.50", "61234.50", "12"]);
});

// Playwright's recording asks for a picture once more. The page refuses that, and it would count as a mistake in `test`.
plain("a document that cannot be shown says so", async ({ page }) => {
  await open(page, freelancer.facts, "#/wages");
  const pane = page.locator(".paper-pane");
  // A damaged scan would be an empty page, and a picture that the browser does not know an empty frame.
  await openFile(page, "scan.pdf", await scan("JPXDecode", { data: "AAAA" }));
  await expect(pane).toContainText("TaxVault cannot show everything on this page.");
  await openFile(page, "scan.tiff", "not a picture", "image/tiff");
  await expect(pane).toContainText("Your browser cannot show this picture.");
  await expect(pane.locator("img")).toHaveCount(0);
  await openPaper(page);
  await expect(pane.getByRole("alert")).toHaveCount(0);
  // The reader needs this function. In a browser without it, the drawing fails at once, also for a good scan.
  await page.evaluate(() => { delete Map.prototype.getOrInsertComputed; });
  await openFile(page, "fax.pdf", await scan("CCITTFaxDecode"));
  await expect(pane.locator(".paper-name")).toContainText("fax.pdf");
  await expect(pane).toContainText("TaxVault cannot show everything on this page.");
});

test("a document leaves the screen when it is closed, and with Clear", async ({ page }) => {
  await open(page, freelancer.facts, "#/wages");
  await openPaper(page);
  const pane = page.locator(".paper-pane");
  await pane.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".pdf-page")).toHaveCount(0);
  await expect(pane.getByText("Open a document")).toBeVisible();
  // A file that is no PDF does not keep the next one from opening, and that one does not stay behind on a shared computer.
  await pane.locator('input[type="file"]').setInputFiles({ name: "w2.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a PDF") });
  await expect(pane.getByText("This file could not be opened")).toBeVisible();
  await openPaper(page);
  const sheet = page.getByRole("dialog", { name: "Your return so far" });
  if (await sheet.isVisible()) await sheet.locator(".over-top").getByRole("button", { name: "Close" }).click();
  await clear(page);
  await expect(page.getByRole("link", { name: "Start a return" })).toBeVisible();
  await expect(page.locator(".pdf-page")).toHaveCount(0);
  await goTo(page, "wages");
  await heading(page, "Wages");
  await expect(page.locator(".pdf-page")).toHaveCount(0);
});

test("examples open and close without touching anything saved", async ({ page }) => {
  await load(page, "/");
  await page.getByRole("button", { name: "A retired couple" }).click();
  await heading(page, "Your return, line by line");
  await expect(page.getByText("Example: A retired couple")).toBeVisible();
});

const PAGES = ["start", "residency", "people", "situations", "documents", "wages", "business", "interest", "dividends", "sales", "digital_income", "payments", "choices", "state", "review", "return", "file", "privacy", "about"];
for (const [name, facts, hashes] of [["the freelancer", freelancer.facts, PAGES], ["the family", family.facts, ["people", "hsa", "itemized", "care", "review", "file"]], ["the student", student.facts, ["residency", "nonresident", "file"]]]) {
  test(`every page for ${name} is accessible and fits the screen`, async ({ page }) => {
    await open(page, facts);
    for (const hash of hashes) {
      await page.goto(`/#/${hash}`);
      await expect(page.locator("h1").first()).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(violations.map((v) => `${hash}: ${v.id} ${v.nodes[0].html.slice(0, 160)}`)).toEqual([]);
      const [wide, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      expect(wide, `${hash} scrolls sideways`).toBeLessThanOrEqual(screen);
    }
  });
}

test("every page fits every common window width", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones have one width");
  await open(page, freelancer.facts);
  for (const width of [320, 360, 600, 768, 820, 1024, 1180, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const hash of PAGES) {
      await page.goto(`/#/${hash}`);
      await expect(page.locator("h1").first()).toBeVisible();
      const [content, main] = await page.evaluate(() => [document.documentElement.scrollWidth, document.querySelector("main").getBoundingClientRect().width]);
      expect(content, `${hash} at ${width} scrolls sideways`).toBeLessThanOrEqual(width);
      expect(main, `${hash} at ${width} is squeezed`).toBeGreaterThan(Math.min(width - 40, 420));
    }
  }
});

test("the page can be used with the keyboard alone", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones have no Tab key");
  await open(page, { tax_year: 2026 }, "#/residency");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the page" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.locator(".verdict")).toContainText("You file Form 1040.");
});

test("repeated trades require a review that resets when the mapping changes", async ({ page }) => {
  await open(page, { ...family.facts, sales: [], situations: { ...family.facts.situations, sales: true } }, "#/sales");
  const sale = "Example,2025-01-02,2026-02-03,25.00,20.00";
  const box = page.locator(".importer");
  const add = box.getByRole("button", { name: /^Add/ });
  const checked = box.getByRole("checkbox", { name: /checked the possible repeats/ });
  const preview = async (count) => {
    await page.getByRole("button", { name: "Import many sales from a file" }).click();
    const csv = ["Asset,Date Acquired,Date Sold,Proceeds,Cost Basis", ...Array(count).fill(sale), ""].join("\n");
    await box.locator('input[type="file"]').setInputFiles({ name: "trades.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByLabel("These are").selectOption("security");
    await page.getByLabel("The broker sent").selectOption("basis_reported");
  };
  await preview(2);
  await expect(box.getByRole("alert")).toContainText("rows 2 and 3");
  await expect(add).toBeDisabled();
  await checked.check();
  await expect(add).toBeEnabled();
  await page.getByLabel("The broker sent").selectOption("basis_not_reported");
  await expect(checked).not.toBeChecked();
  await expect(add).toBeDisabled();
  await checked.check();
  await add.click();
  await expect(page.locator(".paper")).toHaveCount(2);
  await preview(1);
  await expect(box.getByRole("alert")).toContainText("already");
  await expect(checked).not.toBeChecked();
  await expect(add).toBeDisabled();
  await box.getByRole("button", { name: "Cancel" }).click();
  expect(JSON.parse(await kept(page)).facts.sales).toHaveLength(2);
  await preview(6);
  await box.locator("summary").click();
  await expect(box.locator("details")).toContainText("2 and 7");
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).resolves.toBe(true);
});
