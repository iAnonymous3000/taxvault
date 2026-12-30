// Every file that TaxVault needs after the start: the IRS forms, the libraries that write and read
// PDFs, the examples and the fonts. They are all asked for at once when the app starts, and in the
// same order for everyone. So a return can be finished with the internet switched off, and the server
// of a website cannot tell from the files, or from their order, which forms somebody needs.

const WRITER = "vendor/pdf-lib.js";
const READER = "vendor/pdfjs/pdf.min.mjs";
const WORKER = "vendor/pdfjs/pdf.worker.min.mjs";
/** What the reader needs for scans: one for JPEG 2000, and one for JBIG2 and the formats of fax machines. */
const DECODERS = ["openjpeg.wasm", "jbig2.wasm"];
const decoderFile = (name) => `vendor/pdfjs/${name}`;
const formFile = (name) => `forms/2026/${name}`;
const exampleFile = (id) => `examples/${id}.json`;

/** How to load each file, in the order in which all of them are asked for. */
const all = new Map();
/** The files that were asked for, and those of them that are here. */
const asked = new Map();
const here = new Set();

/** How far the loading is, for the page about privacy. */
export const files = {
  get needed() { return all.size; },
  get here() { return here.size; },
  get loading() { return asked.size > here.size; },
};
const watchers = new Set();
export const watchFiles = (watcher) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};
const tell = () => watchers.forEach((watcher) => watcher());

/** Asks for a file, unless it is here or on its way. One that does not arrive is forgotten, so it can be asked for again. */
function ask(name) {
  if (!asked.has(name)) {
    asked.set(name, all.get(name)().then((file) => {
      here.add(name);
      tell();
      return file;
    }, () => {
      asked.delete(name);
      tell();
      throw Object.assign(new Error(`The file ${name.split("/").at(-1)} did not load. Check your internet connection and try again.`), { name: "NotLoaded" });
    }));
  }
  return asked.get(name);
}

/** Asks for everything that is not here. */
export function loadMissing() {
  for (const name of all.keys()) ask(name).catch(() => {});
  tell();
}

/**
 * Gives a file to whoever needs it now. One that is missing is never asked for alone, because that would
 * tell the server what is on the return. Everything that is missing is asked for again.
 */
function need(name) {
  if (!asked.has(name)) loadMissing();
  return asked.get(name);
}

export const loadForm = (name) => need(formFile(name));
/** A new copy each time, because the return on screen changes it. */
export const loadExample = async (id) => JSON.parse(await need(exampleFile(id)));
export const loadWriter = () => need(WRITER);
export const loadReader = () => need(READER);
/** The part of the reader that works beside the page. It is started once and reads every document. */
export const startReader = () => need(WORKER);
/** The decoders for scans, in the form in which the reader asks for them. It gets one that is here already. */
export async function loadDecoders() {
  const decoders = new Map(await Promise.all(DECODERS.map(async (name) => [name, await need(decoderFile(name))])));
  return class {
    async fetch({ filename }) {
      if (!decoders.has(filename)) throw new Error(`TaxVault has no ${filename}`);
      return decoders.get(filename);
    }
  };
}

const read = async (name, as) => {
  const response = await fetch(new URL(`../${name}`, import.meta.url));
  if (!response.ok) throw new Error(name);
  return response[as]();
};

/** The small files come first. On a slow connection, an example would wait for all the forms. */
export function loadAll({ forms, examples }) {
  for (const id of examples) all.set(exampleFile(id), () => read(exampleFile(id), "text"));
  // A font that does not arrive only changes the look, so nothing depends on it.
  [...document.fonts].forEach((font, index) => all.set(`font ${index}`, () => font.load().catch(() => {})));
  all.set(WRITER, () => import("../vendor/pdf-lib.js"));
  all.set(READER, () => import("../vendor/pdfjs/pdf.min.mjs"));
  all.set(WORKER, async () => {
    const [{ GlobalWorkerOptions, PDFWorker }, code] = await Promise.all([ask(READER), read(WORKER, "arrayBuffer")]);
    // From its own address, this part would follow only the rule that the server sends along with the file, and
    // some hosts send none. From memory, it follows the rule at the top of index.html, which allows no other start.
    const address = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    GlobalWorkerOptions.workerSrc = address;
    const worker = new PDFWorker();
    await worker.promise.finally(() => URL.revokeObjectURL(address));
    return worker;
  });
  for (const name of DECODERS) all.set(decoderFile(name), () => read(decoderFile(name), "arrayBuffer"));
  for (const id of forms) all.set(formFile(`${id}.pdf`), () => read(formFile(`${id}.pdf`), "arrayBuffer"));
  loadMissing();
}
