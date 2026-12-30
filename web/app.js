// The frame around every page: steps on the left, the page in the middle, the live return on the
// right. On small screens the steps and the return open over the page.

import { html, options, render, useEffect, useRef, useState } from "./vendor/ui.js";
import { closeBox, demo } from "./modules/demo.js";
import { clearAll, content, findings, identity, isSeen, load, openExample, saved, say, see, start, store, subscribe } from "./modules/store.js";
import { gate } from "./modules/check.js";
import { isOpen, LISTS, section, SECTIONS, titleInText } from "./modules/sections.js";
import { Block, Entries } from "./modules/fields.js";
import { loadAll } from "./modules/files.js";
import { AboutPage, DocumentsPage, EXAMPLES, SituationsPage, StartPage } from "./modules/pages.js";
import { FilePage, OtherStates } from "./modules/finish.js";
import { PrivacyPage } from "./modules/privacy.js";
import { PageEnd, ReviewPage } from "./modules/review.js";
import { outcomeText, ReturnPage, StateStrip, Strip, trust } from "./modules/view.js";
import { PaperPane, usePaper } from "./modules/paper.js";
import { ImportSales } from "./modules/importer.js";
import { lock, MIN_PASSPHRASE, unlock } from "./modules/vault.js";
import { TAX_YEAR } from "./modules/values.js";

