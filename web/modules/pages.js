// The pages that are not plain lists of boxes: start, what happened, documents, about.

import { html, useEffect, useLayoutEffect, useState } from "../vendor/ui.js";
import { demo } from "./demo.js";
import { add, confirmList, get, isPaperMarked, isSeen, openExample, remove, say, set, store, work } from "./store.js";
import { Block, Check } from "./fields.js";
import { loadExample } from "./files.js";
import { IRS_RETURNS, LEFT_OUT, STATES_COVERED, STOPS } from "./limits.js";
import { CONFIRMED, papersOf } from "./questions.js";
import { PaperTick } from "./review.js";
import { SCREENING, SCREENING_GROUPS, section, SITUATION_GROUPS, SITUATIONS } from "./sections.js";
import { plural } from "./values.js";
import { Strip } from "./view.js";

export const EXAMPLES = [
  ["freelancer_crypto_california", "A job, a side business and digital assets"],
  ["family_two_children", "Two jobs, two children and a mortgage"],
  ["single_parent_credits", "A single parent with refundable credits"],
  ["retired_couple", "A retired couple"],
  ["student_from_india", "A student from India on an F-1 visa"],
  ["high_income_couple", "A high-income couple"],
  ["moved_to_california", "Someone who moved to California in July"],
];

async function show(id) {
  try {
    await openExample(id);
    location.hash = "#/return";
  } catch (error) {
    say(error.message);
  }
}

const lockedTables = () => (store.sources?.tables ?? []).filter((table) => table.status !== "human_verified");
const forms = () => Object.values(store.maps?.forms ?? {});

/** What people have to know before they look around in the demo. */
const DemoLead = ({ heading }) => html`
  <h1 ref=${heading} tabindex="-1">See how TaxVault prepares a 2026 federal tax return</h1>
  <p class="lead">This is a demo with made-up people. TaxVault asks questions, works out the return on the official IRS forms, and shows where every number came from.</p>
  <p><b>You cannot do your own return here.</b> No tax professional has reviewed TaxVault yet. So you cannot enter anything, and nothing from this demo can be filed. It also stores nothing in your browser, and <a href="#/privacy">you can check that yourself</a>.</p>`;

/** What has to happen before people can use TaxVault for themselves. The numbers come from this build. */
function StillMissing() {
  const { federal = {}, california = {}, tables = [] } = store.sources ?? {};
  const rules = [...Object.values(federal), ...Object.values(california)].filter((rule) => rule?.source);
  const early = rules.filter((rule) => (rule.status ?? "final") !== "final").length;
  const drafts = forms().filter((form) => form.status !== "final").length;
  const unchecked = lockedTables().length;
  return html`<section class="block"><h2>What is still missing</h2><ul>
      <li>A tax professional and a privacy expert have to review TaxVault. Neither has done so yet.</li>
      ${drafts > 0 && html`<li>${drafts} of ${forms().length} IRS forms in it are still drafts.</li>`}
      ${early > 0 && html`<li>${early} of ${rules.length} groups of rules rest on drafts, or on texts for an earlier year.</li>`}
      ${unchecked > 0 && html`<li>${unchecked} of ${tables.length} tax tables were checked by automated tests only. A person has to compare them with the official publications.</li>`}
    </ul>
    <p>Anyone can read the source code <a href="https://github.com/iAnonymous3000/taxvault" target="_blank" rel="noopener noreferrer">on GitHub</a>.</p>
  </section>`;
}

