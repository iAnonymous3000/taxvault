// Copies the browser libraries TaxVault ships into web/vendor, from the exact versions in
// package-lock.json. Nothing is loaded from a CDN.
//
//   node scripts/vendor.mjs            check that web/vendor matches the locked versions
//   node scripts/vendor.mjs --write    rebuild it

import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const modules = join(root, "node_modules");
const target = join(root, "web", "vendor");
const write = process.argv.includes("--write");

const version = async (name) => JSON.parse(await readFile(join(modules, name, "package.json"), "utf8")).version;
/** The license of a decoder, and the one of the code around it. */
const decoderLicense = async (...names) => Buffer.from((await Promise.all(names.map((name) => readFile(join(modules, "pdfjs-dist/wasm", name), "utf8")))).join("\n"));

// Preact, its hooks and htm in one small file, so the app needs no build step.
const ui = await build({
  stdin: {
    contents: `
      import { h, render, Fragment, options } from "preact";
      import htm from "htm";
      export { render, Fragment, h, options };
      export { useState, useEffect, useId, useMemo, useRef, useCallback, useLayoutEffect } from "preact/hooks";
      export const html = htm.bind(h);
    `,
    resolveDir: root,
  },
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  legalComments: "none",
  write: false,
});

const files = new Map([
  ["ui.js", Buffer.concat([Buffer.from(`/* preact ${await version("preact")} and htm ${await version("htm")}. MIT and Apache-2.0. */\n`), Buffer.from(ui.outputFiles[0].contents)])],
  ["pdf-lib.js", Buffer.from((await readFile(join(modules, "pdf-lib/dist/pdf-lib.esm.min.js"), "utf8")).replace(/\n?\/\/# sourceMappingURL=.*\s*$/, "\n"))],
  ["pdfjs/pdf.min.mjs", await readFile(join(modules, "pdfjs-dist/build/pdf.min.mjs"))],
  ["pdfjs/pdf.worker.min.mjs", await readFile(join(modules, "pdfjs-dist/build/pdf.worker.min.mjs"))],
  ["pdfjs/openjpeg.wasm", await readFile(join(modules, "pdfjs-dist/wasm/openjpeg.wasm"))],
  ["pdfjs/jbig2.wasm", await readFile(join(modules, "pdfjs-dist/wasm/jbig2.wasm"))],
  ["fonts/public-sans.woff2", await readFile(join(modules, "@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2"))],
  ["fonts/public-sans-ext.woff2", await readFile(join(modules, "@fontsource-variable/public-sans/files/public-sans-latin-ext-wght-normal.woff2"))],
  ["fonts/archivo.woff2", await readFile(join(modules, "@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2"))],
  ["licenses/public-sans.txt", await readFile(join(modules, "@fontsource-variable/public-sans/LICENSE"))],
  ["licenses/archivo.txt", await readFile(join(modules, "@fontsource-variable/archivo/LICENSE"))],
  ["licenses/preact.txt", await readFile(join(modules, "preact/LICENSE"))],
  ["licenses/htm.txt", await readFile(join(modules, "htm/LICENSE"))],
  ["licenses/pdf-lib.txt", await readFile(join(modules, "pdf-lib/LICENSE.md"))],
  ["licenses/pdfjs.txt", await readFile(join(modules, "pdfjs-dist/LICENSE"))],
  ["licenses/openjpeg.txt", await decoderLicense("LICENSE_OPENJPEG", "LICENSE_PDFJS_OPENJPEG")],
  ["licenses/jbig2.txt", await decoderLicense("LICENSE_JBIG2", "LICENSE_PDFJS_JBIG2")],
]);
const sums = [...files].map(([name, data]) => `${createHash("sha256").update(data).digest("hex")}  ${name}`).join("\n");
files.set("CHECKSUMS.txt", Buffer.from(`${sums}\n`));

if (write) {
  await rm(target, { recursive: true, force: true });
}
let different = 0;
for (const [name, data] of files) {
  const path = join(target, name);
  if (write) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
    console.log(`wrote web/vendor/${name} (${Math.round(data.length / 1024)} KB)`);
    continue;
  }
  const current = await readFile(path).catch(() => null);
  if (!current?.equals(data)) {
    different += 1;
    console.error(`web/vendor/${name} does not match the locked package`);
  }
}
if (!write) {
  console.log(different ? "Run: npm run vendor" : `${files.size} vendored files match package-lock.json`);
}
process.exitCode = different ? 1 : 0;
