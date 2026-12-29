import { readdir, readFile } from "node:fs/promises";
import { expect, test } from "./helpers.js";

test("the pages come from this folder, not from the server of another one", async ({ request }) => {
  const web = new URL("../../web/", import.meta.url);
  const files = (await readdir(web, { recursive: true })).filter((name) => /\.\w+$/.test(name));
  expect(files.length).toBeGreaterThan(50);
  for (const name of files) {
    const served = await (await request.get(`/${name}`)).body();
    expect(served.equals(await readFile(new URL(name, web))), name).toBe(true);
  }
});
