// What keeps a wrong or unfinished return from looking finished, and what a person typed from
// getting lost on the way.
import { readFile } from "node:fs/promises";
import { listsNow } from "../../web/modules/questions.js";
import { SCREENING } from "../../web/modules/sections.js";
import { answer, clear, example, expect, goTo, heading, identify, kept, load, open, savedPages, test, tick, type } from "./helpers.js";

const wages = (await example("single_wages")).facts;
const family = (await example("family_two_children")).facts;
const mover = (await example("moved_to_california")).facts;
const student = (await example("student_from_india")).facts;
const german = (await example("student_with_treaty")).facts;
const make = (page) => page.getByRole("button", { name: "Make the return" });

/** Checks, compares, types and accepts, until the return can be made. */
async function finish(page, facts, numbers) {
  await open(page, facts, "#/review");
  for (const point of await page.getByRole("checkbox", { name: "I checked this" }).all()) await point.check();
  const entries = page.locator(".compare");
  for (let index = 0; index < (await entries.count()); index += 1) await entries.nth(index).getByRole("checkbox").check();
  await goTo(page, "file");
  await identify(page, numbers);
  await tick(page, /I have read the whole return/);
}

/** Saves the return to a file, and opens that file. */
async function reopen(page) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Passphrase", { exact: true }).fill("four plain words here");
  await dialog.getByLabel("Passphrase again").fill("four plain words here");
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save the file" }).click()]);
  const file = await readFile(await download.path());
  await dialog.getByRole("button", { name: "The file is there" }).click();
  await goTo(page, "start");
  await page.getByRole("button", { name: "Open a saved file" }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "my.taxvault", mimeType: "application/json", buffer: file });
  await dialog.getByLabel("Passphrase").fill("four plain words here");
  await dialog.getByRole("button", { name: "Open the file" }).click();
  await heading(page, "Review");
}

test("a paper that came and was never entered keeps the return open", async ({ page }) => {
  await open(page, { ...wages, documents: [...wages.documents, { form: "Form W-2", from: "Second job", state: "waiting" }] }, "#/documents");
  const second = page.locator(".documents li").nth(1);
  await expect(page.locator(".documents li").first()).toContainText("Entered");
  await second.getByRole("radio", { name: "Received" }).check();
  await expect(second).toContainText("Not entered yet");
  await goTo(page, "file");
  await expect(page.locator(".gate")).toContainText("1 question left.");
  await expect(make(page)).toBeDisabled();

  await goTo(page, "review");
  await page.getByRole("link", { name: "Form W-2 from Second job is not entered yet" }).click();
  await heading(page, "Wages");
  await page.getByRole("button", { name: "Add another Form W-2" }).click();
  await type(page, "Employer's name", "Second Job, Inc.");
  await type(page, "1 Wages, tips", "10,000");
  await goTo(page, "documents");
  await expect(second).toContainText("Entered");
  await expect(second).not.toContainText("Not entered yet");
});

test("a paper that was removed stays away, also in the saved file", async ({ page }) => {
  const remove = page.getByRole("button", { name: "Remove Form W-2" });
  const staysAway = async () => {
    await goTo(page, "documents");
    await expect(page.getByText("No papers are listed yet.")).toBeVisible();
    await goTo(page, "review");
    await expect(page.locator(".result-line")).toBeVisible();
    await expect(page.locator(".finding.fix")).toHaveCount(0);
  };
  await open(page, { ...wages, documents: [] }, "#/documents");
  await remove.click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".documents li")).toHaveCount(1);
  await remove.click();
  await goTo(page, "review");
  await staysAway();
  await reopen(page);
  await staysAway();
});

test("a mark still lists its paper after a paper was removed", async ({ page }) => {
  const papers = page.locator(".documents .tag");
  const job = page.getByRole("checkbox", { name: "Worked at a job" });
  await open(page, { ...student, situations: { answered: true }, documents: [] }, "#/documents");
  // This page lists Form 1042-S for every nonresident.
  await page.getByRole("button", { name: "Remove Form 1042-S" }).click();
  await goTo(page, "situations");
  await job.check();
  await goTo(page, "documents");
  await expect(papers).toHaveText(["W-2"]);
  // Then a Form 1042-S comes after all.
  await goTo(page, "situations");
  await tick(page, "Got a Form 1042-S");
  await goTo(page, "documents");
  await expect(papers).toHaveText(["W-2", "1042-S"]);
  // A mark that is taken off and set again is a new one.
  await page.getByRole("button", { name: "Remove Form W-2" }).click();
  await goTo(page, "situations");
  await job.uncheck();
  await job.check();
  await goTo(page, "documents");
  await expect(papers).toHaveText(["1042-S", "W-2"]);
});