/** A part of the address that cannot be read, such as a "%" by itself, stays as it is. No page has that name, so the start opens. */
const readable = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
/** "#/wages/w2.0.box1" is a page and a question on it. On the return it is a form and a line. */
const route = () => location.hash.replace(/^#\/?/, "").split("/").map(readable);
const wanted = ([page, question = ""]) => (page === "return" ? "" : question);

const NAME = demo ? "TaxVault 2026 demo" : "TaxVault 2026";
if (demo) options.vnode = closeBox;

/** Pages to read. They are not steps of the interview, and neither is the start. */
const READING = ["privacy", "about"];
const steps = () => SECTIONS.filter((entry) => entry.id !== "start" && !READING.includes(entry.id) && isOpen(entry, store.facts, store.result));

/** The steps, and where each one stands. Nothing is said about a page before the person has been on it. */
function Steps({ current }) {
  const list = useRef(null);
  useEffect(() => { list.current.querySelector(".current")?.scrollIntoView({ block: "nearest", behavior: "instant" }); }, [current]);
  const left = {};
  const stops = new Set();
  for (const issue of findings(["fix", "unsupported"])) {
    const { page } = store.places.get(issue);
    if (issue.level === "unsupported") stops.add(page);
    else left[page] = (left[page] ?? 0) + 1;
  }
  const checks = gate(identity).filter((step) => step.go === "review");
  const settled = (id) => (id === "review" ? checks.length > 0 && checks.every((step) => step.done) : !["return", "file"].includes(id));
  const state = (id) => {
    if (stops.has(id)) return html`<span class="stop-tag">Not covered</span>`;
    if (!isSeen(id)) return null;
    if (left[id]) return html`<span class="left">${left[id]} left</span>`;
    return settled(id) && html`<span class="mark" aria-hidden="true"></span><span class="for-reader">, done</span>`;
  };
  const groups = new Map();
  for (const entry of steps()) groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry]);
  return html`<div class="steps-list" ref=${list}>${[...groups].map(([group, entries]) => html`<p class="steps-group">${group}</p>
    <ol>${entries.map(({ id, title }) => html`<li key=${id}><a href=${`#/${id}`} class=${id === current ? "current" : ""} aria-current=${id === current ? "page" : undefined}><span>${title}</span>${state(id)}</a></li>`)}</ol>`)}</div>`;
}

/** A native dialog, so focus, Escape and screen readers work without extra code. */
function Dialog({ title, close, children }) {
  const box = useRef(null);
  useEffect(() => { box.current.showModal(); }, []);
  return html`<dialog ref=${box} aria-labelledby="dialog-title" onClose=${close} onClick=${(event) => event.target === box.current && box.current.close()}>
    <div class="dialog-body"><header><h2 id="dialog-title">${title}</h2><button type="button" class="link quiet" onClick=${() => box.current.close()}>Close</button></header>${children}</div>
  </dialog>`;
}

/** Safari does not focus a button that is pressed. A dialog could then not give the focus back to it. */
const opens = (dialog) => (event) => {
  event.currentTarget.focus({ focusVisible: false });
  dialog();
};

/** The same, over the whole of a small screen. A link in it leads back to the page. */
function Sheet({ title, close, children }) {
  const box = useRef(null);
  useEffect(() => { box.current.showModal(); }, []);
  return html`<dialog class="over" ref=${box} aria-label=${title} onClose=${close} onClick=${(event) => event.target.closest("a") && box.current.close()}>
    <p class="over-top"><b>${title}</b><button type="button" class="line-button" onClick=${() => box.current.close()}>Close</button></p>${children}
  </dialog>`;
}

/** Before the return on screen goes away. */
const LeaveDialog = ({ title, action, run, save, close }) => html`<${Dialog} title=${title} close=${close}>
  <p>${store.unsaved ? "What you typed is only in this tab, and this cannot be undone." : "Your file has this return, except for what you typed on the File page."}</p>
  <p class="actions">${store.unsaved && html`<button type="button" class="button" onClick=${save}>Save a file first</button>`}<button type="button" class="line-button" onClick=${() => { close(); run(); }}>${action}</button></p>
</${Dialog}>`;

const FILE_NAME = `my-${TAX_YEAR}-return.taxvault`;
function download(file) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([file], { type: "application/json" })), download: FILE_NAME });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function SaveDialog({ close }) {
  const [phrase, setPhrase] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState("");
  const save = async (event) => {
    event.preventDefault();
    if (phrase.length < MIN_PASSPHRASE) return setProblem(`Use at least ${MIN_PASSPHRASE} characters. Four or five unrelated words work well.`);
    if (phrase !== again) return setProblem("The two passphrases are different.");
    setBusy(true);
    setProblem("");
    try {
      const locked = await lock(content(), phrase, TAX_YEAR);
      download(locked);
      return setFile(locked);
    } catch (error) {
      setBusy(false);
      return setProblem(`The file could not be made. ${error.message}`);
    }
  };
  // The page cannot see whether the browser really wrote the file, so only the person can say so.
  if (file) {
    return html`<${Dialog} title="Check your downloads" close=${close}><div class="saved-file">
      <p>TaxVault asked your browser to save <b>${FILE_NAME}</b>, but it cannot see whether that worked. Look for the file before you close or clear this tab.</p>
      <p class="actions"><button type="button" class="button" onClick=${() => { saved(); say("Saved. Only your passphrase opens the file."); close(); }}>The file is there</button><button type="button" class="line-button" onClick=${() => download(file)}>Save it again</button></p>
      <p class="hint">Until you confirm it, this return counts as not saved.</p>
    </div></${Dialog}>`;
  }
  const type = show ? "text" : "password";
  return html`<${Dialog} title="Save an encrypted file" close=${close}><form onSubmit=${save}>
    <p>The file is locked with a passphrase before it leaves this page. There is no way to recover a lost passphrase, so write it down.</p>
    <label class="box"><span class="label">Passphrase</span><input type=${type} autocomplete="new-password" spellcheck=${false} value=${phrase} onInput=${(event) => setPhrase(event.currentTarget.value)} /></label>
    <label class="box"><span class="label">Passphrase again</span><input type=${type} autocomplete="new-password" spellcheck=${false} value=${again} onInput=${(event) => setAgain(event.currentTarget.value)} /></label>
    <label class="option small"><input type="checkbox" checked=${show} onChange=${(event) => setShow(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">Show what I type</span></label>
    <p class="hint">What you type on the File page, such as Social Security and bank numbers, is not in the file. You type it again when you come back.</p>
    ${problem && html`<p class="error" role="alert">${problem}</p>`}
    <button type="submit" class="button" disabled=${busy}>${busy ? "Encrypting" : "Save the file"}</button>
  </form></${Dialog}>`;
}

