// The last two pages: checking the return, and getting it ready to file.

import { html, useEffect, useId, useState } from "../vendor/ui.js";
import { accept, clearIdentity, findings, get, identity, isAccepted, isMarked, mark, setIdentity, store } from "./store.js";
import { federal, gate, papers } from "./check.js";
import { asksSpouseNumber, FORM_8843_ADDRESS, isRoutingNumber, ITIN_ADDRESS, mailingAddress, numbered, pinProblem, providerNumber, spouseNumberProblem, taxpayerNumberProblem, withoutNumber } from "./filing.js";
import { buildPacket, buildVoucher, packetForms } from "./packet.js";
import { formTitle } from "./view.js";
import { screenFor, titleInText } from "./sections.js";
import { dollars, inWords, percent, plural } from "./values.js";

const LEVELS = {
  unsupported: ["Stop", "TaxVault cannot prepare this"],
  fix: ["Open", "Still to answer"],
  review: ["Check", "Check these yourself"],
  opportunity: ["Money", "Could save you money"],
  note: ["Note", "Good to know"],
};

/** One finding, with a way to fix it or a box to confirm it. */
export function Finding({ issue, plain }) {
  const screen = screenFor(issue.section);
  const checked = isMarked("reviewed", issue.code, issue);
  return html`<li class=${`finding ${issue.level} ${checked ? "checked" : ""}`}>
    <span class="level">${LEVELS[issue.level][0]}</span>
    <div>
      <p class="finding-title">${issue.title}</p>
      <p>${issue.detail}</p>
      ${issue.action && html`<p>${issue.action}</p>`}
      ${issue.source && html`<p class="hint">Source: ${issue.source}</p>`}
      <p class="finding-foot">
        ${issue.level === "review" && html`<label class="option small"><input type="checkbox" checked=${checked} onChange=${(event) => mark("reviewed", issue.code, issue, event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">I checked this</span></label>`}
        ${!plain && html`<a href=${`#/${screen}`}>Go to ${titleInText(screen)}</a>`}
      </p>
    </div>
  </li>`;
}

function PaperCheck({ paper }) {
  const done = isMarked("checked", paper.key, paper.thing);
  const [open, setOpen] = useState(!done);
  return html`<li class=${`compare ${done ? "checked" : ""}`}>
    <div class="compare-head">
      <button type="button" class="paper-head" aria-expanded=${open} onClick=${() => setOpen(!open)}>${paper.tag && html`<span class="tag">${paper.tag}</span>`}<span class="paper-title">${paper.title}</span></button>
      <label class="option small"><input type="checkbox" checked=${done} onChange=${(event) => { mark("checked", paper.key, paper.thing, event.currentTarget.checked); setOpen(!event.currentTarget.checked); }} /><span class="tick" aria-hidden="true"></span><span class="option-text">${paper.paper ? "Matches my paper" : "This is right"}</span></label>
    </div>
    ${open && html`${paper.groups.map((group) => html`${group.title && paper.groups.length > 1 && html`<p class="entered-title">${group.title}</p>`}<dl class="entered">${group.rows.map(([box, label, value]) => html`<div><dt>${box && html`<b class="box-number">${box}</b> `}${label}</dt><dd>${value}</dd></div>`)}</dl>`)}<p class="finding-foot"><a href=${`#/${paper.go}`}>Change it</a></p>`}
  </li>`;
}

function Comparison({ comparison }) {
  const row = (name, deduction, result, chosen) => html`<tr class=${chosen ? "chosen" : ""}><th scope="row">${name}</th><td>${dollars(deduction)}</td><td>${Number(result) >= 0 ? `Refund ${dollars(result)}` : `Owe ${dollars(String(result).replace("-", ""))}`}</td><td>${chosen ? "Used" : ""}</td></tr>`;
  return html`<section class="block"><h2>Standard or itemized deduction</h2>
    <div class="scroll"><table><thead><tr><th>Deduction</th><th>Amount</th><th>Your result</th><th><span class="for-reader">Used</span></th></tr></thead><tbody>
      ${row("Standard", comparison.standard_deduction, comparison.standard_result, comparison.chosen === "standard")}
      ${row("Itemized", comparison.itemized_deduction, comparison.itemized_result, comparison.chosen === "itemized")}
    </tbody></table></div><p>${comparison.reason}</p></section>`;
}

export function ReviewPage() {
  const result = store.result;
  if (!result?.federal) {
    return html`<section class="block"><ul class="findings">${findings(["unsupported", "fix"]).map((issue) => html`<${Finding} key=${issue.code} issue=${issue} />`)}</ul></section>`;
  }
  const { summary, comparison, carryforwards, filing_need: need } = result.federal;
  const list = (levels, title, intro) => {
    const issues = levels.flatMap((level) => findings([level]));
    return issues.length > 0 && html`<section class="block"><h2>${title}</h2>${intro && html`<p class="intro">${intro}</p>`}<ul class="findings">${issues.map((issue) => html`<${Finding} key=${issue.code} issue=${issue} />`)}</ul></section>`;
  };
  const entries = papers();
  const compared = entries.filter((paper) => isMarked("checked", paper.key, paper.thing)).length;
  const open = federal(["unsupported", "fix"]).length;
  const fact = (name, value) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`;
  return html`
    <section class="block result">
      <p class="result-line">${Number(summary.owed) > 0 ? "You owe" : "Your refund"} <b>${dollars(Number(summary.owed) > 0 ? summary.owed : summary.refund)}</b>${open > 0 && html` <span class="count">not final, ${plural(open, "item")} open</span>`}</p>
      <dl class="facts">
        ${fact("Total income", dollars(summary.total_income))}${fact("Adjusted gross income", dollars(summary.agi))}${fact("Taxable income", dollars(summary.taxable_income))}
        ${fact("Total tax", dollars(summary.total_tax))}${fact("Already paid and refundable credits", dollars(summary.total_payments))}
        ${fact("Tax as a share of income", percent(summary.effective_rate))}${fact("Rate on your next dollar of ordinary income", percent(summary.marginal_rate))}
      </dl>
      <p>${need.required ? "You have to file." : "You may not have to file, but filing is how you get back tax that was withheld and how you claim refundable credits."} ${need.reasons.join(" ")}</p>
      <p><a class="line-button" href="#/return">Read every form, line by line</a></p>
    </section>
    ${list(["unsupported", "fix"], "Open items", "These have to be settled before you can file.")}
    ${list(["review"], "Check these yourself", "TaxVault cannot see your situation. Read each one, then mark it. A mark goes away if the numbers behind it change.")}
    ${list(["opportunity"], "Could save you money")}
    <section class="block"><h2>Compare with your papers</h2>
      <p class="intro">${compared} of ${entries.length} compared. A wrong digit is the most common mistake on a return, so put each paper next to the screen. If the paper has an amount that TaxVault did not ask for, find out what it is before you go on. A mark goes away if you change the entry.</p>
      <ul class="compares">${entries.map((paper) => html`<${PaperCheck} key=${paper.key} paper=${paper} />`)}</ul>
    </section>
    ${comparison && html`<${Comparison} comparison=${comparison} />`}
    ${carryforwards.length > 0 && html`<section class="block"><h2>Keep for next year</h2><ul class="carry">${carryforwards.map((item) => html`<li><b>${item.label}: ${dollars(item.amount)}</b> ${item.note}</li>`)}</ul></section>`}
    ${list(["note"], "Good to know")}`;
}

/** Boxes on the last page. They write to memory only, never to the saved return. */
function IdBox({ path, label, span = 3, hint, check, format, max = 60, mode = "text" }) {
  const id = useId();
  const value = get(path, identity) ?? "";
  const [left, setLeft] = useState(false);
  const problem = left && value && check ? check(value) : "";
  return html`<div class=${`box span-${span} ${problem ? "has-error" : ""}`}><label class="label" for=${id}>${label}</label>
    <input id=${id} type="text" inputmode=${mode} autocomplete="off" spellcheck=${false} maxlength=${max} value=${value} aria-invalid=${Boolean(problem)} aria-describedby=${problem || hint ? `${id}-help` : undefined}
      onInput=${(event) => setIdentity(path, event.currentTarget.value)} onBlur=${(event) => { setLeft(true); if (format) setIdentity(path, format(event.currentTarget.value)); }} />
    ${problem ? html`<span class="error" id=${`${id}-help`} role="alert">${problem}</span>` : hint && html`<span class="hint" id=${`${id}-help`}>${hint}</span>`}
  </div>`;
}

const dashes = (text) => text.replace(/\D/g, "").replace(/^(\d{3})(\d{2})(\d{4})$/, "$1-$2-$3") || text;
const dashesOrNra = (text) => (/^\s*nra\s*$/i.test(text) ? "NRA" : dashes(text));
const numberCheck = (kind) => (text) => taxpayerNumberProblem(text, kind);

function Identity() {
  const { facts, result } = store;
  const attached = packetForms(result.federal).map((form) => form.id);
  const joint = facts.filing.status === "married_joint";
  const refund = Number(result.federal.summary.refund) > 0;
  const people = numbered({ facts, result });
  return html`<section class="block"><h2>Names, address and numbers</h2>
    <p class="intro">Typed here and nowhere else. They go straight into the PDF, are never saved, and disappear when you close or reload this tab.</p>
    <div class="grid form">
      <${IdBox} path="ssn" label=${`Taxpayer number of ${facts.you?.first_name || "you"}`} format=${dashes} check=${numberCheck(facts.you?.number_kind)} mode="numeric" />
      ${asksSpouseNumber(facts, result) && html`<${IdBox} path="spouse_ssn" label=${`Taxpayer number of ${facts.spouse?.first_name || "your spouse"}`} format=${joint ? dashes : dashesOrNra} check=${(text) => spouseNumberProblem(text, facts)} mode=${joint ? "numeric" : "text"} hint=${joint ? "" : "Type NRA if your spouse has no number and does not need one."} />`}
      ${people.map((person) => html`<${IdBox} key=${person.index} path=${`dependents.${person.index}`} label=${`Taxpayer number of ${person.name}`} format=${dashes} check=${numberCheck(facts.dependents[person.index]?.number_kind)} mode="numeric" />`)}
    </div>
    <div class="grid form">
      <${IdBox} path="street" label="Street address or P.O. box" span=${4} /><${IdBox} path="apartment" label="Apartment" span=${2} max=${10} />
      <${IdBox} path="city" label="City" />${!identity.abroad && html`<${IdBox} path="state" label="State" span=${1} max=${2} format=${(text) => text.toUpperCase()} /><${IdBox} path="zip" label="ZIP code" span=${2} max=${10} mode="numeric" />`}
      ${identity.abroad && html`<${IdBox} path="foreign_country" label="Country" /><${IdBox} path="foreign_province" label="Province or state" /><${IdBox} path="foreign_postal" label="Postal code" />`}
    </div>
    <label class="option small"><input type="checkbox" checked=${Boolean(identity.abroad)} onChange=${(event) => setIdentity("abroad", event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">My address is outside the United States</span></label>
    <div class="grid form">
      <${IdBox} path="occupation" label="Your occupation" />${joint && html`<${IdBox} path="spouse_occupation" label="Your spouse's occupation" />`}
      <${IdBox} path="phone" label="Phone, if you want" max=${20} /><${IdBox} path="email" label="Email, if you want" />
      <${IdBox} path="ip_pin" label="Identity Protection PIN" max=${6} mode="numeric" check=${pinProblem} hint="Six digits. Only if the IRS gave you one." />${joint && html`<${IdBox} path="spouse_ip_pin" label="Your spouse's Identity Protection PIN" max=${6} mode="numeric" check=${pinProblem} />`}
      ${attached.includes("f2441") && (facts.care?.providers ?? []).map((provider, index) => html`<${IdBox} key=${`care-${index}`} path=${`care_providers.${index}`} label=${`Taxpayer number of ${provider.name || "the care provider"}`} check=${(text) => (providerNumber(text) ? "" : "Enter nine digits, or one of the words below")} hint="SSN or EIN. Form W-10 is how you ask for it. Type Tax-Exempt for a church or another tax-exempt organization, or None if the provider will not tell you." />`)}
      ${attached.includes("f8843") && html`<${IdBox} path="passport" label="Passport number" max=${20} />`}
    </div>
    ${refund && html`<h3>Refund by direct deposit</h3><p class="intro">The IRS has mostly stopped mailing refund checks, so a bank account is the safe choice. It has to be in your name.</p>
      <div class="grid form">
        <${IdBox} path="routing" label="Routing number" max=${9} mode="numeric" check=${(text) => (isRoutingNumber(text) ? "" : "This is not a valid U.S. routing number")} />
        <div class="box span-3"><label class="label" for="account-type">Account type</label><select id="account-type" value=${identity.account_type} onChange=${(event) => setIdentity("account_type", event.currentTarget.value)}><option value="checking">Checking</option><option value="savings">Savings</option></select></div>
        <${IdBox} path="account" label="Account number" max=${17} /><${IdBox} path="account_again" label="Account number again" max=${17} check=${(text) => (text === identity.account ? "" : "The two account numbers are different")} />
      </div>`}
    <p><button type="button" class="link quiet" onClick=${clearIdentity}>Clear these numbers now</button></p>
  </section>`;
}

const fullFacts = () => ({ you: {}, spouse: {}, filing: {}, dependents: [], businesses: [], ...store.facts });
const loadForm = async (name) => {
  const response = await fetch(new URL(`../forms/2026/${name}`, import.meta.url));
  if (!response.ok) throw new Error(`The file ${name} is missing.`);
  return response.arrayBuffer();
};

function Pdf({ file }) {
  if (!file) return null;
  return html`<div class="pdf-ready" role="status">
    <p><b>${file.title}</b>, ${plural(file.pages, "page")}</p>
    <p class="actions"><a class="button" href=${file.url} target="_blank" rel="noopener">Open the PDF</a> <a class="line-button" href=${file.url} download=${file.name}>Save the PDF</a></p>
    ${file.problems?.length > 0 && html`<div class="error-box"><p>Look at these before you use the PDF:</p><ul>${file.problems.map((text) => html`<li>${text}</li>`)}</ul></div>`}
    ${file.contents?.length > 1 && html`<details><summary>What is in it</summary><ol class="contents">${file.contents.map((part) => html`<li>${part.copy ? `${part.name}, ${part.copy}` : part.name}${part.status !== "final" ? " (IRS draft)" : ""}, page ${part.from}</li>`)}</ol></details>`}
  </div>`;
}

export function FilePage() {
  const result = store.result;
  const [file, setFile] = useState(null);
  const [voucher, setVoucher] = useState(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [way, setWay] = useState("");
  useEffect(() => () => { for (const made of [file, voucher]) if (made) URL.revokeObjectURL(made.url); }, []);
  // A PDF belongs to the numbers it was made from.
  useEffect(() => { setFile(null); setVoucher(null); }, [store.facts, identity]);

  const steps = gate(identity);
  if (!result?.federal) return html`<section class="block"><${Gate} steps=${steps} /></section>`;
  const { summary, main_form: main, filing_need: need } = result.federal;
  const ready = steps.every((step) => step.done);
  const paying = Number(summary.owed) > 0;
  const nonresident = main === "f1040nr";
  const wages = (store.facts.w2 ?? []).length > 0;
  const due = nonresident && !wages ? "June 15, 2027" : "April 15, 2027";
  const mailTo = (check) => mailingAddress({ form: main, state: identity.state, abroad: identity.abroad, check });
  const only8843 = result.residency.needs_8843 && !need.required;
  const open8843 = [
    ...[["street", "your U.S. address"], ["city", "your city"], ["passport", "your passport number"], ["home_address", "your address in your home country"]].filter(([key]) => !identity[key]?.trim()).map(([, words]) => words),
    ...(taxpayerNumberProblem(identity.ssn, store.facts.you?.number_kind) && store.facts.you?.number_kind !== "none" ? ["your taxpayer number"] : []),
    ...findings(["fix"]).filter((issue) => /^(f8843|oi)\./.test(issue.code)).map((issue) => issue.title.replace(/^Enter /, "")),
  ];
  const applying = withoutNumber({ facts: store.facts, result });

  const make = async (label, build) => {
    setBusy(label);
    setProblem("");
    try {
      const pdf = await import("../vendor/pdf-lib.js");
      await build({ pdf, maps: store.maps, load: loadForm, evaluation: result, facts: fullFacts(), identity });
    } catch (error) {
      setProblem(`The PDF could not be made. ${error.message}`);
    }
    setBusy("");
  };
  const show = (made, title, name) => ({ url: URL.createObjectURL(new Blob([made.bytes], { type: "application/pdf" })), title, name, ...made });
  const packet = (clean) => make(clean ? "final" : "review", async (tools) => {
    const made = await buildPacket({ ...tools, mark: clean ? undefined : "REVIEW COPY, DO NOT FILE" });
    setFile(show(made, clean ? "Your return, ready to sign" : "Review copy", clean ? "2026-federal-return.pdf" : "2026-review-copy.pdf"));
  });
  const single8843 = () => make("8843", async (tools) => {
    const made = await buildPacket({ ...tools, only: "f8843", mark: open8843.length ? "REVIEW COPY, DO NOT FILE" : undefined });
    setFile(show(made, "Form 8843", "2026-form-8843.pdf"));
  });
  const makeVoucher = () => make("voucher", async (tools) => {
    setVoucher(show({ bytes: await buildVoucher(tools), pages: 2 }, "Form 1040-V, payment voucher", "2026-form-1040-V.pdf"));
  });
  // The person writes these. The other pages are already in the packet.
  const about = {
    "residency.election_statement": "the choice about your spouse", "treaty.statement": "the treaty claim", "nonresident.pay_split": "the pay you earned abroad", "itemized.mortgage_statement": "the person who got your mortgage interest",
    "f8843.visa_change": "the change of your visa type", "f8843.explain": "your steps toward a green card", "retirement.#.rollover": "your rollover, if IRA money went into a workplace plan or was put back in 2027",
  };
  const own = [...new Set(result.issues.map((issue) => about[issue.code.replace(/\.\d+\./, ".#.")]).filter(Boolean))];
  // Papers from others that have to travel with the return.
  const listed = result.dependents.filter((person) => person.claimable || person.released).map((person) => store.facts.dependents[person.index]);
  const proof = [
    ...(listed.some((person) => person.other_claim === "received") ? ["the Form 8332 that the other parent signed"] : []),
    ...(listed.some((person) => person.number_kind === "died") ? ["the record of your child's birth"] : []),
    ...(result.issues.some((issue) => issue.code === "nonresident.sales_list") ? ["the broker's list of your sales"] : []),
  ];
  const silent = packetForms(result.federal).some((form) => form.id === "f2441") && identity.care_providers.some((number) => providerNumber(number) === "See Attached Statement");
  const extra = [
    ...(result.dependents.filter((person) => person.claimable).length > 4 ? ["a list of the extra dependents"] : []),
    ...result.federal.statements.map(({ title }) => `a page about ${title.startsWith("Section") ? "small equipment" : title[0].toLowerCase() + title.slice(1)}`),
    ...(silent ? ["a page about the care provider without a number"] : []),
    ...own.map((words) => `a statement about ${words}`),
    ...proof,
  ];

  return html`
    <section class="block"><${Gate} steps=${steps} /></section>
    <${Identity} />
    <section class="block"><h2>Your responsibility</h2>
      <label class="option"><input type="checkbox" checked=${isAccepted()} onChange=${(event) => accept(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">I have read the whole return and believe it is true, correct and complete<small>You sign under penalties of perjury, not TaxVault. No tax professional has reviewed TaxVault's 2026 rules, so get a second look if anything is unusual for you.</small></span></label>
    </section>
    <section class="block"><h2>Make the PDF</h2>
      <p>${ready ? "Everything above is done. The official forms can be filled in." : "Until every step above is done, the PDF is a review copy with a mark across each page."}</p>
      <p class="actions">
        <button type="button" class="button" disabled=${!ready || Boolean(busy)} onClick=${() => packet(true)}>${busy === "final" ? "Filling the forms" : "Make the return"}</button>
        <button type="button" class="line-button" disabled=${Boolean(busy)} onClick=${() => packet(false)}>${busy === "review" ? "Filling the forms" : "Make a review copy"}</button>
      </p>
      ${problem && html`<p class="error" role="alert">${problem}</p>`}
      <${Pdf} file=${file} />
      ${only8843 && html`<div class="aside-note"><p><b>You may only need Form 8843.</b> A nonresident student or scholar with no income to report still sends it, by June 15, 2027.</p>
        <div class="grid"><${IdBox} path="home_address" label="Your address in your home country" span=${6} max=${120} /></div>
        ${open8843.length > 0 && html`<p>Still missing for this form: ${inWords(open8843)}. Until then it is a review copy.</p>`}
        <p><button type="button" class="line-button" disabled=${Boolean(busy)} onClick=${single8843}>Make Form 8843 by itself</button></p>
        <p>Sign and date page 2, and mail both pages. If you have no taxpayer number, that box stays empty.</p><pre class="address">${FORM_8843_ADDRESS}</pre></div>`}
    </section>
    <section class="block"><h2>How to file</h2>
      <p class="intro">The return is due ${due}. TaxVault never sends it. Choose the way that suits you.</p>
      <div class="ways" role="group" aria-label="Ways to file">${[["online", nonresident ? "Online, with software for Form 1040-NR" : "Online, free, on the IRS website"], ["mail", "On paper, by mail"], ["other", "With a preparer or other software"]].map(([key, label]) => html`<button type="button" class=${way === key ? "line-button on" : "line-button"} aria-pressed=${way === key} onClick=${() => setWay(way === key ? "" : key)}>${label}</button>`)}</div>
      ${way === "online" && !nonresident && html`<ol class="how">
        <li>Use Free File Fillable Forms. The link is at <b>irs.gov/freefile</b>. It has no income limit. It usually opens in late January, and the IRS has not announced the 2027 date yet.</li>
        <li>Add the same forms as your packet: ${packetForms(result.federal).map(formTitle).join("; ")}.</li>
        <li>Type each line from your packet. The site works out some totals by itself. If a total differs from TaxVault, stop and find out why. Type losses with a minus sign, not in parentheses.</li>
        <li>Compare before you send: total tax ${dollars(summary.total_tax)}, total payments ${dollars(summary.total_payments)}, ${paying ? `amount you owe ${dollars(summary.owed)}` : `refund ${dollars(summary.refund)}`}.</li>
        <li>To sign, you need last year's adjusted gross income, from line 11a of your 2025 Form 1040, or your Identity Protection PIN.</li>
        <li>Wait for the email that says your return was accepted. Until then it is not filed.</li>
      </ol>${extra.length > 0 && html`<p class="hint">That site cannot attach papers, and your return needs ${inWords(extra)}. File on paper, or with software that can send them.</p>`}
      ${applying.length > 0 && html`<p class="hint">Without a taxpayer number for ${inWords(applying)}, this return can only go by mail.</p>`}`}
      ${way === "online" && nonresident && html`<ol class="how">
        <li>The free IRS site does not take Form 1040-NR. Neither do several well-known tax programs, so check before you pay. Many universities give their international students access to software that does.</li>
        <li>Never file Form 1040 because a program does not offer Form 1040-NR. It is a different return. The wrong one has to be corrected later, and it can matter in an immigration application.</li>
        <li>Compare the software with your packet before you send: total tax ${dollars(summary.total_tax)}, ${paying ? `amount you owe ${dollars(summary.owed)}` : `refund ${dollars(summary.refund)}`}.</li>
      </ol>`}
      ${way === "mail" && html`<ol class="how">
        <li>Print the return on standard letter-size paper.</li>
        <li>Sign and date page 2${store.facts.filing.status !== "married_joint" ? "" : store.facts.filing.spouse_died ? ", and write 'Filing as surviving spouse' next to your signature" : ". Both of you sign"}. Without a signature it does not count as filed.</li>
        <li>Attach a copy of each Form W-2 to the front. Add Forms 1099-R and W-2G only if tax was withheld${(store.facts.form_1042s ?? []).length ? ", and every Form 1042-S" : ""}. Keep the pages in the order of the packet.${own.length > 0 && ` Then add your signed statement about ${inWords(own)}.`}${proof.length > 0 && ` Add a copy of ${inWords(proof)}.`}</li>
        <li>${paying ? "Pay online, or put a check and Form 1040-V in the envelope without stapling them. A return with a check goes to another address." : "Do not send a payment."}</li>
        <li>Mail it to the address below. The postmark has to be ${due} or earlier, and a letter dropped in a box can get a later one. Hand it in at a post office counter, ask for a postmark, and use certified mail for proof of the date.</li>
      </ol>
      ${applying.length > 0
        ? html`<p>${inWords(applying)} ${applying.length === 1 && applying[0] !== "you" ? "has" : "have"} no taxpayer number yet. Someone who can get a Social Security number needs it before filing. Everyone else applies for an ITIN together with this return: put Form W-7 and the identity documents on top, leave the number empty, and mail it all to this address, not to the usual one.</p><pre class="address">${ITIN_ADDRESS}</pre>`
        : !mailTo(false) ? html`<p class="hint">Enter your state above to see the address.</p>`
        : paying ? html`<p>If you pay online:</p><pre class="address">${mailTo(false)}</pre><p>With a check in the envelope:</p><pre class="address">${mailTo(true)}</pre>`
        : html`<pre class="address">${mailTo(false)}</pre>`}
      <p class="hint">Addresses can change. Check "${nonresident ? "Where To File" : "Where Do You File?"}" in the current Form ${nonresident ? "1040-NR" : "1040"} instructions at irs.gov before you mail.</p>`}
      ${way === "other" && html`<ol class="how">
        <li>Give the preparer your papers and a review copy. Ask them to explain any difference from TaxVault.</li>
        <li>With other software, enter your papers again and compare total tax ${dollars(summary.total_tax)} and ${paying ? `the amount you owe, ${dollars(summary.owed)}` : `the refund, ${dollars(summary.refund)}`}.</li>
        <li>A difference of a few dollars can come from rounding. Anything larger has a reason. Find it before you file.</li>
      </ol>`}
    </section>
    ${paying && html`<section class="block"><h2>Pay ${dollars(summary.owed)}</h2>
      <p>Pay by ${due}, even if you file later. The cheapest way is IRS Direct Pay at <b>irs.gov/payments</b>, straight from a bank account and free. Choose Form 1040 and tax year 2026.</p>
      <p>If you cannot pay it all, file on time anyway, pay what you can, and ask for a payment plan at irs.gov. The penalty for filing late is much larger than the penalty for paying late.</p>
      <p><button type="button" class="line-button" disabled=${Boolean(busy)} onClick=${makeVoucher}>Make a voucher for a check</button></p>
      <${Pdf} file=${voucher} />
    </section>`}
    <${StateFiling} />
    <section class="block"><h2>After you file</h2><ul>
      <li>Keep the PDF, your papers and the mailing or acceptance record for at least 3 years. Keep records of what you paid for investments and digital assets until 3 years after you sell them.</li>
      <li>Save your encrypted TaxVault file. Next year's return needs some of these numbers.</li>
      ${!nonresident && screening("yes") && html`<li>File the FBAR for your foreign accounts at <b>bsaefiling.fincen.gov</b>. It is separate from your tax return.</li>`}
      <li>If you find a mistake later, use Form 1040-X. If you need more time, ask for an extension on Form 4868 by ${due}. It gives more time to file, not to pay.</li>
    </ul></section>`;
}

const screening = (answer) => store.facts.screening?.foreign_account_over_10k === answer;

function Gate({ steps }) {
  const done = steps.filter((step) => step.done).length;
  return html`<h2>Before you can file</h2><p class="intro">${done} of ${steps.length} done.</p>
    <ol class="gate">${steps.map((step) => html`<li key=${step.id} class=${step.done ? "done" : ""}><span class="mark" aria-hidden="true"></span><div><p><b>${step.title}</b><span class="for-reader">${step.done ? ", done" : ", not done"}</span></p>${step.detail && html`<p>${step.detail}${step.go && html` <a href=${`#/${step.go}`}>Go to ${titleInText(step.go)}</a>`}</p>`}</div></li>`)}</ol>`;
}

/** States on the person's papers, other than California. */
export function OtherStates({ heading = true }) {
  const others = store.result?.other_states ?? [];
  if (!others.length) return null;
  const body = others.map((other) => html`<p><b>${other.state}.</b> ${other.has_income_tax
    ? Number(other.wages) > 0 || Number(other.withheld) > 0
      ? `Your papers show wages of ${dollars(other.wages)} and ${dollars(other.withheld)} withheld there. TaxVault does not work out this state.`
      : `You lived there${store.facts.california?.status === "part_year" ? " for part of the year" : ""}. TaxVault does not work out this state.`
    : `This state has no tax on wages.${other.state === "WA" ? " It taxes some large long-term gains." : ""}`}</p>`);
  if (!heading) return body;
  return html`<section class="block"><h2>Other states</h2>${body}
    ${others.some((other) => other.has_income_tax) && html`<p>The File page has the federal numbers those returns ask for.</p>`}</section>`;
}

/** Mailing addresses from the 2025 Form 540 instructions. */
const FTB = {
  owes: "FRANCHISE TAX BOARD\nPO BOX 942867\nSACRAMENTO CA 94267-0001",
  refund: "FRANCHISE TAX BOARD\nPO BOX 942840\nSACRAMENTO CA 94240-0001",
};

function StateFiling() {
  const state = store.result.california?.summary;
  const others = store.result.other_states ?? [];
  const summary = store.result.federal.summary;
  if (!state && !others.length) return null;
  const owes = Number(state?.owed) > 0;
  const blocked = state?.calfile_blockers ?? [];
  return html`<section class="block"><h2>State return</h2>
    ${state && html`<p><b>California, ${state.form}.</b> Estimate: ${owes ? `you owe ${dollars(state.owed)}` : `refund ${dollars(state.refund)}`}, on tax of ${dollars(state.total_tax)}. <a href="#/return/${state.form === "Form 540" ? "ca540" : "ca540nr"}">Read the worksheet</a></p>
      <p>${state.why_not_ready}</p>
      ${blocked.length
        ? html`<p>CalFile, the state's free site, will probably not take this return. Last season it did not accept ${inWords(blocked, "or")}. Use tax software that covers California, or mail ${state.form} when it comes out in January.</p>`
        : html`<p>You can probably file it free with CalFile at <b>ftb.ca.gov</b>, which opens on January 19, 2027. You need a MyFTB account, and registering takes a California return from one of the last 5 years. If you have none, use tax software or mail ${state.form}.</p>`}
      <p>It is due April 15, 2027. Compare the return you file with this estimate. To mail it, use this address, and check it against the 2026 booklet first.</p>
      <pre class="address">${owes ? FTB.owes : FTB.refund}</pre>`}
    <${OtherStates} heading=${false} />
    ${others.some((other) => other.has_income_tax) && html`<div class="scroll"><table><caption>Federal numbers most state returns ask for</caption><tbody>
      ${[["Wages", store.result.federal.forms[0].lines.find((line) => line.id === "1z")?.value ?? 0], ["Total income", summary.total_income], ["Adjusted gross income", summary.agi], ["Deduction used", summary.deduction], ["Taxable income", summary.taxable_income], ["Total tax", summary.total_tax]].map(([name, value]) => html`<tr><th scope="row">${name}</th><td>${dollars(value)}</td></tr>`)}
    </tbody></table></div>`}
  </section>`;
}