export function StartPage({ heading, openFile, leave }) {
  const started = Object.keys(store.facts).length > 1;
  const final = forms().filter((form) => form.status === "final").length;
  const [shown, setShown] = useState(null);
  useEffect(() => { loadExample(EXAMPLES[0][0]).then((example) => setShown(work(example.facts)), () => {}); }, []);
  return html`<div class="start">
    <div class="hero"><div>
    ${demo ? html`<${DemoLead} heading=${heading} />` : html`<h1 ref=${heading} tabindex="-1">Prepare your 2026 federal tax return on your own computer</h1>
    <p class="lead">TaxVault asks questions, works out the return on the official IRS forms, and shows where every number came from. Nothing you type leaves this device, and <a href="#/privacy">you can check that yourself</a>.</p>
    <p class="actions">
      <a class="button" href="#/residency">${started ? "Continue your return" : "Start a return"}</a>
      <button type="button" class="line-button" onClick=${openFile}>Open a saved file</button>
    </p>`}
    <section class="examples"><h2>${demo ? "Open an example" : "Look at an example first"}</h2>
      <p>${demo ? "Each one is a complete return. Read it line by line, and go through every page behind it." : "Made-up people with complete returns. Opening one replaces what is on screen."}</p>
      <ul>${EXAMPLES.map(([id, name]) => html`<li><button type="button" class="link" onClick=${() => leave({ title: "Replace the return on screen?", action: "Open the example", run: () => show(id) })}>${name}</button></li>`)}</ul>
    </section>
    </div>
    ${shown && html`<${Strip} example=${shown} start="16" />`}</div>
    ${demo && html`<${StillMissing} />`}
    <div class="columns">
      <section><h2>What ${demo ? "the full version" : "it"} prepares</h2><ul>
        <li>Form 1040 for citizens and residents, and Form 1040-NR for nonresidents, including students and scholars</li>
        <li>Wages, freelance work, interest, dividends, sales of stocks and digital assets, retirement, Social Security and unemployment</li>
        <li>Standard or itemized deductions, child, education and earned income credits, HSAs, IRAs and Marketplace insurance</li>
        <li>A California estimate, and a sheet of numbers for any other state</li>
      </ul></section>
      <section><h2>What ${demo ? "the full version" : "it"} does not do</h2><ul>
        <li>Rentals, Schedule K-1, farms, home sales, foreign earned income and other complex returns. It stops and says so when one comes up.</li>
        <li>Send anything to the IRS. You mail the finished forms, or type them into a filing service.</li>
        <li>Replace a tax professional. None has reviewed its 2026 rules, so check important results yourself.</li>
      </ul><p><a href="#/about">See the full list</a></p></section>
    </div>
    ${!demo && html`<p class="status">${final} of ${forms().length} IRS forms in this build are final, and the rest are IRS drafts. ${lockedTables().length ? "The tax tables were checked by automated tests against IRS publications. No named person has signed off on them yet." : ""} The return is due April 15, 2027.</p>`}
    <p class="status"><a href="licenses.html" target="_blank" rel="noopener noreferrer">Source code and licenses</a></p>
  </div>`;
}

/** A long list under a few headings, so that nobody has to read it as one column. */
const grouped = (groups, list, draw) => groups.map(([title, keys]) => html`<div class="check-group" role="group" aria-label=${title} key=${title}><h3>${title}</h3>${keys.map((key) => draw(list.find(([name]) => name === key)))}</div>`);

/** One entry of a list. TaxVault can add it, or change its words, after the person confirmed the list. */
const listEntry = (name) => ([key, label, hint]) => html`<${Check} key=${key} path=${`${name}.${key}`}
  def=${{ label, hint, span: 6, asked: store.app.lists[name]?.[key] ? "Changed on this list" : "New on this list" }} />`;

/** The tick that confirms a list. It is off again when the list has entries that the person never saw. */
function LastWord({ name, label }) {
  const path = `${name}.answered`;
  const confirmed = Boolean(get(path));
  return html`<div class="last-word"><${Check} path=${path} value=${confirmed && !store.asks.has(path)} onChange=${(on) => confirmList(name, on)}
    def=${{ label, span: 6, asked: confirmed ? "Confirm this list again" : undefined }} /></div>`;
}

export function SituationsPage() {
  return html`
    <section class="block"><h2>${CONFIRMED.situations.heading}</h2>
      <div class="two">${grouped(SITUATION_GROUPS, SITUATIONS, listEntry("situations"))}</div>
      <${LastWord} name="situations" label="This list is complete" />
    </section>
    ${section("situations").blocks.map((block) => html`<${Block} key=${block.title} block=${block} />`)}
    <section class="block"><h2>${CONFIRMED.screening.heading}</h2>
      <p class="intro">Mark any that apply. TaxVault stops the return, so you find out now and not after an hour of typing.</p>
      <div class="two flow">${grouped(SCREENING_GROUPS, SCREENING, listEntry("screening"))}</div>
      <${LastWord} name="screening" label="I read this list and marked everything that applies" />
    </section>`;
}

const DUE = Object.fromEntries(SITUATIONS.filter(([, , form]) => form).map(([, , form, due]) => [form, due]));
const STATES = [["waiting", "Waiting"], ["received", "Received"], ["not_coming", "Not coming"]];

/** What became of one paper, and what to do next. */
function PaperState({ paper, state }) {
  const enter = paper.page && html`<a href=${`#/${paper.page}`}>Enter it</a>`;
  if (state === "waiting") return DUE[paper.name] ? html`<span>Due by ${DUE[paper.name]}</span>` : null;
  if (state === "not_coming") return html`<span>Enter the income from your own records.</span> ${enter}`;
  if (paper.state === "entered") return html`<span class="mark" aria-hidden="true"></span><span>Entered</span>`;
  return html`<span class=${paper.page && isSeen(paper.page) ? "left" : ""}>Not entered yet</span> ${enter}${!paper.one && html`<${PaperTick} index=${paper.index} />`}`;
}

