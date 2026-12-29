import { readFile } from "node:fs/promises";
import { expect, test as base } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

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

/** Opens the app with a return already in the tab. */
export async function open(page, facts, hash = "#/start", app = {}) {
  await page.addInitScript(([key, value]) => { if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value); }, [KEY, JSON.stringify({ facts, app })]);
  await load(page, `/${hash}`);
  await expect(page.locator("h1").first()).toBeVisible();
}

/** The words on each page of a PDF that was saved. */
export async function pdfText(path) {
  const document = await getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= document.numPages; n += 1) pages.push((await (await document.getPage(n)).getTextContent()).items.map((item) => item.str).join(" "));
  return pages;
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
