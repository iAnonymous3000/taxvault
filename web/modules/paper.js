// Shows a document from your device beside the form while you type. The file is drawn in this
// tab and is not kept. Numbers in a PDF can be clicked, or picked from a list, to fill the box you
// were in.

import { html, useEffect, useLayoutEffect, useRef, useState } from "../vendor/ui.js";
import { loadDecoders, loadReader, startReader } from "./files.js";

const MAX_PAGES = 40;
const AMOUNT = /\(?-?\$?\d[\d,]*(?:\.\d{2})?\)?/g;
/** Form names and years, which are not amounts. */
const NAMES = /^(10(40|42|95|98|99)|5498|20[0-4]\d)$/;

let target = null;
let tell = () => {};
/** Remembers the last amount box, so a clicked number knows where to go. */
export function watchField(field) {
  target = field;
  tell(field.label);
}
/** A box that left the screen takes no more numbers. */
export function forgetField(id) {
  if (target?.id !== id) return;
  target = null;
  tell("");
}

async function readPdf(bytes) {
  const [{ getDocument }, worker, BinaryDataFactory] = await Promise.all([loadReader(), startReader(), loadDecoders()]);
  return getDocument({ data: bytes, worker, BinaryDataFactory, isEvalSupported: false, disableAutoFetch: true }).promise;
}

/** The words that say what an amount is: on the same row before it, or else right above it. */
function wordsFor(place, items) {
  const near = items.filter((item) => /[A-Za-z]{3}/.test(item.str) && item !== place.item).map((item) => {
    const across = place.x - item.transform[4];
    const up = item.transform[5] - place.item.transform[5];
    if (Math.abs(up) < 4 && across > 0) return [across / 4, item.str];
    return [up >= 4 && up < 40 && Math.abs(across) < 160 ? up * 2 + Math.abs(across) : Infinity, item.str];
  }).filter(([distance]) => distance < Infinity).sort((a, b) => a[0] - b[0]);
  const inside = place.item.str.slice(0, place.at).trim();
  return (/[A-Za-z]{3}/.test(inside) ? inside : near[0]?.[1].trim() ?? "").slice(-60);
}

/** Places of the numbers on a page, as fractions of its size, and the words beside them. */
async function numbersOn(page, viewport) {
  const { items } = await page.getTextContent();
  const found = [];
  for (const item of items) {
    if (!item.str?.trim() || !item.width) continue;
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const height = Math.hypot(item.transform[2], item.transform[3]) * viewport.scale;
    const each = (item.width * viewport.scale) / item.str.length;
    for (const match of item.str.matchAll(AMOUNT)) {
      // Short bare numbers are box numbers and codes. Amounts have cents, a comma or a dollar sign.
      if (NAMES.test(match[0]) || (!/[.,$]/.test(match[0]) && match[0].replace(/\D/g, "").length < 3)) continue;
      found.push({
        text: match[0], left: (x + match.index * each) / viewport.width, top: (y - height) / viewport.height,
        width: (match[0].length * each) / viewport.width, height: (height * 1.25) / viewport.height,
        words: wordsFor({ item, at: match.index, x: item.transform[4] + (item.width / item.str.length) * match.index }, items),
      });
    }
  }
  return found;
}

function PdfPage({ page, width, tell: found }) {
  const canvas = useRef(null);
  const [numbers, setNumbers] = useState([]);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let stopped = false;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const sharp = Math.min(window.devicePixelRatio || 1, 2);
    const area = canvas.current;
    area.width = Math.floor(viewport.width * sharp);
    area.height = Math.floor(viewport.height * sharp);
    let task;
    const draw = async () => {
      task = page.render({ canvas: area, canvasContext: area.getContext("2d"), viewport, transform: [sharp, 0, 0, sharp, 0, 0] });
      await task.promise;
      // The reader leaves out a picture that it cannot decode, and reports no error. The picture is on its list, but empty.
      return [...page.objs].some(([, picture]) => !picture);
    };
    // A drawing that ends early because its document was closed is no mistake.
    draw().catch((error) => error?.name !== "RenderingCancelledException").then((is) => { if (!stopped) setMissing(is); });
    // A document can be closed before all of it was read.
    numbersOn(page, viewport).then((list) => { if (!stopped) { setNumbers(list); found(page.pageNumber, list); } }, () => {});
    return () => { stopped = true; task?.cancel(); };
  }, [page, width]);
  const pc = (part) => `${part * 100}%`;
  return html`${missing && html`<p class="error" role="alert">TaxVault cannot show everything on this page. Open the document in another app and type the numbers from there.</p>`}<div class="pdf-page">
    <canvas ref=${canvas}></canvas>
    ${numbers.map((n) => html`<button type="button" class="pdf-number" tabindex="-1" title=${`Use ${n.text}`} aria-label=${`Use ${n.text}`}
      style=${{ left: pc(n.left), top: pc(n.top), width: pc(n.width), height: pc(n.height) }} onClick=${() => target?.fill(n.text)}></button>`)}
  </div>`;
}

