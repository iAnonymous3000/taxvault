// What is left to answer, at the end of each page and all together on Review, and the last look:
// the points only the person can check, and each entry next to its paper.

import { html, useLayoutEffect, useRef, useState } from "../vendor/ui.js";
import { demo } from "./demo.js";
import { findings, get, isMarked, isPaperMarked, isSeen, mark, markPaper, see, seek, store, unread } from "./store.js";
import { filingNeed, isReviewed, papers, review } from "./check.js";
import { Check } from "./fields.js";
import { isBlank } from "./questions.js";
import { section, SECTIONS, titleInText } from "./sections.js";
import { dollars, percent, plural } from "./values.js";
import { trust } from "./view.js";

/** A link to the question behind an item, or to its page. */
export function To({ issue, children }) {
  const { page, path, entry } = store.places.get(issue);
  const place = path || entry;
  return html`<a href=${`#/${page}${place ? `/${place}` : ""}`} onClick=${() => { see(page); if (place) seek(place); }}>${children}</a>`;
}

const Tick = ({ on, set, children }) => html`<label class="option small"><input type="checkbox" checked=${on} onChange=${(event) => set(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">${children}</span></label>`;

const Words = ({ issue }) => html`<p>${issue.detail}</p>
  ${issue.action && html`<p>${issue.action}</p>`}
  ${issue.source && html`<p class="hint">Source: ${issue.source}</p>`}`;

/** The tick for papers that TaxVault cannot check by itself. */
export const PaperTick = ({ index }) => html`<${Tick} on=${isPaperMarked(index)} set=${(on) => markPaper(index, on)}>Everything on it is entered, or does not matter for this return</${Tick}>`;

/** One item. `here` is the page it is shown on, which needs no link to itself. */
function Finding({ issue, here }) {
  const { page, path, entry } = store.places.get(issue);
  const elsewhere = page !== here;
  const done = issue.level === "review" && isReviewed(issue);
  const lead = issue.level === "fix" && (elsewhere || path || entry);
  // The question itself is on this page, with its own explanation. Only what is wrong with an answer, or
  // new on a list, needs words.
  const plain = lead && !elsewhere && path && !issue.paths && isBlank(get(path)) && unread(path) === undefined;
  return html`<li class=${`finding ${issue.level} ${done ? "checked" : ""}`}>
    <p class="finding-title">${lead ? html`<${To} issue=${issue}>${issue.title}</${To}>` : issue.title}</p>
    ${!done && !plain && html`<${Words} issue=${issue} />`}
    <div class="finding-foot">
      ${issue.confirm !== undefined && html`<${PaperTick} index=${issue.confirm} />`}
      ${issue.level === "review" && html`<${Tick} on=${done} set=${(on) => review(issue, on)}>I checked this</${Tick}>`}
      ${issue.level !== "fix" && elsewhere && !done && html`<${To} issue=${issue}>Go to ${titleInText(page)}</${To}>`}
    </div>
  </li>`;
}
const List = ({ issues, here }) => html`<ul class="findings">${issues.map((issue) => html`<${Finding} key=${issue.code} issue=${issue} here=${here} />`)}</ul>`;

/** California has a return of its own, so nothing about it holds up the federal one. */
const isState = (issue) => issue.section === "california";
const ESTIMATE = "This is about California only. It does not hold up your federal return.";

function Stops({ issues, here }) {
  const state = issues.every(isState);
  return issues.length > 0 && html`<section class="block stops"><h2>TaxVault cannot ${state ? "estimate this California return" : "prepare this return"}</h2>
    <p class="intro">${state ? "This is about California only." : "You can still use it to collect your papers. Take them to a preparer, or to full tax software."}</p><${List} issues=${issues} here=${here} /></section>`;
}

/** At the end of each page: what it still needs, and what to check. */
export function PageEnd({ id }) {
  const issues = (store.result?.issues ?? []).filter((issue) => store.places.get(issue)?.page === id);
  const at = (level) => issues.filter((issue) => issue.level === level);
  const [stops, open, points, savings] = ["unsupported", "fix", "review", "opportunity"].map(at);
  const asks = [...store.questions.values()].some((question) => question.page === id);
  const unchecked = points.filter((issue) => !isReviewed(issue)).length;
  const show = () => {
    see(id);
    const first = open.map((issue) => store.places.get(issue)).find(({ path, entry }) => path || entry);
    if (first) seek(first.path || first.entry);
  };
  return html`
    <${Stops} issues=${stops} here=${id} />
    ${open.length > 0 && isSeen(id) && html`<section class="block page-left"><h2>${plural(open.length, "question")} left on this page</h2><${List} issues=${open} here=${id} /></section>`}
    ${points.length > 0 && html`<section class="block"><h2>Check ${points.length === 1 ? "this" : "these"} yourself</h2><${List} issues=${points} here=${id} /></section>`}
    ${savings.length > 0 && html`<section class="block"><h2>Could save you money</h2><${List} issues=${savings} here=${id} /></section>`}
    ${open.length > 0 && !isSeen(id) && html`<p class="page-state">${plural(open.length, "question")} on this page ${open.length === 1 ? "has" : "have"} no answer yet. <button type="button" class="link" onClick=${show}>Show me</button></p>`}
    ${!open.length && !stops.length && asks && html`<p class="page-state">${!unchecked && html`<span class="mark" aria-hidden="true"></span>`}Nothing left to answer on this page.${unchecked > 0 && ` ${plural(unchecked, "point")} left to check.`}</p>`}`;
}

