// The frame around every page: steps on the left, the page in the middle, the live return on
// the right.

import { html, render, useEffect, useRef, useState } from "./vendor/ui.js";
import { clearAll, content, findings, load, saved, say, start, store, subscribe } from "./modules/store.js";
import { isOpen, LISTS, screenFor, section, SECTIONS, titleInText } from "./modules/sections.js";
import { Block, Entries } from "./modules/fields.js";
import { AboutPage, DocumentsPage, SituationsPage, StartPage } from "./modules/pages.js";
import { FilePage, Finding, OtherStates, ReviewPage } from "./modules/finish.js";
import { outcomeText, ReturnPage, StateStrip, Strip } from "./modules/view.js";
import { PaperPane } from "./modules/paper.js";
import { ImportSales } from "./modules/importer.js";
import { lock, MIN_PASSPHRASE, unlock } from "./modules/vault.js";
import { plural, TAX_YEAR } from "./modules/values.js";

const route = () => location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
const openSections = () => SECTIONS.filter((entry) => entry.id !== "start" && isOpen(entry, store.facts, store.result));

/** Open answers for each screen, from the engine's findings. */
function openCounts() {
  const counts = {};
  for (const issue of findings(["fix", "unsupported"])) {
    const id = screenFor(issue.section);
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

function Steps({ current, close }) {
  const counts = openCounts();
  let group = "";
  return html`<ol class="steps-list">${openSections().map((entry) => {
    const heading = entry.group !== group && entry.group;
    group = entry.group;
    const count = counts[entry.id];
    return html`${heading && html`<li class="steps-group">${heading}</li>`}<li>
      <a href=${`#/${entry.id}`} class=${entry.id === current ? "current" : ""} aria-current=${entry.id === current ? "page" : undefined} onClick=${close}>
        <span>${entry.title}</span>${count && html`<span class="count" title=${`${count} open`}>${count}<span class="for-reader"> open</span></span>`}
      </a></li>`;
  })}</ol>`;
}

/** A native dialog, so focus, Escape and screen readers work without extra code. */
function Dialog({ title, close, children }) {
  const box = useRef(null);
  useEffect(() => { box.current.showModal(); }, []);
  return html`<dialog ref=${box} aria-labelledby="dialog-title" onClose=${close} onClick=${(event) => event.target === box.current && box.current.close()}>
    <div class="dialog-body"><header><h2 id="dialog-title">${title}</h2><button type="button" class="link quiet" onClick=${() => box.current.close()}>Close</button></header>${children}</div>
  </dialog>`;
}

function SaveDialog({ close }) {
  const [phrase, setPhrase] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    if (phrase.length < MIN_PASSPHRASE) return setProblem(`Use at least ${MIN_PASSPHRASE} characters. Four or five unrelated words work well.`);
    if (phrase !== again) return setProblem("The two passphrases are different.");
    setBusy(true);
    const file = await lock(content(), phrase, TAX_YEAR);
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([file], { type: "application/json" })), download: `my-2026-return.taxvault` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    saved();
    say("Saved to your downloads. Only your passphrase opens it.");
    return close();
  };
  const type = show ? "text" : "password";
  return html`<${Dialog} title="Save an encrypted file" close=${close}><form onSubmit=${save}>
    <p>The file is locked with a passphrase before it leaves this page. There is no way to recover a lost passphrase, so write it down.</p>
    <label class="box"><span class="label">Passphrase</span><input type=${type} autocomplete="new-password" value=${phrase} onInput=${(event) => setPhrase(event.currentTarget.value)} /></label>
    <label class="box"><span class="label">Passphrase again</span><input type=${type} autocomplete="new-password" value=${again} onInput=${(event) => setAgain(event.currentTarget.value)} /></label>
    <label class="option small"><input type="checkbox" checked=${show} onChange=${(event) => setShow(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">Show what I type</span></label>
    <p class="hint">Taxpayer numbers and bank details are not in the file. You type them again on the last page.</p>
    ${problem && html`<p class="error" role="alert">${problem}</p>`}
    <button type="submit" class="button" disabled=${busy}>${busy ? "Encrypting" : "Save the file"}</button>
  </form></${Dialog}>`;
}