/** The document on screen. The frame holds it, so it stays open from one page to the next. */
export function usePaper() {
  const [paper, setPaper] = useState(null);
  // The reader asks for a decoder through the first document that it has. So the old one is closed before the new one is drawn.
  useLayoutEffect(() => () => paper?.close(), [paper]);
  return [paper, setPaper];
}

/** The same numbers as a list, for the keyboard, for screen readers and for small screens. */
function NumberList({ numbers, label }) {
  const [chosen, setChosen] = useState("");
  const [done, setDone] = useState("");
  const pick = numbers[chosen];
  return html`<div class="number-list">
    <div class="box"><label class="label" for="paper-number">Or choose a number from the list</label>
      <select id="paper-number" value=${chosen} onChange=${(event) => { setChosen(event.currentTarget.value); setDone(""); }}><option value="">Choose</option>${numbers.map((number, index) => html`<option value=${index}>${number.text}${number.words && ` ${number.words}`}</option>`)}</select></div>
    <button type="button" class="line-button" disabled=${!pick || !label} onClick=${() => { target?.fill(pick.text); setDone(`${pick.text} is in ${label}.`); }}>${label ? "Put it in the box" : "Choose an amount box first"}</button>
    <p class="hint" role="status">${done}</p>
  </div>`;
}

export function PaperPane({ paper, setPaper }) {
  const [problem, setProblem] = useState("");
  const [label, setLabel] = useState(target?.label ?? "");
  const [width, setWidth] = useState(0);
  const [numbers, setNumbers] = useState({});
  const pane = useRef(null);
  useEffect(() => { tell = setLabel; return () => { tell = () => {}; }; }, []);
  useEffect(() => { setWidth(pane.current?.clientWidth ?? 340); setNumbers({}); }, [paper]);
  const found = useRef((page, list) => setNumbers((all) => ({ ...all, [page]: list }))).current;
  const all = Object.values(numbers).flat();

  const open = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setProblem("");
    try {
      if (file.type.startsWith("image/")) {
        const url = URL.createObjectURL(file);
        setPaper({ name: file.name, url, close: () => URL.revokeObjectURL(url) });
        return;
      }
      const document = await readPdf(new Uint8Array(await file.arrayBuffer()));
      const count = Math.min(document.numPages, MAX_PAGES);
      const pages = await Promise.all(Array.from({ length: count }, (_, index) => document.getPage(index + 1)));
      setPaper({ name: file.name, pages, cut: document.numPages > MAX_PAGES, close: () => document.loadingTask.destroy() });
    } catch (error) {
      setProblem(error?.name === "PasswordException" ? "This PDF has a password. Open it in another app and save a copy without one." : error?.name === "NotLoaded" ? error.message : "This file could not be opened. Use a PDF or a picture.");
    }
  };
  return html`<div class="paper-pane" ref=${pane}>
    <p class="intro">Open a W-2 or 1099 here and copy it box by box. The file stays on this device and is not saved.</p>
    <label class="line-button file"><input type="file" accept="application/pdf,image/*" onChange=${open} />${paper ? "Open another document" : "Open a document"}</label>
    ${problem && html`<p class="error" role="alert">${problem}</p>`}
    ${paper && html`<p class="paper-name">${paper.name}<button type="button" class="link quiet" onClick=${() => setPaper(null)}>Close</button></p>`}
    ${paper?.pages && html`<p class="hint">${label ? html`Click a number to put it in <b>${label}</b>.` : "Click into an amount box first, then click a number in the document."}</p>`}
    ${paper && all.length > 0 && html`<${NumberList} key=${paper.name} numbers=${all} label=${label} />`}
    ${paper?.url && html`<img src=${paper.url} alt=${`Your document ${paper.name}`} onError=${() => { setPaper(null); setProblem("Your browser cannot show this picture. Open it in another app, save it as a PDF, JPG or PNG, and open that here."); }} />`}
    ${width > 0 && paper?.pages?.map((page) => html`<${PdfPage} key=${page.pageNumber} page=${page} width=${width} tell=${found} />`)}
    ${paper?.cut && html`<p class="hint">Only the first ${MAX_PAGES} pages are shown.</p>`}
  </div>`;
}
