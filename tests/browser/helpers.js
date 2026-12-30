import { readFile } from "node:fs/promises";
import { expect, test as base } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { listsNow } from "../../web/modules/questions.js";

const KEY = "taxvault-2026";
export const example = async (name) => JSON.parse(await readFile(new URL(`../../web/examples/${name}.json`, import.meta.url), "utf8"));

/** Every test fails if the page logs an error or tries to reach any other host. */
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
    page.on("request", (request) => { if (!/^(blob|data):/.test(request.url()) && !request.url().startsWith(baseURL)) problems.push(`left the device: ${request.url()}`); });
    await use(page);
    expect(problems).toEqual([]);
  },
});
export { expect };

/**
 * Safari's engine sometimes drops a page that is served with a Cross-Origin-Opener-Policy: here
 * about 1 load in 150 with it, and none in 600 without it. The header keeps other sites away from
 * this window, so it stays, and a load that never ends gets one more try.
 * https://bugs.webkit.org/show_bug.cgi?id=327297
 */
export async function load(page, address) {
  try {
    await page.goto(address, { timeout: 20_000 });
  } catch (error) {
    if (error.name !== "TimeoutError" || page.context().browser().browserType().name() !== "webkit") throw error;
    await page.goto(address, { timeout: 20_000 });
  }
}

/** Opens the app with a return already in the tab. Its lists were confirmed as they are now, unless `app` says otherwise. */
export async function open(page, facts, hash = "#/start", app = {}) {
  await page.addInitScript(([key, value]) => { if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value); }, [KEY, JSON.stringify({ facts, app: { lists: listsNow(), ...app } })]);
  await load(page, `/${hash}`);
  await expect(page.locator("h1").first()).toBeVisible();
}

/** The page about privacy says that all files are here. That can take a while on a slow computer. */
export const filesHere = (page) => expect(page.getByText("You can switch the internet off now")).toBeVisible({ timeout: 30_000 });

/**
 * What the page about privacy asks for: waits until all files are here, then cuts the internet off.
 * The app's own address is out of reach too. Gives back a list of everything it still asks for.
 */
export async function goOffline(page) {
  await load(page, "/#/privacy");
  await filesHere(page);
  await page.context().setOffline(true);
  await expect(page.getByText("the internet is off. You can start")).toBeVisible();
  const asked = [];
  page.on("request", (request) => { if (!/^(blob|data):/.test(request.url())) asked.push(request.url()); });
  return asked;
}

export const goTo = (page, id) => page.evaluate((to) => { location.hash = `#/${to}`; }, id);

/** Types what the last page asks for. `numbers` are for the filer, the spouse and the dependents, in this order. */
export async function identify(page, numbers = ["123-45-6789"]) {
  const boxes = page.getByLabel(/^Taxpayer number of/);
  await expect(boxes.first()).toBeVisible();
  for (const [index, number] of numbers.entries()) {
    await boxes.nth(index).fill(number);
    await boxes.nth(index).blur();
  }
  for (const [label, text] of [["Street address", "110 Sample Road"], ["City", "Austin"], ["State", "TX"], ["ZIP code", "78701"], ["Your occupation", "Tester"]]) await type(page, label, text);
}

/** Presses Clear, which is under Steps on a small screen, and answers the question. */
export async function clear(page, then = "Clear everything") {
  if (await page.locator(".menu-button").isVisible()) await page.locator(".menu-button").click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByRole("dialog", { name: "Clear this return?" }).getByRole("button", { name: then }).click();
}

/** Opens a file beside a form. On a small screen, the place for it is under the bar at the bottom. */
export async function openFile(page, name, data, mimeType = "application/pdf") {
  const tab = page.getByRole("button", { name: "Your document" });
  if (!(await tab.isVisible())) await page.locator(".outcome-bar").click();
  await tab.click();
  await page.locator('.paper-pane input[type="file"]').setInputFiles({ name, mimeType, buffer: Buffer.from(data) });
}

/** Opens a PDF with one amount beside a form. */
export async function openPaper(page) {
  const { PDFDocument, StandardFonts } = await import("../../web/vendor/pdf-lib.js");
  const paper = await PDFDocument.create();
  paper.addPage([400, 300]).drawText("61,234.50", { x: 200, y: 200, size: 14, font: await paper.embedFont(StandardFonts.Helvetica) });
  await openFile(page, "w2.pdf", await paper.save());
  await expect(page.getByRole("button", { name: "Use 61,234.50" })).toHaveCount(1);
}

/**
 * The formats in which scanners and fax machines store a page, next to JPEG. Each of these made-up pictures has
 * 16 by 16 points, black on the left and white on the right. The JBIG2 one holds the data of the fax.
 */
export const SCANS = {
  JPXDecode: { data: "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAABAAAQcHAAAAAAAPY29scgEAAAAAABEAAACNanAyY/9P/1EAKQAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAAAAAAAAAAAAAQcBAf9SAAwAAAABAAMEBAAB/1wADUBASEhQSEhQSEhQ/2QABQABeP+QAAoAAAAAADIAAf+T34AoCRVadMPPwBQI8UtdJc/AJBcsqIk6JhZXrcfaCAAhbgf6/9k=" },
  CCITTFaxDecode: { data: "JqL///////4AIAI=", DecodeParms: { K: -1, Columns: 16, Rows: 16 } },
  JBIG2Decode: { data: "AAAAADAAAQAAABMAAAAQAAAAEAAAAAAAAAAAAAAAAAAAASYAAQAAAB0AAAAQAAAAEAAAAAAAAAAAAAEmov///////gAgAg==" },
};

/** A PDF whose page is one picture. */
export async function scan(format, { data, ...more } = SCANS[format]) {
  const { PDFDocument, PDFName, concatTransformationMatrix, drawObject } = await import("../../web/vendor/pdf-lib.js");
  const paper = await PDFDocument.create();
  const sheet = paper.addPage([200, 200]);
  const picture = { Type: "XObject", Subtype: "Image", Width: 16, Height: 16, ColorSpace: "DeviceGray", BitsPerComponent: format === "JPXDecode" ? 8 : 1, Filter: format, ...more };
  sheet.node.setXObject(PDFName.of("Scan"), paper.context.register(paper.context.stream(Buffer.from(data, "base64"), picture)));
  sheet.pushOperators(concatTransformationMatrix(200, 0, 0, 200, 0, 0), drawObject("Scan"));
  return paper.save();
}

/** The words on each page of a PDF that was saved. */
export async function pdfText(path) {
  const document = await getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= document.numPages; n += 1) pages.push((await (await document.getPage(n)).getTextContent()).items.map((item) => item.str).join(" "));
  return pages;
}

export async function savedPages(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Save the PDF" }).click()]);
  return pdfText(await download.path());
}

export const kept = (page) => page.evaluate((key) => sessionStorage.getItem(key), KEY);

/** A question with yes and no, by its words. */
export const answer = (page, question, choice) => page.getByRole("group", { name: question }).getByRole("radio", { name: choice, exact: true }).check();
export const choose = (page, name) => page.getByRole("radio", { name }).check();
export const tick = (page, name) => page.getByRole("checkbox", { name }).check();
export const next = (page) => page.getByRole("navigation", { name: "Next page" }).getByRole("link", { name: /^Next/ }).click();
export const heading = (page, name) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
/** Types into a box and leaves it, as a person would. */
export async function type(scope, label, text) {
  const box = scope.getByLabel(label, { exact: false }).first();
  await box.fill(text);
  await box.blur();
}
