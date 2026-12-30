// The return itself: a live strip of Form 1040, and every form line by line. Any line opens
// to show how it was worked out and which lines fed it.

import { html, useEffect, useRef, useState } from "../vendor/ui.js";
import { findings, get, store } from "./store.js";
import { showMoney, plural } from "./values.js";

/** Lines of the main form shown in the strip. The first group always shows. */
const ALWAYS = ["1z", "9", "11a", "12e", "12a", "15", "16", "24a", "33"];
/** Enough of someone else's return to see what the strip is. */
const EXAMPLE = ["1z", "9", "11a", "15", "16", "24a", "33"];
const OFTEN = ["1k", "2b", "3b", "4b", "5b", "6b", "7a", "8", "10", "12b", "12f", "13a", "13b", "17", "21", "23", "23d", "25d", "26", "32c"];

const allForms = () => [...(store.result?.federal?.forms ?? []), ...(store.result?.california?.forms ?? [])];
/** A form in the address. The browser keeps addresses in its history, and a copy can have the name of a business, so copies have a number there. */
const formKey = (form) => (form.copy ? `${form.id}.${allForms().filter(({ id }) => id === form.id).indexOf(form) + 1}` : form.id);
const isWorksheet = (form) => form.id.startsWith("ws_");
export const formTitle = (form) => (isWorksheet(form) ? form.title : form.copy ? `${form.name}, ${form.copy}` : form.name);