test("an amount that cannot be read stays in its box and keeps the return open", async ({ page }) => {
  await open(page, { ...wages, situations: { ...wages.situations, interest: true }, interest: [{ payer: "Harbor Bank", taxable: "250" }] }, "#/interest");
  const bonds = page.getByLabel("Interest on U.S. savings bonds", { exact: false }).first();
  await type(page, "Interest on U.S. savings bonds", "2000,00");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: /Harbor Bank/ })).toContainText("1 left");
  await page.reload();
  await expect(bonds).toHaveValue("2000,00");
  await expect(bonds).toHaveAttribute("aria-invalid", "true");

  await goTo(page, "file");
  await expect(page.locator(".gate")).toContainText("1 question left.");
  await goTo(page, "review");
  await page.getByRole("link", { name: 'TaxVault cannot read the amount "2000,00"' }).click();
  await expect(bonds).toBeFocused();
  await type(page, "Interest on U.S. savings bonds", "2000.00");
  await expect(page.getByText("cannot read the amount")).toHaveCount(0);
  await goTo(page, "file");
  await expect(page.locator(".gate")).not.toContainText("question left");
});

test("an answer changed while the forms are filled takes that PDF away", async ({ page }) => {
  // The forms are loaded as soon as the app is open, so this one is held back from the start.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/forms/2026/f1040.pdf", async (route) => { await held; await route.continue(); });
  await finish(page, wages);
  await make(page).click();
  await expect(page.getByRole("button", { name: "Filling the forms" })).toBeVisible();
  await type(page, "Street address", "112 Corrected Street");
  release();
  await expect(page.getByText("this PDF was thrown away")).toBeVisible();
  await expect(page.locator(".pdf-ready")).toHaveCount(0);

  await make(page).click();
  await expect(page.getByText("Your return, ready to sign")).toBeVisible();
  const all = (await savedPages(page)).join(" ");
  expect(all).toContain("112 Corrected Street");
  expect(all).not.toContain("110 Sample Road");
});

test("a copy to sign goes away when the person takes back their word", async ({ page }) => {
  await finish(page, wages);
  await make(page).click();
  await expect(page.getByText("Your return, ready to sign")).toBeVisible();
  await page.getByRole("checkbox", { name: /I have read the whole return/ }).uncheck();
  await expect(page.locator(".pdf-ready")).toHaveCount(0);
  await expect(page.getByText("so it is gone")).toBeVisible();
  await expect(make(page)).toBeDisabled();
});

test("a return that comes out differently in another version has to be read again", async ({ page }) => {
  const read = page.getByRole("checkbox", { name: /I have read the whole return/ });
  const gate = page.locator(".gate");
  await finish(page, wages);
  await page.reload();
  await expect(read).toBeChecked();
  await expect(gate).not.toContainText("not the one you read");

  // The next load gets an engine that works out another tax from the same answers.
  await page.route("**/pkg/taxvault_wasm.js", async (route) => {
    const response = await route.fetch();
    const code = (await response.text()).replace("export function evaluate(", "function before(");
    await route.fulfill({ response, body: `${code}\nexport const evaluate = (facts) => before(facts).replaceAll('"7676"', '"7698"');` });
  });
  await page.reload();
  await expect(gate).toContainText("The result is not the one you read");
  await expect(read).not.toBeChecked();
  await identify(page);
  await expect(make(page)).toBeDisabled();
  await gate.getByRole("link", { name: "Go to your return, line by line" }).click();
  await expect(page.locator('.line[data-line="16"]').first()).toContainText("7,698");
  await goTo(page, "file");
  await read.check();
  await expect(gate).not.toContainText("not the one you read");
  await expect(make(page)).toBeEnabled();
});