/** Everything left, under the page it belongs to. */
function Left({ issues }) {
  const pages = SECTIONS.map(({ id }) => [id, issues.filter((issue) => store.places.get(issue).page === id)]).filter(([, list]) => list.length);
  return html`<section class="block"><h2>What is left</h2><p class="intro">Each line leads to its question. All of them have to be settled before you can file.</p>
    ${pages.map(([page, list]) => html`<div class="left-page" key=${page}><h3>${page === "review" ? "On this page" : section(page).title}</h3>
      ${list.every(isState) && html`<p class="hint">${ESTIMATE}</p>`}<${List} issues=${list} here=${page === "review" ? "review" : ""} /></div>`)}</section>`;
}

/** What only the person can check. */
function Points({ issues }) {
  const [state, own] = [issues.filter(isState), issues.filter((issue) => !isState(issue))];
  return html`<section class="block"><h2>Check these yourself</h2><p class="intro">TaxVault cannot see your situation. Read each one, then mark it. A mark goes away when the answers behind it change.</p>
    ${own.length > 0 && html`<p class="tally">${own.filter(isReviewed).length} of ${own.length} checked</p><${List} issues=${own} />`}
    ${state.length > 0 && html`<div class="left-page"><h3>California</h3><p class="hint">${ESTIMATE}</p><${List} issues=${state} /></div>`}</section>`;
}

/** One entry beside its paper. It can be marked only while its amounts are on screen. */
function Compare({ paper, open, choose, done, set }) {
  const item = useRef(null);
  const was = useRef(open);
  useLayoutEffect(() => {
    // The next one opens by itself, and has to be in view.
    if (open && !was.current) item.current.scrollIntoView({ block: "nearest", behavior: "instant" });
    was.current = open;
  }, [open]);
  return html`<li class=${`compare ${open ? "open" : ""} ${done ? "checked" : ""}`} ref=${item}>
    <button type="button" class="paper-head" aria-expanded=${open} onClick=${choose}>${paper.tag && html`<span class="tag">${paper.tag}</span>`}<span class="paper-title">${paper.title}</span>${!open && !done && html`<span class="paper-state">Not<span class="for-reader"> compared</span> yet</span>`}</button>
    ${open && html`<div class="compare-body">${paper.groups.map((group) => html`${group.title && paper.groups.length > 1 && html`<p class="entered-title">${group.title}</p>`}<dl class="entered">${group.rows.map(([box, label, value]) => html`<div><dt>${box && html`<b class="box-number">${box}</b> `}${label}</dt><dd>${value}</dd></div>`)}</dl>`)}
      <p><a href=${`#/${paper.go}${paper.paper ? `/${paper.key}` : ""}`} onClick=${() => paper.paper && seek(paper.key)}>${demo ? "See where it was entered" : "Change it"}</a></p></div>`}
    ${(open || done) && html`<${Tick} on=${done} set=${set}>${paper.paper ? "Matches my paper" : "This is right"}</${Tick}>`}
  </li>`;
}

function Papers() {
  const [chosen, setChosen] = useState("");
  const entries = papers().map((paper) => ({ ...paper, done: isMarked("checked", paper.key, paper.thing) }));
  const current = entries.some((paper) => paper.key === chosen) ? chosen : chosen === "none" ? "" : entries.find((paper) => !paper.done)?.key;
  const compared = entries.filter((paper) => paper.done).length;
  return html`<section class="block"><h2>Compare with your papers</h2>
    <p class="intro">A wrong digit is the most common mistake on a return, so put each paper next to the screen. If a paper has an amount that TaxVault did not ask for, find out what it is before you go on.</p>
    <p class="tally">${compared} of ${entries.length} compared</p>
    <ul class="compares">${entries.map((paper) => html`<${Compare} key=${paper.key} paper=${paper} done=${paper.done} open=${paper.key === current}
      choose=${() => setChosen(paper.key === current ? "none" : paper.key)}
      set=${(on) => { mark("checked", paper.key, paper.thing, on); setChosen(on ? "" : paper.key); }} />`)}</ul>
  </section>`;
}

