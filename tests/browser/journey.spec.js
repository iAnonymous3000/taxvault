import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { answer, choose, expect, heading, kept, load, next, test, tick, type } from "./helpers.js";

const pdfText = async (path) => {
  const document = await getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= document.numPages; n += 1) pages.push((await (await document.getPage(n)).getTextContent()).items.map((item) => item.str).join(" "));
  return pages;
};

test("from nothing to a finished return, typed by hand", async ({ page }) => {
  await load(page, "/");
  await page.getByRole("link", { name: "Start a return" }).click();

  await heading(page, "Which return you file");
  await choose(page, "A U.S. citizen or U.S. national");
  await answer(page, /on every day of 2026/, "Yes");
  await expect(page.getByText("You file Form 1040.")).toBeVisible();
  await next(page);

  await heading(page, "You and your household");
  await choose(page, /^Single/);
  await answer(page, /Were you married at any time in 2026/, "No");
  await type(page, "First name and middle initial", "Alex");
  await type(page, "Last name", "Sample");
  await type(page, "Date of birth", "6/15/1990");
  await expect(page.getByLabel("Date of birth")).toHaveValue("06/15/1990");
  await page.getByLabel("Kind of taxpayer number").selectOption("ssn_work");
  await answer(page, /Can someone else, such as a parent/, "No");
  await answer(page, /Was your main home in the United States/, "Yes");
  await next(page);

  await heading(page, "What happened in 2026");
  await tick(page, "Worked at a job");
  await tick(page, "Earned interest");
  await tick(page, "This list is complete");
  await answer(page, /At any time during 2026/, "No");
  await answer(page, /financial account in another country/, "No");
  await tick(page, "I read this list and marked everything that applies");
  await next(page);

  await heading(page, "Your documents");
  const papers = page.locator(".documents li");
  await expect(papers).toHaveCount(2);
  for (const [index, from] of ["Example Co", "Harbor Bank"].entries()) {
    await papers.nth(index).getByRole("textbox").fill(from);
    await papers.nth(index).getByRole("radio", { name: "Received" }).check();
  }
  await tick(page, /All of my 2026 income is entered/);
  await next(page);

  await heading(page, "Wages");
  await page.getByRole("button", { name: "Add a Form W-2" }).click();
  await type(page, "Employer's name", "Example Co");
  await type(page, "Employer identification number", "123456789");
  await expect(page.getByLabel("Employer identification number")).toHaveValue("12-3456789");
  for (const [label, amount] of [["1 Wages, tips", "75,000.40"], ["2 Federal income tax", "$8,200"], ["3 Social Security wages", "75000.40"], ["4 Social Security tax", "4650.02"], ["5 Medicare wages", "75000.40"], ["6 Medicare tax", "1087.51"]]) await type(page, label, amount);
  await expect(page.getByLabel("1 Wages, tips")).toHaveValue("75,000.40");
  await page.getByLabel("15 State").selectOption("TX");
  await next(page);

  await heading(page, "Interest");
  await page.getByRole("button", { name: "Add interest" }).click();
  await type(page, "Payer's name", "Harbor Bank");
  await type(page, "1 Interest income", "210.55");
  await next(page);

  await heading(page, "Tax you already paid");
  await type(page, "24 Total tax", "7000");
  await next(page);
  await heading(page, "Choices");
  await next(page);
  await heading(page, "State taxes");
  await choose(page, "No California return");
  await page.getByLabel("Your state on December 31, 2026").selectOption("TX");
  await next(page);

  // $75,000 + $211 - $16,100 = $59,111. The table row $59,100 to $59,150 gives $7,720.
  await heading(page, "Review");
  await expect(page.locator(".result-line")).toContainText("Your refund $480");
  await expect(page.getByRole("heading", { name: "Open items" })).toHaveCount(0);
  for (const box of await page.getByRole("checkbox", { name: "I checked this" }).all()) await box.check();
  const marks = page.locator(".compare").getByRole("checkbox");
  const count = await marks.count();
  expect(count).toBeGreaterThan(3);
  for (let index = 0; index < count; index += 1) await marks.nth(index).check();
  await expect(page.getByText(`${count} of ${count} compared`)).toBeVisible();
  await next(page);

  await heading(page, "Your return, line by line");
  await next(page);

  await heading(page, "File");
  await expect(page.getByRole("button", { name: "Make the return" })).toBeDisabled();
  await type(page, "Taxpayer number of Alex", "123456789");
  await expect(page.getByLabel("Taxpayer number of Alex")).toHaveValue("123-45-6789");
  await type(page, "Street address", "100 Example Ave");
  await type(page, "City", "Austin");
  await type(page, "State", "tx");
  await type(page, "ZIP code", "78701");
  await type(page, "Your occupation", "Engineer");
  await type(page, "Routing number", "121000249");
  await expect(page.getByText("This is not a valid U.S. routing number")).toBeVisible();
  await type(page, "Routing number", "121000248");
  await page.getByLabel("Account number", { exact: true }).fill("1234567890");
  await page.getByLabel("Account number again").fill("1234567890");
  await tick(page, /I have read the whole return/);
  await expect(page.getByText("7 of 7 done.")).toBeVisible();

  await page.getByRole("button", { name: "Make the return" }).click();
  await expect(page.getByText("Your return, ready to sign")).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Save the PDF" }).click()]);
  const pages = await pdfText(await download.path());
  expect(pages).toHaveLength(2);
  const all = pages.join(" ");
  for (const words of ["Alex", "Sample", "Austin", "75,000", "211", "75,211", "59,111", "7,720", "480", "Engineer"]) expect(all).toContain(words);
  expect(all).not.toContain("REVIEW COPY");

  // The mailing address follows the state, and nothing sensitive was kept anywhere.
  await page.getByRole("button", { name: "On paper, by mail" }).click();
  // The pointer is still on the button, and its label has to stay readable.
  await expect(page.getByRole("button", { name: "On paper, by mail" })).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(page.locator(".address")).toContainText("Austin, TX 73301-0002");
  await expect(page.getByText("Sign and date page 2")).toBeVisible();
  const stored = await kept(page);
  for (const secret of ["123-45-6789", "123456789", "121000248", "1234567890", "100 Example Ave"]) expect(stored.replace("12-3456789", "")).not.toContain(secret);
  expect(await page.evaluate(() => [localStorage.length, document.cookie])).toEqual([0, ""]);

  // Changing any entry takes the finished PDF and the check marks away.
  await page.goto("/#/interest");
  await type(page, "1 Interest income", "310.55");
  await page.goto("/#/file");
  await expect(page.getByText("Your return, ready to sign")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Make the return" })).toBeDisabled();
  await expect(page.getByText("1 entry left to compare.")).toBeVisible();
});
