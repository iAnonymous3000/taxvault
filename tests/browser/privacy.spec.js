// The promises on the page about privacy, tried out. A whole return with the internet off is in
// journey.spec.js, and the encrypted file is in app.spec.js.
import { once } from "node:events";
import { createServer } from "node:http";
import { test as plain } from "@playwright/test";
import { choose, clear, example, expect, filesHere, goOffline, goTo, heading, identify, kept, load, open, openFile, openPaper, savedPages, SCANS, scan, test, type } from "./helpers.js";

const wages = (await example("single_wages")).facts;
const freelancer = (await example("freelancer_crypto_california")).facts;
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

const FORMS = ["forms/2026/f1040sc.pdf", "forms/2026/f8843.pdf"];
const EXAMPLE = ["examples/student_from_india.json"];
const blank = { tax_year: 2026 };
for (const [what, files, needed, facts, place, button] of [
  // The first return needs one of the two forms, and the second one needs neither. The server must not learn which is which.
  ["a form that the return needs", FORMS, true, freelancer, "file", "Make a review copy"],
  ["a form that the return does not need", FORMS, false, wages, "file", "Make a review copy"],
  ["the example that somebody opens", EXAMPLE, true, blank, "start", "A student from India on an F-1 visa"],
  ["another example", EXAMPLE, false, blank, "start", "A retired couple"],
]) {
  plain(`${what} did not load, and only the time decides when it is asked for again`, async ({ page, baseURL }) => {
    // Every request, with the time of the page's own clock. That clock stands still, except where the test lets it run.
    const asked = [];
    let time = 0;
    const run = async (more) => { await page.clock.runFor(more); time += more; };
    const names = () => asked.map(([name]) => name);
    const rounds = (count) => Array(count).fill(files).flat();
    const until = (count) => expect.poll(async () => { if (asked.length < rounds(count).length) await run(500); return names(); }, { intervals: [20], timeout: 30_000 }).toEqual(rounds(count));
    // The page draws, and makes a PDF, only while its clock moves. All of this together takes much less than a pause.
    const shows = (locator) => expect.poll(async () => { await run(10); return locator.isVisible(); }, { intervals: [20], timeout: 30_000 }).toBe(true);
    const finished = () => shows(place === "file" ? page.locator(".pdf-ready") : page.getByRole("heading", { level: 1, name: "Your return, line by line" }));

    await page.clock.install();
    for (const name of files) await page.route(`**/${name}`, (route) => route.abort());
    await open(page, facts, "#/privacy");
    await expect(page.getByText(`${files.length === 1 ? "1 file" : `${files.length} files`} did not load. Check your internet connection. TaxVault asks again every 10 seconds.`)).toBeVisible({ timeout: 30_000 });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    page.on("request", (request) => { if (!/^(blob|data):/.test(request.url())) asked.push([request.url().replace(`${baseURL}/`, ""), time]); });

    const press = async () => {
      await goTo(page, place);
      await page.getByRole("button", { name: button }).click();
      if (needed) await shows(page.getByText(`The file ${files[0].split("/").at(-1)} did not load. Check your internet connection and try again in 10 seconds.`));
      else await finished();
    };
    // Somebody presses the button in the middle of a pause, twice. Nothing is asked for because of that, at once or later.
    for (const round of [1, 2]) {
      await until(round);
      await run(4_000);
      await press();
      expect(names()).toEqual(rounds(round));
    }
    // The files are there again.
    for (const name of files) await page.unroute(`**/${name}`);
    await until(3);
    const [first, second, third] = [0, 1, 2].map((round) => asked[round * files.length][1]);
    for (const pause of [second - first, third - second]) expect(Math.abs(pause - 10_000)).toBeLessThan(2_000);

    await goTo(page, "privacy");
    await shows(page.getByText("You can switch the internet off now"));
    await goTo(page, place);
    await page.getByRole("button", { name: button }).click();
    await finished();
    // Now nobody asks for anything any more.
    await run(60_000);
    expect(names()).toEqual(rounds(3));
  });
}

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

test("Undo does not bring back numbers that were cleared", async ({ page }) => {
  await open(page, freelancer, "#/file");
  await identify(page);
  await goTo(page, "interest");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await goTo(page, "file");
  const number = page.getByLabel(/^Taxpayer number of/).first();
  await expect(number).toHaveValue("123-45-6789");
  await page.getByRole("button", { name: "Clear these numbers now" }).click();
  await expect(number).toHaveValue("");
  // After 12 seconds it goes by itself, so this must not wait for that.
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0, { timeout: 1_000 });
});

test("no address holds words that somebody typed, because the browser keeps it in its history", async ({ page }) => {
  // One business with a name, and two that go by the kind of work.
  const names = [["Quillfeather", "Bookbinding"], ["", "Zither repair"], ["", "Zither repair"]];
  await open(page, { ...freelancer, businesses: names.map(([name, activity]) => ({ ...freelancer.businesses[0], name, activity })) }, "#/return");
  const typed = /quill|feather|book|bind|zither|repair/i;
  const links = page.locator(".form-nav a");
  const addresses = await links.evaluateAll((list) => list.map((link) => link.getAttribute("href")));
  expect(addresses.filter((address) => typed.test(address))).toEqual([]);
  // Each form still has an address of its own, and the address leads to it.
  expect(new Set(addresses).size).toBe(addresses.length);
  const schedules = await links.filter({ hasText: /^Schedule C,/ }).all();
  expect(schedules).toHaveLength(3);
  for (const [index, heading] of ["Quillfeather", "Zither repair", "Zither repair, number 3"].entries()) {
    await page.evaluate((address) => { location.hash = address; }, await schedules[index].getAttribute("href"));
    await expect(page.locator(".sheet-head")).toContainText("Profit or Loss From Business");
    await expect(page.locator(".sheet-head p").first()).toHaveText(heading);
    await page.locator('.sheet [data-line="31"] button').first().click();
    const inside = await page.locator(".sheet a").evaluateAll((list) => list.map((link) => link.getAttribute("href")));
    expect(inside.length).toBeGreaterThan(0);
    expect([...inside, page.url(), await page.title()].filter((text) => typed.test(text))).toEqual([]);
  }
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