test("one number for two people is refused", async ({ page }) => {
  await open(page, family, "#/file");
  await identify(page, ["123-45-6789", "234-56-7891", "345-67-8912", "345-67-8912"]);
  await expect(page.getByText(`This is also the number of ${family.dependents[0].first_name}`, { exact: false })).toBeVisible();
  await expect(page.locator(".gate")).toContainText("is not also the number of");
  await expect(make(page)).toBeDisabled();
});

test("a text that does not fit on the form never leaves as a copy to sign", async ({ page }) => {
  const [child] = family.dependents;
  const long = "Montgomery-Featherstonehaugh Worthington-Smythe-Jones";
  await finish(page, { ...wages, choices: { ...wages.choices, credit_denied: "no" }, dependents: [{ ...child, last_name: long }] }, ["123-45-6789", "345-67-8912"]);
  await expect(page.getByText("7 of 7 done.")).toBeVisible();
  await make(page).click();
  await expect(page.locator(".pdf-ready")).toContainText("This copy is not for filing");
  await expect(page.getByText("ready to sign")).toHaveCount(0);
  for (const words of await savedPages(page)) expect(words).toContain("REVIEW COPY, DO NOT FILE");
});

/** A student with nothing to report. */
const quiet = { ...student, situations: { answered: true }, w2: [], interest: [], dividends: [], sales: [], form_1042s: [], documents: [], payments: { ...student.payments, estimated: [] } };

test("Form 8843 by itself stays a review copy until it has a name", async ({ page }) => {
  await open(page, { ...quiet, you: { ...student.you, last_name: "" } }, "#/file");
  await identify(page);
  await type(page, "Passport number", "X0000000");
  await type(page, "Your address in your home country", "1 Example Road, Bengaluru, India");
  const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "You may only need Form 8843" }) });
  await expect(form).toContainText("Enter your last name");
  await form.getByRole("button", { name: "Make Form 8843 by itself" }).click();
  await expect(form.locator(".pdf-ready")).toContainText("Form 8843, review copy");
  for (const words of await savedPages(page)) expect(words).toContain("REVIEW COPY, DO NOT FILE");

  await goTo(page, "people");
  await type(page, "Last name", "Sample");
  await goTo(page, "file");
  for (const point of await form.getByRole("link").all()) await expect(point).toBeVisible();
  await expect(form).not.toContainText("Enter your last name");
});

test("Form 8843 by itself waits for a list that is open again", async ({ page }) => {
  const lists = listsNow();
  delete lists.situations.form_1042s;
  await open(page, quiet, "#/file", { lists });
  const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "You may only need Form 8843" }) });
  const item = form.getByRole("link", { name: 'Look at what is new on the list "Mark what applies to 2026"' });
  await item.click();
  await heading(page, "What happened in 2026");
  await page.getByRole("checkbox", { name: "This list is complete" }).check();
  await goTo(page, "file");
  await expect(form).toBeVisible();
  await expect(item).toHaveCount(0);
});

/** The part of the File page about that form, with everything typed that the form needs from there. */
async function openAlone(page, facts) {
  await open(page, facts, "#/file");
  await identify(page);
  await type(page, "Passport number", "X0000000");
  await type(page, "Your address in your home country", "1 Example Road, Bengaluru, India");
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "You may only need Form 8843" }) });
}

/** Makes the form, and checks whether it is ready. */
async function makeAlone(form, title) {
  await form.getByRole("button", { name: "Make Form 8843 by itself" }).click();
  await expect(form.locator(".pdf-ready")).toContainText(title);
}

test("Form 8843 by itself waits for a paper, and for the amount on it", async ({ page }) => {
  const form = await openAlone(page, { ...quiet, documents: [{ form: "Form W-2", from: "Example Co", state: "waiting" }] });
  await makeAlone(form, "Form 8843, review copy");
  await form.getByRole("link", { name: "One document has not arrived yet" }).click();
  await page.getByRole("radiogroup", { name: "Status of Form W-2 Example Co" }).getByRole("radio", { name: "Received" }).check();
  await goTo(page, "file");
  await makeAlone(form, "Form 8843, review copy");
  await form.getByRole("link", { name: "Form W-2 from Example Co is not entered yet" }).click();
  await heading(page, "Wages");
  await page.getByRole("button", { name: "Add a Form W-2" }).click();
  await type(page, "Employer's name", "Example Co");
  await goTo(page, "file");
  await makeAlone(form, "Form 8843, review copy");
  await form.getByRole("link", { name: "Enter box 1" }).click();
  await type(page, "1 Wages, tips", "5,000");
  // Now there is income, so this form alone is not enough.
  await goTo(page, "file");
  await expect(page.getByRole("heading", { name: "Your responsibility" })).toBeVisible();
  await expect(form).toHaveCount(0);
});