export function DocumentsPage() {
  const list = store.facts.documents ?? [];
  const papers = papersOf(store.facts, isPaperMarked);
  const [other, setOther] = useState("");
  // The papers to expect, each with the reason: a mark on the list of what happened, or a nonresident return.
  const expected = SITUATIONS.filter(([key, , form]) => form && get(`situations.${key}`)).map(([key, , form]) => [`situations.${key}`, form]);
  if (store.result?.residency?.track === "nonresident") expected.push(["nonresident", "Form 1042-S"]);
  // They are added when the page opens. One that the person removed stays away until there is a new reason.
  useLayoutEffect(() => {
    const missing = expected.filter(([reason, form]) => !store.app.removed.includes(reason) && !list.some((entry) => entry.form === form));
    if (missing.length) set("documents", [...list, ...missing.map(([, form]) => ({ form, from: "", state: "waiting" }))]);
  }, []);
  const change = (index, key, value) => set(`documents.${index}.${key}`, value);
  const drop = (index, name) => remove("documents", index, name, expected.filter(([, form]) => form === name).map(([reason]) => reason));
  const waiting = list.filter((entry) => entry.state === "waiting").length;
  const entered = papers.filter((paper) => paper.state === "entered").length;
  return html`
    <section class="block">
      ${list.length === 0 && html`<p class="empty-state">No papers are listed yet. Mark <a href="#/situations">what happened in 2026</a>, and the ones to expect show up here.</p>`}
      ${list.length > 0 && html`<p class="tally">${entered} of ${plural(list.length, "paper")} entered${waiting ? `, ${waiting} still to come` : ""}</p>
      <ul class="documents">${list.map((entry, index) => html`<li key=${index}>
        <span class="tag">${entry.form.replace(/^Form /, "")}</span>
        <label class="document-from"><span class="for-reader">Who sends ${entry.form}</span><input type="text" autocomplete="off" spellcheck=${false} placeholder="From whom?" value=${entry.from} onInput=${(event) => change(index, "from", event.currentTarget.value)} /></label>
        <span class="states" role="radiogroup" aria-label=${`Status of ${entry.form} ${entry.from}`}>${STATES.map(([key, label]) => html`<label class="option"><input type="radio" name=${`document-${index}`} checked=${entry.state === key} onChange=${() => change(index, "state", key)} /><span class="option-text">${label}</span></label>`)}</span>
        <div class="document-state"><${PaperState} paper=${papers[index]} state=${entry.state} /></div>
        <button type="button" class="link quiet" disabled=${demo} onClick=${() => drop(index, entry.form)}>Remove<span class="for-reader"> ${entry.form} ${entry.from}</span></button>
      </li>`)}</ul>`}
      <form class="add-document" onSubmit=${(event) => { event.preventDefault(); if (other.trim()) { add("documents", { form: other.trim(), from: "", state: "waiting" }); setOther(""); } }}>
        <label class="box span-3"><span class="label">Another paper you expect</span><input type="text" autocomplete="off" spellcheck=${false} list="paper-names" value=${other} onInput=${(event) => setOther(event.currentTarget.value)} placeholder="Form W-2 from a second job" /></label>
        <datalist id="paper-names">${Object.keys(DUE).map((form) => html`<option value=${form} />`)}</datalist>
        <button type="submit" class="line-button" disabled=${demo}>Add it</button>
      </form>
    </section>
    <section class="block"><h2>If something is late</h2>
      <p>Forms W-2 and most Forms 1099 have to be sent by February 1, 2027. Broker forms can take until February 16, and Form 1042-S until March 15. If a W-2 has not come by the end of February, ask your employer, then call the IRS at 800-829-1040. You can see what the IRS received in your account at IRS.gov.</p>
      <p>Income counts even when no paper comes. Use your own records and mark the paper as not coming.</p>
    </section>`;
}