function OpenDialog({ close }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [phrase, setPhrase] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const pick = async (event) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setProblem("");
    setName(file.name);
    setText(await file.text());
  };
  const open = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      load(await unlock(text, phrase, TAX_YEAR));
      say("Your return is open.");
      location.hash = "#/review";
      close();
    } catch (error) {
      setProblem(error.message);
      setBusy(false);
    }
  };
  return html`<${Dialog} title="Open a saved file" close=${close}><form onSubmit=${open}>
    ${Object.keys(store.facts).length > 1 && html`<p>This replaces the return on screen.</p>`}
    <label class="line-button file"><input type="file" accept=".taxvault,application/json" onChange=${pick} />${name || "Choose the file"}</label>
    <label class="box"><span class="label">Passphrase</span><input type="password" autocomplete="off" value=${phrase} onInput=${(event) => setPhrase(event.currentTarget.value)} /></label>
    ${problem && html`<p class="error" role="alert">${problem}</p>`}
    <button type="submit" class="button" disabled=${!text || !phrase || busy}>${busy ? "Opening" : "Open the file"}</button>
  </form></${Dialog}>`;
}

/** What the page still needs, at the bottom of each entry screen. */
function PageFindings({ id }) {
  const issues = (store.result?.issues ?? []).filter((issue) => screenFor(issue.section) === id && issue.level !== "note");
  if (!issues.length) return null;
  return html`<section class="block page-findings"><h2>${issues.some((issue) => ["fix", "unsupported"].includes(issue.level)) ? "Still open on this page" : "To check on this page"}</h2>
    <ul class="findings">${issues.map((issue) => html`<${Finding} key=${issue.code} issue=${issue} plain=${true} />`)}</ul></section>`;
}

function Verdict() {
  const { residency } = store.result ?? {};
  if (!residency) return null;
  return html`<section class=${`verdict ${residency.track}`} aria-live="polite">
    <span class="numeral">${residency.track === "dual_status" ? "Dual" : residency.form.replace("Form ", "") || "?"}</span>
    <div><p class="finding-title">${residency.headline}</p>${residency.steps.length > 0 && html`<ol>${residency.steps.map((step) => html`<li>${step}</li>`)}</ol>`}</div>
  </section>`;
}

function Entry({ entry }) {
  const [importing, setImporting] = useState(false);
  return html`
    ${entry.id === "residency" && html`<${Verdict} />`}
    ${entry.list && html`<section class="block">${importing ? html`<${ImportSales} done=${() => setImporting(false)} />` : html`<${Entries} key=${entry.id} list=${LISTS[entry.list]} />
      ${entry.id === "sales" && html`<p><button type="button" class="link" onClick=${() => setImporting(true)}>Import many sales from a file</button></p>`}`}</section>`}
    ${(entry.blocks ?? []).map((block, index) => html`<${Block} key=${`${entry.id}-${index}`} block=${block} />`)}
    ${entry.id === "state" && html`<${OtherStates} />`}
    <${PageFindings} id=${entry.id} />`;
}

const PAGES = { situations: SituationsPage, documents: DocumentsPage, review: ReviewPage, file: FilePage, about: AboutPage };