test("Form 8843 by itself is ready once the expected paper and all income are settled", async ({ page }) => {
  const form = await openAlone(page, { ...quiet, choices: { ...quiet.choices, income_complete: false } });
  // This page lists Form 1042-S for every nonresident who opens it.
  await goTo(page, "documents");
  await heading(page, "Your documents");
  await goTo(page, "file");
  await makeAlone(form, "Form 8843, review copy");
  await form.getByRole("link", { name: "One document has not arrived yet" }).click();
  await page.getByRole("radiogroup", { name: "Status of Form 1042-S" }).getByRole("radio", { name: "Not coming" }).check();
  await goTo(page, "file");
  await makeAlone(form, "Form 8843, review copy");
  await form.getByRole("link", { name: "Confirm that all of your income is entered" }).click();
  await tick(page, "All of my 2026 income is entered");
  await goTo(page, "file");
  await expect(form).not.toContainText("Until these are done");
  await makeAlone(form, "Form 8843, ready to sign");
});

test("Form 8843 by itself is not offered while something stops the return", async ({ page }) => {
  await open(page, { ...quiet, screening: { ...quiet.screening, rental: true } }, "#/file");
  const offer = page.getByRole("heading", { name: "You may only need Form 8843" });
  const result = page.locator(".result");
  await expect(page.locator(".gate")).toContainText("Use a preparer or full tax software for this return.");
  await expect(offer).toHaveCount(0);
  await goTo(page, "review");
  await expect(result).toContainText("TaxVault cannot tell whether you have to file");
  await expect(result).not.toContainText("only send Form 8843");

  await goTo(page, "situations");
  await page.getByRole("checkbox", { name: "Rent from a home, land, equipment" }).uncheck();
  await goTo(page, "review");
  await expect(result).toContainText("only send Form 8843");
  await goTo(page, "file");
  await expect(offer).toBeVisible();
});

test("nobody reads that they may not have to file while something stops the return", async ({ page }) => {
  await open(page, { ...wages, w2: [{ ...wages.w2[0], box1: 5000 }], screening: { ...wages.screening, rental: true } }, "#/review");
  const result = page.locator(".result");
  await expect(result).toContainText("TaxVault cannot tell whether you have to file");
  await expect(result).not.toContainText("may not have to file");
  await expect(result).not.toContainText("Form 8843");

  await goTo(page, "wages");
  await type(page, "1 Wages, tips", "75,000");
  await goTo(page, "review");
  await expect(result).toContainText("You have to file.");

  await goTo(page, "wages");
  await type(page, "1 Wages, tips", "5,000");
  await goTo(page, "situations");
  await page.getByRole("checkbox", { name: "Rent from a home, land, equipment" }).uncheck();
  await goTo(page, "review");
  await expect(result).toContainText("You may not have to file");
});

test("the voucher is for the amount on the check", async ({ page }) => {
  await open(page, mover, "#/file");
  await identify(page);
  await expect(page.getByRole("heading", { name: "Pay $4,246" })).toBeVisible();
  await type(page, "How much are you paying with this check", "500");
  await expect(page.getByText("That leaves $3,746 to pay by April 15, 2027.")).toBeVisible();
  await page.getByRole("button", { name: "Make a voucher for a check" }).click();
  await expect(page.locator(".pdf-ready")).toContainText("Form 1040-V for a check of $500");
  const words = (await savedPages(page)).join(" ");
  expect(words).toContain("500");
  expect(words).not.toContain("4,246");
  // Another amount needs another voucher.
  await type(page, "How much are you paying with this check", "600");
  await expect(page.locator(".pdf-ready")).toHaveCount(0);
});