const bullets = (items) => html`<ul>${items.map((item) => html`<li>${item}</li>`)}</ul>`;
const words = (key) => key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export function AboutPage() {
  const { federal = {}, california = {}, tables = [] } = store.sources ?? {};
  const [report, setReport] = useState("");
  const rules = (set) => Object.entries(set).filter(([, rule]) => rule?.source);
  const table = (title, entries) => html`<details><summary>${title}</summary><div class="scroll"><table><thead><tr><th>Rule</th><th>Source</th><th>Status</th></tr></thead><tbody>${entries.map(([key, rule]) => html`<tr><td>${words(key)}</td><td>${rule.source}</td><td>${words(rule.status ?? "final")}</td></tr>`)}</tbody></table></div></details>`;
  const makeReport = () => {
    // Codes and counts only: no names, amounts or dates.
    const counts = Object.fromEntries(Object.entries(store.facts).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, value.length]));
    setReport(JSON.stringify({
      rules: store.result?.rules_version, form: store.result?.residency?.form, filing_status: store.facts.filing?.status, entries: counts,
      findings: (store.result?.issues ?? []).map((issue) => `${issue.level} ${issue.code}`), forms: (store.result?.federal?.forms ?? []).filter((form) => form.attach).map((form) => form.id),
    }, null, 2));
  };
  return html`
    <section class="block"><h2>What stops the return</h2>
      <p class="intro">${demo && "This page is about the full version, in which people do their own return. "}When one of these comes up, TaxVault says so and will not make a packet to file. Use a preparer or full tax software.</p>
      ${[["What you mark on the page “What happened in 2026”", SCREENING.map(([, label, hint]) => (hint ? `${label}. ${hint}.` : label))], ...STOPS].map(([title, items]) => html`<div class="limits"><h3>${title}</h3>${bullets(items)}</div>`)}
    </section>
    <section class="block"><h2>What TaxVault leaves out</h2>
      <p class="intro">These do not stop the return, but you could pay more tax than the law asks. If one of them matters to you, compare the result with full tax software.</p>
      ${bullets(LEFT_OUT)}
      <p>TaxVault also does not ask about a few rare taxes, such as those on lines 13j, 13m, 13n and 13z of Schedule 2. If the IRS or a plan told you that you owe one, use a preparer.</p>
    </section>
    <section class="block"><h2>States</h2>${bullets(STATES_COVERED)}</section>
    <section class="block"><h2>Where the rules come from</h2>
      <p>The amounts, rates and tables come from publications of the IRS and the California Franchise Tax Board, and a few California figures from the law itself. They were checked on ${store.result?.rules_checked_on ?? ""}. The results of random returns were compared with two independent tax calculators, which know only some of these rules. No tax professional has reviewed them.</p>
      ${table(`Federal rules (${rules(federal).length})`, rules(federal))}
      ${table(`California rules (${rules(california).length})`, rules(california))}
      <details><summary>Tax tables (${tables.length})</summary><div class="scroll"><table><thead><tr><th>Table</th><th>Rows</th><th>Source</th><th>Reviewed by</th></tr></thead><tbody>${tables.map((entry) => html`<tr><td>${entry.name}</td><td>${entry.rows}</td><td>${entry.source}</td><td>${entry.reviewed_by || "Automated check only"}</td></tr>`)}</tbody></table></div></details>
      <details><summary>IRS forms in this build (${forms().length})</summary><div class="scroll"><table><thead><tr><th>Form</th><th>Status</th><th>IRS date</th></tr></thead><tbody>${forms().map((form) => html`<tr><td>${form.title}</td><td>${form.status === "final" ? "Final" : "Draft, not for filing"}</td><td>${form.created}</td></tr>`)}</tbody></table></div></details>
    </section>
    <section class="block"><h2>Test returns from the IRS</h2>
      <p>The IRS publishes made-up returns for testing tax software. TaxVault was compared with all 12 for Form 1040 and Form 1040-NR for 2026. This is not an approval by the IRS. The whole list is in docs/validation.md in the source code.</p>
      ${bullets(Object.values(IRS_RETURNS))}
    </section>
    <section class="block"><h2>Your privacy</h2>
      <p>Everything runs in this browser tab, and what you type stays on your device. <a href="#/privacy">Read what TaxVault promises, and check it yourself</a></p>
    </section>
    <section class="block"><h2>Report a problem</h2>
      <p>This makes a short text with codes and counts. It has no names, dates or amounts. Read it before you share it.</p>
      <p><button type="button" class="line-button" onClick=${makeReport}>Make a problem report</button></p>
      ${report && html`<label class="box span-6"><span class="label">Copy this text</span><textarea readonly spellcheck=${false} rows="10" onFocus=${(event) => event.currentTarget.select()}>${report}</textarea></label>`}
    </section>
    <section class="block"><h2>Independent project</h2>
      <p>TaxVault is open source and is not connected to the IRS, the Franchise Tax Board or any tax company. It gives general information and is not tax advice. ${lockedTables().length ? `${plural(lockedTables().length, "table")} still ${lockedTables().length === 1 ? "needs" : "need"} a named human reviewer before ${demo ? "people can do their own return with it" : "a public release"}.` : ""}</p>
      <p><a href="licenses.html" target="_blank" rel="noopener noreferrer">Source code and licenses</a></p>
    </section>`;
}