function amountOf(line) {
  if (line.kind === "money") return showMoney(line.value);
  if (line.kind === "ratio") return String(Number(line.value));
  if (line.kind === "check") return line.value ? "Yes" : "";
  return String(line.value);
}
const isEmpty = (line) => (line.kind === "check" ? !line.value : line.value === "" || Number(line.value) === 0);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Turns "Schedule 2, line 21" inside an explanation into a link to that line. */
function Explained({ text, still }) {
  const forms = still ? [] : allForms();
  const parts = [];
  let rest = text;
  while (rest) {
    let first = null;
    for (const form of forms) {
      const match = new RegExp(`(?<![\\w-])${escape(isWorksheet(form) ? form.title : form.name)}(?![\\w-])(?:, line (\\w+))?`).exec(rest);
      if (match && (!first || match.index < first.match.index || (match.index === first.match.index && match[0].length > first.match[0].length))) first = { match, form };
    }
    if (!first) break;
    parts.push(rest.slice(0, first.match.index));
    parts.push(html`<a href=${`#/return/${formKey(first.form)}${first.match[1] ? `/${first.match[1]}` : ""}`}>${first.match[0]}</a>`);
    rest = rest.slice(first.match.index + first.match[0].length);
  }
  return html`<p>${parts}${rest}</p>`;
}

/**
 * What stands in the last column. A box that is checked on the form is checked here. Where the yes
 * box and the no box of a question carry the same words, a mark would not say which one it is, so
 * the answer is written out.
 */
function Amount({ form, line }) {
  if (line.kind !== "check" || !line.value) return html`<span class="line-amount">${amountOf(line)}</span>`;
  const [, question, side] = /^(.*)_(yes|no)$/.exec(line.id) ?? [];
  const other = form.lines.find((entry) => entry.id === `${question}_${side === "yes" ? "no" : "yes"}`);
  return other?.label === line.label
    ? html`<span class="line-amount">${side === "yes" ? "Yes" : "No"}</span>`
    : html`<span class="line-amount checked"><span class="for-reader">Checked</span></span>`;
}

/** One line of a form. Opens in place. */
export function Line({ form, line, open, onToggle, strong, still }) {
  const row = useRef(null);
  const sources = (line.from ?? []).map((id) => form.lines.find((entry) => entry.id === id)).filter((entry) => entry && !isEmpty(entry));
  const number = /^\d/.test(line.id) && !/[._]/.test(line.id) ? line.id : "";
  return html`<li class=${`line ${open ? "open" : ""} ${strong ? "strong" : ""}`} ref=${row} data-line=${line.id}>
    <button type="button" class="line-row" aria-expanded=${open} onClick=${onToggle}>
      <span class="line-number">${number}</span><span class="line-label">${line.label}</span><${Amount} form=${form} line=${line} />
    </button>
    ${open && html`<div class="line-how">
      ${line.how ? html`<${Explained} text=${line.how} still=${still} />` : html`<p>From what you entered.</p>`}
      ${!still && sources.length > 0 && html`<ul class="line-sources">${sources.map((entry) => html`<li><a href=${`#/return/${formKey(form)}/${entry.id}`}><span>${entry.id}</span> ${entry.label} <b>${amountOf(entry)}</b></a></li>`)}</ul>`}
    </div>`}
  </li>`;
}

/** What the return needs before there is anything to show. */
function Waiting({ residency }) {
  const step = (done, page, words) => html`<li class=${done ? "done" : ""}><span class="mark" aria-hidden="true"></span>${done ? html`<span>${words}<span class="for-reader">, done</span></span>` : html`<a href=${`#/${page}`}>${words}</a>`}</li>`;
  return html`<div class="strip empty">
    <p>Your return appears here, line by line, once TaxVault knows two things:</p>
    <ul class="waiting">${step(Boolean(residency?.form), "residency", "Which return you file")}${step(Boolean(get("filing.status")), "people", "Your filing status")}</ul>
  </div>`;
}

/** The mint strip beside every screen. `example` shows someone else's return, with no links. */
export function Strip({ example, start = "" }) {
  const [open, setOpen] = useState(start);
  const result = example ?? store.result ?? {};
  const { federal, residency, error } = result;
  if (error) return html`<div class="strip"><p>${error}</p></div>`;
  if (!federal && residency?.track === "dual_status") return html`<div class="strip empty"><p><b>Not covered</b></p><p>${residency.headline}</p></div>`;
  if (!federal) return html`<${Waiting} residency=${residency} />`;
  const form = federal.forms[0];
  const { summary } = federal;
  const lines = form.lines.filter((line) => line.kind === "money" && (example ? EXAMPLE.includes(line.id) : ALWAYS.includes(line.id) || (OFTEN.includes(line.id) && !isEmpty(line))));
  const bottom = Number(summary.owed) > 0 ? form.lines.find((line) => line.id === "37") : form.lines.find((line) => line.id === "35a") ?? form.lines.find((line) => line.id === "34");
  return html`<div class="strip">
    <p class="strip-form"><span class="numeral">${form.name.replace("Form ", "")}</span><span>${example ? "An example" : "Your return so far"}</span></p>
    <p class="outcome"><span>${Number(summary.owed) > 0 ? "You owe" : "Refund"}</span><b>$${showMoney(Number(summary.owed) > 0 ? summary.owed : bottom?.value ?? 0)}</b></p>
    <p class=${`outcome-state ${!example && trust().stop ? "stop" : ""}`}>${example ? "Open any line to see how it was worked out." : trust().words}</p>
    <ol class="lines">
      ${lines.map((line) => html`<${Line} key=${line.id} form=${form} line=${line} open=${open === line.id} onToggle=${() => setOpen(open === line.id ? "" : line.id)} strong=${["9", "11a", "15", "24a", "33"].includes(line.id)} still=${Boolean(example)} />`)}
    </ol>
    ${!example && html`<a class="strip-more" href="#/return">Read every form</a>`}
  </div>`;
}

const STATE_LINES = { ca540: ["13", "17", "18", "19", "31", "64", "78"], ca540nr: ["13", "17", "19", "32", "35", "40", "74", "88"] };

/** What keeps the California estimate from being shown. Half of the answers would give a number that looks like a result. */
const stateLeft = () => findings(["unsupported", "fix"], "california");

/** California, in the same place, while the state questions are on screen. */
export function StateStrip() {
  const [open, setOpen] = useState("");
  const { summary, forms } = store.result.california;
  const [form] = forms;
  const left = stateLeft();
  const name = html`<p class="strip-form"><span class="numeral">${summary.form.replace("Form ", "")}</span><span>California estimate</span></p>`;
  if (left.length) {
    const stop = left.some((issue) => issue.level === "unsupported");
    return html`<div class="strip">${name}<p class=${`outcome-state ${stop ? "stop" : ""}`}>${stop ? "TaxVault cannot estimate this California return." : `${plural(left.length, "question")} left. The estimate appears when ${left.length === 1 ? "it is" : "they are"} answered.`}</p></div>`;
  }
  const lines = form.lines.filter((line) => STATE_LINES[form.id].includes(line.id));
  const owes = Number(summary.owed) > 0;
  return html`<div class="strip">
    ${name}
    <p class="outcome"><span>${owes ? "You owe" : "Refund"}</span><b>$${showMoney(owes ? summary.owed : summary.refund)}</b></p>
    ${(trust().stop || trust().left > 0) && html`<p class="outcome-state">It starts from your federal return, which is not finished, so this can still change.</p>`}
    <ol class="lines">
      ${lines.map((line) => html`<${Line} key=${line.id} form=${form} line=${line} open=${open === line.id} onToggle=${() => setOpen(open === line.id ? "" : line.id)} strong=${["17", "19", "35", "64", "74"].includes(line.id)} />`)}
    </ol>
    <a class="strip-more" href=${`#/return/${formKey(form)}`}>Read the worksheet</a>
  </div>`;
}

/** How far the number can be trusted, in a few words and in a sentence. California is an estimate of its own. */
export function trust(issues = store.result?.issues ?? []) {
  const count = (level) => issues.filter((issue) => issue.level === level && issue.section !== "california").length;
  const left = count("fix");
  if (count("unsupported")) return { stop: true, few: "Not covered", words: "Do not rely on this number. Something on this return is not covered." };
  return left ? { left, few: `${plural(left, "question")} left`, words: `${plural(left, "question")} left, so this can still change.` } : { few: "See the return", words: "Every question is answered." };
}

export const outcomeText = () => {
  const summary = store.result?.federal?.summary;
  if (!summary) return "No result yet";
  return Number(summary.owed) > 0 ? `You owe $${showMoney(summary.owed)}` : `Refund $${showMoney(summary.refund)}`;
};

/** Lines in the order the form prints them. The engine works some of them out later. */
function inFormOrder(lines) {
  let place = [0, ""];
  return lines
    .map((line) => {
      const [, number, letter] = /^(\d+)([a-z]?)/.exec(line.id) ?? [];
      if (number) place = [Number(number), letter];
      return { line, place };
    })
    .sort((a, b) => a.place[0] - b.place[0] || a.place[1].localeCompare(b.place[1]))
    .map(({ line }) => line);
}

/** Every form in the return, with the reason each one is there. */
export function ReturnPage({ route }) {
  const [, key = "", lineId = ""] = route;
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(lineId);
  // On a small screen the list of forms folds, so that the form itself comes first.
  const [choosing, setChoosing] = useState(false);
  const page = useRef(null);
  const forms = allForms();
  useEffect(() => {
    setOpen(lineId);
    setChoosing(false);
    if (lineId) page.current?.querySelector(`[data-line="${CSS.escape(lineId)}"]`)?.scrollIntoView({ block: "center" });
  }, [key, lineId]);
  if (!forms.length) return html`<p class="empty-state">There is no return yet. Answer <a href="#/residency">which return you file</a> and choose a <a href="#/people">filing status</a> first.</p>`;
  const form = forms.find((entry) => formKey(entry) === key) ?? forms[0];
  const lines = inFormOrder(form.lines).filter((line) => all || !isEmpty(line) || line.id === lineId);
  const group = (title, list) => list.length > 0 && html`<h2>${title}</h2><ul class="form-list">${list.map((entry) => html`<li><a class=${entry === form ? "current" : ""} aria-current=${entry === form ? "page" : undefined} href=${`#/return/${formKey(entry)}`}>${formTitle(entry)}${!isWorksheet(entry) && html`<small>${entry.title}</small>`}</a></li>`)}</ul>`;
  const federal = store.result.federal?.forms ?? [];
  return html`<div class="reader" ref=${page}>
    <button type="button" class="line-button form-switch" aria-expanded=${choosing} onClick=${() => setChoosing(!choosing)}>${choosing ? "Close the list" : `Choose another form (${forms.length})`}</button>
    <nav class=${`form-nav ${choosing ? "open" : ""}`} aria-label="Forms">
      ${group("In your packet", federal.filter((entry) => entry.attach))}
      ${group("Worksheets", federal.filter((entry) => !entry.attach && isWorksheet(entry)))}
      ${group("Worked out, not filed", federal.filter((entry) => !entry.attach && !isWorksheet(entry)))}
      ${group("California estimate", store.result.california?.forms ?? [])}
    </nav>
    <section class="sheet">
      <header class="sheet-head">${!isWorksheet(form) && html`<span class="numeral">${form.name.replace(/^(California )?Form | \(worksheet\)$/g, "")}</span>`}<div><h2>${form.title}</h2>${form.id.startsWith("ca") && html`<p>A worksheet for California, not a form to file</p>`}${form.copy && html`<p>${form.copy}</p>`}${form.why && html`<p class="hint">Why it is here: ${form.why}.</p>`}</div></header>
      ${form.id.startsWith("ca") && stateLeft().length > 0 && html`<p class="page-state">This worksheet is not complete, so it shows no refund and no amount you owe. <a href="#/state">Go to State taxes</a></p>`}
      ${lines.length ? html`<ol class="lines">${lines.map((line) => html`<${Line} key=${line.id} form=${form} line=${line} open=${open === line.id} onToggle=${() => setOpen(open === line.id ? "" : line.id)} />`)}</ol>` : html`<p class="empty-state">Every line on this form is empty.</p>`}
      <label class="option small"><input type="checkbox" data-view checked=${all} onChange=${(event) => setAll(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">Show empty lines too</span></label>
    </section>
  </div>`;
}