function App() {
  const [, redraw] = useState(0);
  const [path, setPath] = useState(route());
  const [dialog, setDialog] = useState("");
  const [menu, setMenu] = useState(false);
  const [side, setSide] = useState("return");
  const [sheet, setSheet] = useState(false);
  const heading = useRef(null);
  const first = useRef(true);

  useEffect(() => {
    const again = () => redraw((count) => count + 1);
    const stop = subscribe(again);
    // A page may have changed the return before this frame was listening.
    again();
    return stop;
  }, []);
  useEffect(() => {
    const go = () => { setPath(route()); setMenu(false); setSheet(false); };
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  useEffect(() => {
    const warn = (event) => { if (store.unsaved && !store.app.example) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const id = section(path[0] || "start").id;
  const entry = section(id);
  useEffect(() => {
    document.title = id === "start" ? "TaxVault 2026" : `${entry.title}, TaxVault 2026`;
    if (first.current) { first.current = false; return; }
    if (!path[2]) { window.scrollTo(0, 0); heading.current?.focus({ preventScroll: true }); }
  }, [id, path[1]]);

  // The page may be closed, for example when someone follows an old link to it.
  const steps = openSections();
  const next = steps.find((step) => SECTIONS.indexOf(step) > SECTIONS.indexOf(entry));
  const before = steps.findLast((step) => SECTIONS.indexOf(step) < SECTIONS.indexOf(entry));
  const Page = PAGES[id];
  const wide = ["return", "about", "file", "start"].includes(id);
  const blank = Object.keys(store.facts).length <= 1;
  const entering = !wide && id !== "review" && id !== "documents" && id !== "situations" && id !== "residency";
  const status = store.app.example ? `Example: ${store.app.example}` : !store.tabCopy ? "Not kept if you reload. Save a file" : blank ? "" : store.unsaved ? "Kept in this tab only" : "Saved to your file";

  const clear = () => {
    if (confirm("Clear everything in this tab? This cannot be undone unless you saved a file.")) { clearAll(); location.hash = "#/start"; }
  };
  const more = html`${!blank && html`<button type="button" class="link quiet" onClick=${clear}>${store.app.example ? "Close the example" : "Clear"}</button>`}
    <button type="button" class="link quiet" onClick=${() => setDialog("open")}>Open</button>`;
  return html`
    <a class="skip" href="#main" onClick=${(event) => { event.preventDefault(); heading.current?.focus(); }}>Skip to the page</a>
    <header class="top">
      <a class="brand" href="#/start"><b>TaxVault</b> <span>2026</span></a>
      <span class="save-status">${status}</span>
      <span class="top-actions">
        <span class="wide-only">${more}</span>
        <button type="button" class="line-button" disabled=${blank} onClick=${() => setDialog("save")}>Save</button>
      </span>
      ${id !== "start" && html`<button type="button" class="line-button menu-button" aria-expanded=${menu} onClick=${() => setMenu(!menu)}>${menu ? "Close" : "Steps"}</button>`}
    </header>
    <div class=${`frame ${id === "start" ? "bare" : wide ? "wide" : ""}`}>
      ${id !== "start" && html`<nav class=${`steps ${menu ? "open" : ""}`} aria-label="Steps"><${Steps} current=${id} close=${() => setMenu(false)} /><p class="narrow-only">${more}</p></nav>`}
      <main id="main">
        ${id !== "start" && html`<header class="page-head"><h1 ref=${heading} tabindex="-1">${entry.title}</h1>${entry.intro && html`<p class="lead">${entry.intro}</p>`}</header>`}
        ${id === "start" && html`<${StartPage} openFile=${() => setDialog("open")} />`}
        ${id === "return" && html`<${ReturnPage} route=${path} />`}
        ${Page && html`<${Page} />`}
        ${["situations", "documents"].includes(id) && html`<${PageFindings} id=${id} />`}
        ${!Page && id !== "start" && id !== "return" && html`<${Entry} key=${id} entry=${entry} />`}
        ${id !== "start" && html`<nav class="turn" aria-label="Next page">
          ${before ? html`<a class="link" href=${`#/${before.id}`}>Back to ${titleInText(before.id)}</a>` : html`<a class="link" href="#/start">Back to start</a>`}
          ${next && !["file", "about"].includes(id) && html`<a class="button" href=${`#/${next.id}`}>Next: ${titleInText(next.id)}</a>`}
        </nav>`}
      </main>
      ${!wide && html`<aside class=${sheet ? "open" : ""} aria-label="Your return so far">
        ${entering && html`<div class="side-tabs" role="group" aria-label="What to show here"><button type="button" aria-pressed=${side === "return"} onClick=${() => setSide("return")}>Your return</button><button type="button" aria-pressed=${side === "paper"} onClick=${() => setSide("paper")}>Your document</button></div>`}
        ${entering && side === "paper" ? html`<${PaperPane} />` : id === "state" && store.result?.california ? html`<${StateStrip} />` : html`<${Strip} />`}
        <button type="button" class="line-button sheet-close" onClick=${() => setSheet(false)}>Close</button>
      </aside>`}
    </div>
    ${!wide && store.result?.federal && html`<button type="button" class="outcome-bar" aria-expanded=${sheet} onClick=${() => setSheet(true)}><span>${outcomeText()}</span><span>${findings(["fix", "unsupported"]).length ? `${plural(findings(["fix", "unsupported"]).length, "item")} open` : "See the return"}</span></button>`}
    ${store.notice && html`<div class="notice" role="status">${store.notice.text}${store.notice.action && html` <button type="button" class="link" onClick=${store.notice.run}>${store.notice.action}</button>`}</div>`}
    ${dialog === "save" && html`<${SaveDialog} close=${() => setDialog("")} />`}
    ${dialog === "open" && html`<${OpenDialog} close=${() => setDialog("")} />`}`;
}

const root = document.getElementById("app");
try {
  await start();
  root.textContent = "";
  render(html`<${App} />`, root);
} catch (error) {
  root.innerHTML = "";
  const box = document.createElement("div");
  box.className = "loading";
  box.append(
    Object.assign(document.createElement("p"), { textContent: "TaxVault could not start." }),
    Object.assign(document.createElement("p"), { textContent: error.message }),
    Object.assign(document.createElement("button"), { textContent: "Try again", className: "button", onclick: () => location.reload() }),
  );
  root.append(box);
}