test.describe("a browser that refuses the download", () => {
  test.use({ acceptDownloads: false });
  test("does not count as a saved file", async ({ page }) => {
    await open(page, wages, "#/wages");
    await type(page, "Employer's name", "Changed Co");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Passphrase", { exact: true }).fill("four plain words here");
    await dialog.getByLabel("Passphrase again").fill("four plain words here");
    await dialog.getByRole("button", { name: "Save the file" }).click();
    await expect(dialog).toContainText("Check your downloads");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".save-status")).toHaveText("Kept in this tab only");
    const warned = await page.evaluate(() => { const leaving = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(leaving); return leaving.defaultPrevented; });
    expect(warned).toBe(true);
  });
});

test("clearing the tab asks first, and gives back every PDF", async ({ page }) => {
  await page.addInitScript(() => {
    window.held = new Set();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (thing) => { const url = createObjectURL.call(URL, thing); window.held.add(url); return url; };
    URL.revokeObjectURL = (url) => { window.held.delete(url); revokeObjectURL.call(URL, url); };
  });
  await finish(page, wages);
  await make(page).click();
  await expect(page.getByText("Your return, ready to sign")).toBeVisible();
  expect(await page.evaluate(() => window.held.size)).toBe(1);
  await clear(page, "Close");
  await expect(page.getByText("Your return, ready to sign")).toBeVisible();
  await clear(page);
  await expect(page.getByRole("link", { name: "Start a return" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.held.size)).toBe(0);
  expect(await kept(page)).toBeNull();
});

test("what is new on a list that was confirmed in an earlier version is asked about", async ({ page }) => {
  const [key, label] = SCREENING.at(-3);
  const lists = listsNow();
  delete lists.screening[key];
  await open(page, wages, "#/file", { lists });
  await expect(page.locator(".gate")).toContainText("1 question left.");
  await goTo(page, "review");
  await expect(page.locator(".finding.fix")).toContainText(label);
  await page.locator(".finding.fix").getByRole("link").click();
  await heading(page, "What happened in 2026");
  const entry = page.locator(`[data-path="screening.${key}"]`);
  const last = page.getByRole("checkbox", { name: "I read this list and marked everything that applies" });
  await expect(entry.getByRole("checkbox")).toBeFocused();
  await expect(entry).toContainText("New on this list");
  await expect(page.getByText("New on this list")).toHaveCount(1);
  await expect(page.locator(".page-left")).toContainText(label);
  await expect(last).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "This list is complete" })).toBeChecked();

  await last.check();
  await expect(page.getByText("New on this list")).toHaveCount(0);
  await page.reload();
  await expect(last).toBeChecked();
  await goTo(page, "file");
  await expect(page.locator(".gate")).not.toContainText("question left");
});

test("a list that is open again says so, also on a page that the person has not left yet", async ({ page }) => {
  const lists = listsNow();
  delete lists.screening.k1;
  lists.screening.farm = "other words";
  await open(page, wages, "#/situations", { lists, seen: {} });
  const says = (path, words) => expect(page.locator(`[data-path="${path}"]`).getByRole("checkbox")).toHaveAccessibleDescription(words);
  await says("screening.k1", "New on this list");
  await says("screening.farm", "Changed on this list");
  await says("screening.rental", "");
  await says("screening.answered", "Confirm this list again");
  await says("situations.answered", "");
  await expect(page.locator(".asked")).toHaveText(["New on this list", "Changed on this list", "Confirm this list again"]);
});

test("nothing has to be confirmed again in an example, or in a file from this version", async ({ page }) => {
  const settled = async () => {
    await expect(page.locator(".result-line")).toBeVisible();
    await expect(page.locator(".finding.fix")).toHaveCount(0);
  };
  await load(page, "/");
  await page.getByRole("button", { name: "A retired couple" }).click();
  await heading(page, "Your return, line by line");
  await goTo(page, "review");
  await settled();
  await reopen(page);
  await settled();
});

test("an open item leads to its question", async ({ page }) => {
  await open(page, { ...wages, digital_asset_answer: undefined }, "#/review");
  await page.locator(".finding.fix").getByRole("link").click();
  await heading(page, "What happened in 2026");
  await expect(page.getByRole("group", { name: /At any time during 2026/ }).getByRole("radio").first()).toBeFocused();
  await answer(page, /At any time during 2026/, "No");
  await goTo(page, "review");
  await expect(page.locator(".finding.fix")).toHaveCount(0);
});