function OpenDialog({ close, save }) {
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
    ${store.unsaved && !store.app.example && html`<p>This replaces the return on screen, which is not in a file yet. <button type="button" class="link inline" onClick=${save}>Save it first</button></p>`}
    <label class="line-button file"><input type="file" accept=".taxvault,application/json" onChange=${pick} />${name || "Choose the file"}</label>
    <label class="box"><span class="label">Passphrase</span><input type="password" autocomplete="off" spellcheck=${false} value=${phrase} onInput=${(event) => setPhrase(event.currentTarget.value)} /></label>
    ${problem && html`<p class="error" role="alert">${problem}</p>`}
    <button type="submit" class="button" disabled=${!text || !phrase || busy}>${busy ? "Opening" : "Open the file"}</button>
  </form></${Dialog}>`;
}

/** Which return it is, below the questions that decide it. */
function Verdict() {
  const { residency } = store.result ?? {};
  if (!residency) return null;
  const known = residency.track !== "unknown";
  return html`<div aria-live="polite">${(known || residency.steps.length > 0) && html`<section class=${`verdict ${residency.track}`}>
    ${known && html`<span class="numeral">${residency.track === "dual_status" ? "Dual" : residency.form.replace("Form ", "") || "?"}</span>`}
    <div><p class="finding-title">${residency.headline}</p>${residency.steps.length > 0 && html`<ol>${residency.steps.map((step) => html`<li>${step}</li>`)}</ol>`}</div>
  </section>`}</div>`;
}

function Entry({ entry }) {
  const [importing, setImporting] = useState(false);
  return html`
    ${entry.list && html`<section class="block">${importing ? html`<${ImportSales} done=${() => setImporting(false)} />` : html`<${Entries} key=${entry.id} list=${LISTS[entry.list]} />
      ${entry.id === "sales" && html`<p><button type="button" class="link" disabled=${demo} onClick=${() => setImporting(true)}>Import many sales from a file</button></p>`}`}</section>`}
    ${(entry.blocks ?? []).map((block, index) => html`<${Block} key=${`${entry.id}-${index}`} block=${block} />`)}
    ${entry.id === "residency" && html`<${Verdict} />`}
    ${entry.id === "state" && html`<${OtherStates} />`}
    <${PageEnd} id=${entry.id} />`;
}

const PAGES = { situations: SituationsPage, documents: DocumentsPage, review: ReviewPage, file: FilePage, privacy: PrivacyPage, about: AboutPage };

function App() {
  const [, redraw] = useState(0);
  const [path, setPath] = useState(route());
  const [dialog, setDialog] = useState(null);
  const [menu, setMenu] = useState(false);
  const [side, setSide] = useState("return");
  const [sheet, setSheet] = useState(false);
  const [paper, setPaper] = usePaper();
  const heading = useRef(null);
  const here = useRef(path);
  const first = useRef(true);

  useEffect(() => {
    const again = () => redraw((count) => count + 1);
    const stop = subscribe(again);
    // A page may have changed the return before this frame was listening.
    again();
    return stop;
  }, []);
  useEffect(() => {
    const go = () => {
      const next = route();
      // Going on from one step to another is what makes it seen. Looking something up is not.
      const from = here.current[0];
      if (from !== next[0] && [from, next[0]].every((id) => steps().some((entry) => entry.id === id))) see(from);
      here.current = next;
      store.target = wanted(next);
      setPath(next);
      setMenu(false);
      setSheet(false);
    };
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
    document.title = id === "start" ? NAME : `${entry.title}, ${NAME}`;
    const opening = first.current;
    first.current = false;
    // A question that was asked for has the cursor by now, and is in view.
    const found = wanted(path) && !store.target;
    store.target = "";
    if (opening || found || (id === "return" && path[2])) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, [id, path[1]]);

  // The page may be closed, for example when someone follows an old link to it.
  const list = steps();
  const place = SECTIONS.indexOf(entry);
  const next = list.find((step) => SECTIONS.indexOf(step) > place);
  const before = list.findLast((step) => SECTIONS.indexOf(step) < place);
  const Page = PAGES[id];
  const wide = ["return", "file", "start", ...READING].includes(id);
  const blank = Object.keys(store.facts).length <= 1;
  const { example } = store.app;
  // In the demo there is no document of one's own to put beside the boxes.
  const typing = !demo && !wide && !["review", "documents", "situations", "residency"].includes(id);
  const status = example ? `${demo ? "Demo" : "Example"}: ${example}` : !store.tabCopy ? "Not kept if you reload. Save a file" : blank ? "" : store.unsaved ? "Kept in this tab only" : "Saved to your file";

  const leave = (dialog) => {
    setMenu(false);
    if (blank || example) dialog.run();
    else setDialog({ kind: "leave", ...dialog });
  };
  const clear = () => leave({
    title: "Clear this return?", action: "Clear everything",
    run: () => { clearAll(); setPaper(null); location.hash = "#/start"; say("This tab is clear. Files you saved or opened are still on your device."); },
  });
  const more = html`<a class="link quiet" href="#/privacy">Privacy</a>
    <a class="link quiet" href="#/about">About</a>
    ${!blank && !demo && html`<button type="button" class="link quiet" onClick=${clear}>${example ? "Close the example" : "Clear"}</button>`}
    ${!demo && html`<button type="button" class="link quiet" onClick=${() => { setMenu(false); setDialog({ kind: "open" }); }}>Open</button>`}`;
  const panel = html`
    ${typing && html`<div class="side-tabs" role="group" aria-label="What to show here"><button type="button" aria-pressed=${side === "return"} onClick=${() => setSide("return")}>Your return</button><button type="button" aria-pressed=${side === "paper"} onClick=${() => setSide("paper")}>Your document</button></div>`}
    ${typing && side === "paper" ? html`<${PaperPane} paper=${paper} setPaper=${setPaper} />` : id === "state" && store.result?.california ? html`<${StateStrip} />` : html`<${Strip} />`}`;
  const save = () => setDialog({ kind: "save" });
  const close = () => setDialog(null);
  return html`
    <a class="skip" href="#main" onClick=${(event) => { event.preventDefault(); heading.current?.focus(); }}>Skip to the page</a>
    <header class="top">
      <a class="brand" href="#/start"><b>TaxVault</b> <span>2026</span></a>
      <span class="save-status">${status}</span>
      <span class="top-actions">
        <span class="wide-only">${more}</span>
        ${!demo && html`<button type="button" class="line-button" disabled=${blank} onClick=${opens(save)}>Save</button>`}
        ${id !== "start" && html`<button type="button" class="line-button menu-button" aria-haspopup="dialog" onClick=${opens(() => setMenu(true))}>Steps</button>`}
      </span>
    </header>
    <div class=${`frame ${id === "start" ? "bare" : wide ? "wide" : ""}`}>
      ${id !== "start" && html`<nav class="steps" aria-label="Steps"><${Steps} current=${id} /></nav>`}
      <main id="main">
        ${demo && id !== "start" && html`<p class="demo-note">This is a demo with made-up people. You cannot enter or file anything here. ${!READING.includes(id) && "This page speaks to the person in the example, not to you. "}<a href="#/start">Open another example</a></p>`}
        ${id !== "start" && html`<header class="page-head"><h1 ref=${heading} tabindex="-1">${entry.title}</h1>${entry.intro && html`<p class="lead">${entry.intro}</p>`}</header>`}
        ${id === "start" && html`<${StartPage} heading=${heading} openFile=${() => setDialog({ kind: "open" })} leave=${leave} />`}
        ${id === "return" && html`<${ReturnPage} route=${path} />`}
        ${Page && html`<${Page} />`}
        ${["situations", "documents"].includes(id) && html`<${PageEnd} id=${id} />`}
        ${!Page && id !== "start" && id !== "return" && html`<${Entry} key=${id} entry=${entry} />`}
        ${id !== "start" && html`<nav class="turn" aria-label="Next page">
          ${READING.includes(id) ? html`<a class="link" href=${blank ? "#/start" : "#/review"}>${blank ? "Back to start" : "Go to review"}</a>` : before ? html`<a class="link" href=${`#/${before.id}`}>Back to ${titleInText(before.id)}</a>` : html`<a class="link" href="#/start">Back to start</a>`}
          ${place < SECTIONS.indexOf(section("review")) && next.id !== "review" && !blank && isSeen("review") && html`<a class="link" href="#/review">Go to review</a>`}
          ${next && html`<a class="button" href=${`#/${next.id}`}>Next: ${titleInText(next.id)}</a>`}
        </nav>`}
      </main>
      ${!wide && html`<aside aria-label="Your return so far">${!sheet && panel}</aside>`}
    </div>
    ${!wide && store.result?.federal && html`<button type="button" class="outcome-bar" aria-haspopup="dialog" onClick=${opens(() => setSheet(true))}><span>${outcomeText()}</span><span class=${trust().stop ? "stop-tag" : ""}>${trust().few}</span></button>`}
    ${menu && html`<${Sheet} title="Steps" close=${() => setMenu(false)}><nav aria-label="Steps"><${Steps} current=${id} /></nav><p class="over-more">${more}</p></${Sheet}>`}
    ${sheet && !wide && html`<${Sheet} title="Your return so far" close=${() => setSheet(false)}>${panel}</${Sheet}>`}
    ${store.notice && html`<div class="notice" role="status">${store.notice.text}${store.notice.action && html` <button type="button" class="link" onClick=${store.notice.run}>${store.notice.action}</button>`}</div>`}
    ${dialog?.kind === "save" && html`<${SaveDialog} close=${close} />`}
    ${dialog?.kind === "open" && html`<${OpenDialog} close=${close} save=${save} />`}
    ${dialog?.kind === "leave" && html`<${LeaveDialog} ...${dialog} close=${close} save=${save} />`}`;
}

const root = document.getElementById("app");
try {
  store.target = wanted(route());
  await start();
  loadAll({ forms: Object.keys(store.maps.forms), examples: EXAMPLES.map(([id]) => id) });
  // Somebody's return is always open in the demo, also when a link leads to a page in the middle of it.
  if (demo) await openExample(EXAMPLES[0][0]);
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
