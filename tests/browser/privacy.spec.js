// The promises on the page about privacy, tried out. A whole return with the internet off is in
// journey.spec.js, and the encrypted file is in app.spec.js.
import { once } from "node:events";
import { createServer } from "node:http";
import { test as plain } from "@playwright/test";
import { choose, clear, example, expect, filesHere, goOffline, goTo, heading, identify, kept, load, open, openFile, openPaper, savedPages, SCANS, scan, test, type } from "./helpers.js";

const wages = (await example("single_wages")).facts;
const student = (await example("student_from_india")).facts;
const family = (await example("family_two_children")).facts;
const review = async (page) => {
  await page.getByRole("button", { name: "Make a review copy" }).click();
  await expect(page.locator(".pdf-ready")).toContainText("Review copy");
};

test("examples, vouchers, documents and saved files need no internet", async ({ page }) => {
  const asked = await goOffline(page);
  await page.getByRole("link", { name: "an example" }).click();
  await page.getByRole("button", { name: "A student from India on an F-1 visa" }).click();
  await heading(page, "Your return, line by line");
  await goTo(page, "file");
  await review(page);
  expect((await savedPages(page)).join(" ")).toContain("Nonresident Alien");

  await goTo(page, "start");
  await page.getByRole("button", { name: "Someone who moved to California in July" }).click();
  await heading(page, "Your return, line by line");
  await goTo(page, "file");
  await identify(page);
  await page.getByRole("button", { name: "Make a voucher for a check" }).click();
  await expect(page.locator(".pdf-ready")).toContainText("Form 1040-V");

  await goTo(page, "wages");
  await heading(page, "Wages");
  await openPaper(page);
  const sheet = page.getByRole("dialog", { name: "Your return so far" });
  if (await sheet.isVisible()) await sheet.locator(".over-top").getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const label of ["Passphrase", "Passphrase again"]) await dialog.getByLabel(label, { exact: true }).fill("four plain words here");
  await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save the file" }).click()]);
  expect(asked).toEqual([]);
});

test("a scan needs no internet, in each format that scanners use", async ({ page }) => {
  await open(page, wages);
  const asked = await goOffline(page);
  await goTo(page, "wages");
  const pane = page.locator(".paper-pane");
  for (const format of Object.keys(SCANS)) {
    // Straight after another document, which nobody closes. The reader must not ask for its decoder through that one.
    await openPaper(page);
    await openFile(page, `${format}.pdf`, await scan(format));
    await expect(pane.locator(".paper-name")).toContainText(format);
    // A point on the left and one on the right. Before the picture is there, both are the same.
    const shades = () => pane.locator("canvas").evaluate((canvas) => [0.25, 0.75].map((part) => canvas.getContext("2d").getImageData(canvas.width * part, canvas.height / 2, 1, 1).data[0]));
    await expect.poll(shades, { message: format }).toEqual([0, 255]);
  }
  expect(asked).toEqual([]);
});

plain("nothing in the page can send a request to another site, even on a host without security headers", async ({ page, request, baseURL }) => {
  // GitHub Pages, for example. There, the browser knows the rule from the page only.
  await page.route(`${baseURL}/**`, async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    delete headers["content-security-policy"];
    await route.fulfill({ response, headers });
  });
  const arrived = [];
  const other = createServer((asked, response) => { arrived.push(asked.url); response.end(); });
  await once(other.listen(0, "127.0.0.1"), "listening");
  const address = `http://127.0.0.1:${other.address().port}/`;
  await request.get(`${address}test`);
  expect(arrived.splice(0)).toEqual(["/test"]);

  await load(page, "/#/privacy");
  await filesHere(page);
  // The reader of PDFs works beside the page, and has to follow the same rule.
  expect(page.workers()).toHaveLength(1);
  const send = (to) => fetch(to, { mode: "no-cors" }).then(() => "sent", () => "refused");
  expect([await page.evaluate(send, `${address}page`), await page.workers()[0].evaluate(send, `${address}reader`)]).toEqual(["refused", "refused"]);
  expect(arrived).toEqual([]);
  other.close();
});