test("a wrong answer that keeps the return open is not called a missing one", async ({ page }) => {
  const [claim] = german.nonresident.treaty;
  await open(page, { ...german, nonresident: { ...german.nonresident, treaty: [{ ...claim, months_claimed_before: 41 }] } }, "#/review");
  await page.locator(".finding.fix").getByRole("link", { name: "Your stay is longer than the 4 years of the treaty with Germany" }).click();
  await heading(page, "Tax treaty");
  const months = page.getByLabel("Months claimed before 2026");
  await expect(months).toBeFocused();
  const said = page.locator('[data-path="nonresident.treaty.0.months_claimed_before"] .asked');
  await expect(said).toHaveText("Check this answer");
  await months.fill("");
  await expect(said).toHaveText("Still to answer");
});

test("a stop about California does not speak for the federal return", async ({ page }) => {
  await open(page, { ...family, california: { ...family.california, spouse_same: "no" } }, "#/state");
  const title = page.locator(".stops h2");
  await expect(title).toHaveText("TaxVault cannot estimate this California return");
  await goTo(page, "situations");
  await tick(page, "Rent from a home, land, equipment");
  await goTo(page, "review");
  await expect(title).toHaveText("TaxVault cannot prepare this return");
});

test("the return on a phone keeps the keyboard, and Escape gives it back", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Wide screens show the return beside the page");
  await open(page, wages, "#/wages");
  const bar = page.locator(".outcome-bar");
  await bar.click();
  const panel = page.getByRole("dialog", { name: "Your return so far" });
  await expect(panel).toBeVisible();
  for (let count = 0; count < 12; count += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement.closest("dialog")))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(bar).toBeFocused();
});