function Comparison({ comparison }) {
  const row = (name, deduction, result, chosen) => html`<tr class=${chosen ? "chosen" : ""}><th scope="row">${name}</th><td>${dollars(deduction)}</td><td>${Number(result) >= 0 ? `Refund ${dollars(result)}` : `Owe ${dollars(String(result).replace("-", ""))}`}</td><td>${chosen ? "Used" : ""}</td></tr>`;
  return html`<section class="block"><h2>Standard or itemized deduction</h2>
    <div class="scroll"><table><thead><tr><th>Deduction</th><th>Amount</th><th>Your result</th><th><span class="for-reader">Used</span></th></tr></thead><tbody>
      ${row("Standard", comparison.standard_deduction, comparison.standard_result, comparison.chosen === "standard")}
      ${row("Itemized", comparison.itemized_deduction, comparison.itemized_result, comparison.chosen === "itemized")}
    </tbody></table></div><p>${comparison.reason}</p></section>`;
}

/** Taxable income at the ordinary rates. The worksheets for investment income split it. */
function ordinaryIncome({ forms, summary }) {
  for (const [id, line] of [["ws_schd", "14"], ["ws_qdcg", "5"]]) {
    const form = forms.find((entry) => entry.id === id);
    if (form) return Number(form.lines.find((entry) => entry.id === line)?.value ?? 0);
  }
  return Number(summary.taxable_income);
}

function Result() {
  const { summary } = store.result.federal;
  const need = filingNeed();
  const owes = Number(summary.owed) > 0;
  const fact = (name, value) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`;
  return html`<section class="block result">
    <p class="result-line">${owes ? "You owe" : "Your refund"} <b>${dollars(owes ? summary.owed : summary.refund)}</b></p>
    <p class=${`result-state ${trust().stop ? "stop" : ""}`}>${trust().words}</p>
    <dl class="facts">
      ${fact("Total income", dollars(summary.total_income))}${fact("Adjusted gross income", dollars(summary.agi))}${fact("Taxable income", dollars(summary.taxable_income))}
      ${fact("Total tax", dollars(summary.total_tax))}${fact("Already paid and refundable credits", dollars(summary.total_payments))}
      ${fact("Tax as a share of income", percent(summary.effective_rate))}${ordinaryIncome(store.result.federal) > 0 && fact("Top bracket on ordinary taxable income", percent(summary.marginal_rate))}
    </dl>
    <p>${need.required ? "You have to file." : need.unsure ? "TaxVault cannot tell whether you have to file, because something on this return is not covered." : "You may not have to file, but filing is how you get back tax that was withheld and how you claim refundable credits."} ${need.reasons.join(" ")}</p>
    <p><a class="line-button" href="#/return">Read every form, line by line</a></p>
  </section>`;
}

export function ReviewPage() {
  const { federal: made, residency } = store.result ?? {};
  const [stops, open, points, savings, notes] = ["unsupported", "fix", "review", "opportunity", "note"].map((level) => findings([level]));
  const complete = residency?.track === "nonresident"
    ? "Include cash, app and gig payments, tips and digital assets. Leave out income from other countries, which Form 1040-NR does not tax."
    : "Include cash, app and gig payments, tips, foreign income and digital assets. Leave out money that is not taxed, such as child support, gifts and SSI.";
  return html`
    ${made && html`<${Result} />`}
    <${Stops} issues=${stops} />
    ${open.length > 0 && html`<${Left} issues=${open} />`}
    ${made && points.length > 0 && html`<${Points} issues=${points} />`}
    ${made && html`<${Papers} />`}
    <section class="block"><h2>Is anything missing?</h2>
      <${Check} def=${{ label: "All of my 2026 income is entered, with or without a tax form", hint: complete, span: 6 }} path="choices.income_complete" />
    </section>
    ${made && savings.length > 0 && html`<section class="block"><h2>Could save you money</h2><${List} issues=${savings} /></section>`}
    ${made?.comparison && html`<${Comparison} comparison=${made.comparison} />`}
    ${made?.carryforwards.length > 0 && html`<section class="block"><h2>Keep for next year</h2><ul class="carry">${made.carryforwards.map((item) => html`<li><b>${item.label}: ${dollars(item.amount)}</b> ${item.note}</li>`)}</ul></section>`}
    ${made && notes.length > 0 && html`<section class="block"><h2>Good to know</h2><${List} issues=${notes} /></section>`}`;
}