test("everyone loads the same files, whatever is on the return", async ({ browser, baseURL }) => {
  const lists = await Promise.all([{ tax_year: 2026 }, student, family].map(async (facts) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const asked = [];
    page.on("request", (request) => { if (!/^(blob|data):/.test(request.url())) asked.push(request.url().replace(baseURL, "")); });
    await open(page, facts, "#/privacy");
    await filesHere(page);
    if (facts.filing) {
      await goTo(page, "file");
      await review(page);
    }
    await context.close();
    return asked;
  }));
  // The forms are asked for in the same order too, which could give away as much as the names.
  const forms = lists.map((list) => list.filter((name) => name.endsWith(".pdf")));
  expect(forms[0]).toContain("/forms/2026/f8843.pdf");
  for (const index of [1, 2]) {
    expect(forms[index]).toEqual(forms[0]);
    expect(lists[index].toSorted()).toEqual(lists[0].toSorted());
  }
});

plain("a file that did not load is named, and can be asked for again", async ({ page }) => {
  await page.route("**/forms/2026/f1040.pdf", (route) => route.abort());
  await open(page, wages, "#/file");
  await page.getByRole("button", { name: "Make a review copy" }).click();
  await expect(page.getByText("The PDF could not be made. The file f1040.pdf did not load.")).toBeVisible();
  await goTo(page, "privacy");
  await expect(page.getByText("1 file did not load.")).toBeVisible({ timeout: 30_000 });
  await page.unroute("**/forms/2026/f1040.pdf");
  await page.getByRole("button", { name: "Try again" }).click();
  await filesHere(page);
  await goTo(page, "file");
  await review(page);
});

plain("a form that did not load is never asked for alone", async ({ page }) => {
  // A wages return needs the first one and not the second. The server must not learn that.
  const missing = ["/forms/2026/f1040.pdf", "/forms/2026/f8843.pdf"];
  for (const name of missing) await page.route(`**${name}`, (route) => route.abort());
  await open(page, wages, "#/privacy");
  await expect(page.getByText("2 files did not load.")).toBeVisible({ timeout: 30_000 });
  for (const name of missing) await page.unroute(`**${name}`);
  const asked = [];
  page.on("request", (request) => { if (!/^(blob|data):/.test(request.url())) asked.push(new URL(request.url()).pathname); });
  await goTo(page, "file");
  await review(page);
  expect(asked).toEqual(missing);
  await goTo(page, "privacy");
  await filesHere(page);
});

test("what is typed on the File page is gone after a reload", async ({ page }) => {
  await open(page, wages, "#/file");
  await identify(page);
  expect(await kept(page)).not.toContain("110 Sample Road");
  await page.reload();
  await heading(page, "File");
  await expect(page.getByLabel(/^Taxpayer number of/).first()).toHaveValue("");
  await expect(page.getByLabel("Street address")).toHaveValue("");
});

test("Clear leaves nothing in the tab, and a reload brings nothing back", async ({ page }) => {
  await load(page, "/#/people");
  await choose(page, /^Single/);
  await type(page, "First name and middle initial", "Alex");
  expect(await kept(page)).toContain("Alex");
  await clear(page);
  await page.reload();
  await expect(page.getByRole("link", { name: "Start a return" })).toBeVisible();
  expect(await page.evaluate(() => [sessionStorage.length, localStorage.length, document.cookie])).toEqual([0, 0, ""]);
});

test("no box lets the browser send text away to check the spelling", async ({ page }) => {
  await open(page, wages, "#/documents");
  const checked = () => page.evaluate(() => [...document.querySelectorAll("input, textarea")].filter((box) => !["radio", "checkbox", "file"].includes(box.type) && box.spellcheck).map((box) => box.outerHTML));
  for (const id of ["documents", "wages", "file"]) {
    await goTo(page, id);
    await expect(page.locator("main input").first()).toBeVisible();
    expect(await checked()).toEqual([]);
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Now the passphrase is an ordinary text box.
  await page.getByRole("dialog").getByText("Show what I type").click();
  await expect(page.getByRole("dialog").getByLabel("Passphrase", { exact: true })).toHaveAttribute("type", "text");
  expect(await checked()).toEqual([]);
});