test("the cursor goes where the work is", async ({ page }) => {
  await open(page, { ...wages, situations: { ...wages.situations, interest: true } }, "#/interest");
  await page.getByRole("button", { name: "Add interest" }).press("Enter");
  await expect(page.getByLabel("Payer's name")).toBeFocused();
  await expect(page.getByLabel("Payer's name")).toBeInViewport();
  await page.getByRole("button", { name: "Done" }).press("Enter");
  await expect(page.locator(".paper-head").first()).toBeFocused();
  await goTo(page, "start");
  await page.locator("a.skip").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("text typed the moment a box appears is kept", async ({ page }) => {
  await open(page, { ...wages, situations: { ...wages.situations, interest: true } }, "#/interest");
  // Faster than any person, so that nothing the page does afterwards can put the old text back.
  await page.evaluate(() => new MutationObserver((_, watcher) => {
    const box = document.querySelector('[data-path="interest.0.payer"] input');
    if (!box) return;
    watcher.disconnect();
    box.value = "Harbor Bank";
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }).observe(document.querySelector("main"), { childList: true, subtree: true }));
  await page.getByRole("button", { name: "Add interest" }).click();
  await expect(page.getByLabel("Payer's name")).toHaveValue("Harbor Bank");
  await page.getByLabel("Payer's name").blur();
  expect(JSON.parse(await kept(page)).facts.interest[0].payer).toBe("Harbor Bank");
});

test("a chosen answer stays readable under the pointer", async ({ page }) => {
  await open(page, wages, "#/documents");
  const received = page.locator(".documents li").first().locator("label", { hasText: "Received" });
  await received.hover();
  const [ink, paper] = await received.locator(".option-text").evaluate((element) => { const { color, backgroundColor } = getComputedStyle(element); return [color, backgroundColor]; });
  expect(ink).toBe("rgb(255, 255, 255)");
  expect(paper).toBe("rgb(0, 0, 0)");
});

test("numbers in a document can be chosen from a list, without a pointer", async ({ page, isMobile }) => {
  test.skip(isMobile, "The document sits beside the form on wide screens");
  const { PDFDocument, StandardFonts } = await import("../../web/vendor/pdf-lib.js");
  const paper = await PDFDocument.create();
  const sheet = paper.addPage([400, 300]);
  const font = await paper.embedFont(StandardFonts.Helvetica);
  sheet.drawText("Interest on Treasury notes", { x: 20, y: 200, size: 12, font });
  sheet.drawText("2,000.00", { x: 260, y: 200, size: 12, font });
  sheet.drawText("Interest income", { x: 20, y: 160, size: 12, font });
  sheet.drawText("250.00", { x: 260, y: 160, size: 12, font });
  await open(page, { ...wages, situations: { ...wages.situations, interest: true }, interest: [{ payer: "Harbor Bank" }] }, "#/interest");
  await page.getByRole("button", { name: "Your document" }).click();
  const pane = page.locator(".paper-pane");
  await pane.locator('input[type="file"]').setInputFiles({ name: "1099.pdf", mimeType: "application/pdf", buffer: Buffer.from(await paper.save()) });
  const list = pane.getByLabel("Or choose a number from the list");
  await expect(list.locator("option", { hasText: "2,000.00" })).toHaveText(/Interest on Treasury notes/);
  await page.getByLabel("Interest on U.S. savings bonds", { exact: false }).first().focus();
  await list.selectOption({ label: await list.locator("option", { hasText: "2,000.00" }).innerText() });
  await pane.getByRole("button", { name: "Put it in the box" }).press("Enter");
  expect(JSON.parse(await kept(page)).facts.interest[0].us_obligations).toBe("2000.00");
});

test("a question answered with no does not look like a yes on the return", async ({ page }) => {
  await open(page, student, "#/return/f1040nro");
  const row = (id) => page.locator(`.line[data-line="${id}"] .line-row`);
  await expect(row("D1_no")).toHaveText(/Ever a U\.S\. citizen\s*No$/);
  await expect(row("I_yes")).toHaveText(/Filed a U\.S\. return before\s*Yes$/);
});

test("an amount or a date on the return never breaks in two", async ({ page }) => {
  const large = structuredClone((await example("freelancer_crypto_california")).facts);
  Object.assign(large.w2[0], { box1: "123456789.12", box2: "45678901.23", box5: "123456789.12" });
  await open(page, large, "#/return/f1040");
  await expect(page.locator('.sheet .line[data-line="1a"]')).toContainText("123,456,789");
  const broken = () => page.evaluate(() => [...document.querySelectorAll(".line-amount:not(.checked)")].filter((amount) => {
    const words = document.createRange();
    words.selectNodeContents(amount);
    return /^\S+$/.test(amount.textContent) && new Set([...words.getClientRects()].map((part) => Math.round(part.top))).size > 1;
  }).map((amount) => amount.textContent));
  expect(await broken()).toEqual([]);
  await goTo(page, "return/f8949.Box-A");
  await expect(page.locator(".sheet")).toContainText("01/10/2026");
  expect(await broken()).toEqual([]);
  await goTo(page, "wages");
  await heading(page, "Wages");
  expect(await broken()).toEqual([]);
});

for (const name of ["freelancer_crypto_california", "family_two_children", "student_from_india"]) {
  test(`boxes leave no hole beside them on a phone: ${name}`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "Only a small screen puts the boxes in pairs");
    await open(page, (await example(name)).facts, "#/residency");
    const { pages, holes } = await page.evaluate(async () => {
      const title = () => document.querySelector("h1").textContent;
      const found = { pages: 0, holes: [] };
      for (;;) {
        found.pages += 1;
        for (const grid of document.querySelectorAll(".grid.form")) {
          const ends = new Map();
          for (const box of grid.children) {
            const { top, right } = box.getBoundingClientRect();
            ends.set(Math.round(top), Math.max(ends.get(Math.round(top)) ?? 0, right));
          }
          if ([...ends.values()].some((right) => grid.getBoundingClientRect().right - right > 8)) found.holes.push(`${title()}: ${grid.textContent.slice(0, 60)}`);
        }
        const forward = document.querySelector(".turn .button");
        if (!forward) return found;
        const before = title();
        forward.click();
        while (title() === before) await new Promise((drawn) => { requestAnimationFrame(drawn); });
      }
    });
    expect(holes).toEqual([]);
    expect(pages).toBeGreaterThan(10);
    await heading(page, "File");
  });
}
