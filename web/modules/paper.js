// Shows a document from your device beside the form while you type. The file is drawn in this
// tab and is not kept. Numbers in a PDF can be clicked to fill the box you were in.

import { html, useEffect, useRef, useState } from "../vendor/ui.js";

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
  const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs.getDocument({ data: bytes, isEvalSupported: false, disableAutoFetch: true }).promise;
}

/** Places of the numbers on a page, as fractions of its size. */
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
      });
    }
  }
  return found;
}

function PdfPage({ page, width }) {
  const canvas = useRef(null);
  const [numbers, setNumbers] = useState([]);
  useEffect(() => {
    let stopped = false;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const sharp = Math.min(window.devicePixelRatio || 1, 2);
    const area = canvas.current;
    area.width = Math.floor(viewport.width * sharp);
    area.height = Math.floor(viewport.height * sharp);
    const task = page.render({ canvas: area, canvasContext: area.getContext("2d"), viewport, transform: [sharp, 0, 0, sharp, 0, 0] });
    task.promise.catch(() => {});
    numbersOn(page, viewport).then((list) => !stopped && setNumbers(list));
    return () => { stopped = true; task.cancel(); };
  }, [page, width]);
  const pc = (part) => `${part * 100}%`;
  return html`<div class="pdf-page">
    <canvas ref=${canvas}></canvas>
    ${numbers.map((n) => html`<button type="button" class="pdf-number" tabindex="-1" title=${`Use ${n.text}`} aria-label=${`Use ${n.text}`}
      style=${{ left: pc(n.left), top: pc(n.top), width: pc(n.width), height: pc(n.height) }} onClick=${() => target?.fill(n.text)}></button>`)}
  </div>`;
}

export function PaperPane() {
  const [paper, setPaper] = useState(null);
  const [problem, setProblem] = useState("");
  const [label, setLabel] = useState(target?.label ?? "");
  const [width, setWidth] = useState(0);
  const pane = useRef(null);
  useEffect(() => { tell = setLabel; return () => { tell = () => {}; }; }, []);
  useEffect(() => { setWidth(pane.current?.clientWidth ?? 340); }, [paper]);
  useEffect(() => () => paper?.url && URL.revokeObjectURL(paper.url), [paper]);

  const open = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setProblem("");
    try {
      if (file.type.startsWith("image/")) {
        setPaper({ name: file.name, url: URL.createObjectURL(file) });
        return;
      }
      const document = await readPdf(new Uint8Array(await file.arrayBuffer()));
      const count = Math.min(document.numPages, MAX_PAGES);
      const pages = await Promise.all(Array.from({ length: count }, (_, index) => document.getPage(index + 1)));
      setPaper({ name: file.name, pages, cut: document.numPages > MAX_PAGES });
    } catch (error) {
      setProblem(error?.name === "PasswordException" ? "This PDF has a password. Open it in another app and save a copy without one." : "This file could not be opened. Use a PDF or a picture.");
    }
  };
  return html`<div class="paper-pane" ref=${pane}>
    <p class="intro">Open a W-2 or 1099 here and copy it box by box. The file stays on this device and is not saved.</p>
    <label class="line-button file"><input type="file" accept="application/pdf,image/*" onChange=${open} />${paper ? "Open another document" : "Open a document"}</label>
    ${problem && html`<p class="error" role="alert">${problem}</p>`}
    ${paper && html`<p class="paper-name">${paper.name}<button type="button" class="link quiet" onClick=${() => setPaper(null)}>Close</button></p>`}
    ${paper?.pages && html`<p class="hint">${label ? html`Click a number to put it in <b>${label}</b>.` : "Click into an amount box first, then click a number in the document."}</p>`}
    ${paper?.url && html`<img src=${paper.url} alt=${`Your document ${paper.name}`} />`}
    ${width > 0 && paper?.pages?.map((page) => html`<${PdfPage} key=${page.pageNumber} page=${page} width=${width} />`)}
    ${paper?.cut && html`<p class="hint">Only the first ${MAX_PAGES} pages are shown.</p>`}
  </div>`;
}
