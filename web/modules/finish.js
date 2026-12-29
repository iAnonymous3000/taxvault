// The last page: your numbers, the finished PDF, and how to send it.

import { html, useEffect, useRef, useState } from "../vendor/ui.js";
import { accept, clearIdentity, findings, get, identity, isAccepted, setIdentity, store } from "./store.js";
import { federal, filingNeed, gate, isReviewed } from "./check.js";
import { loadForm, loadWriter } from "./files.js";
import {
  asksSpouseNumber, FORM_8843_ADDRESS, isRoutingNumber, ITIN_ADDRESS, mailingAddress, missing8843, missingNumbers, numbered, pinProblem, providerNumber, sharesNumber, spouseNumberProblem, taxpayerNumberProblem, withoutNumber,
} from "./filing.js";
import { buildPacket, buildVoucher, MARK, packetForms, unprintable } from "./packet.js";
import { To } from "./review.js";
import { formTitle } from "./view.js";
import { titleInText } from "./sections.js";
import { addMoney, dollars, inWords, plural, readMoney, showMoney } from "./values.js";
import { demo } from "./demo.js";

const boxId = (path) => `number-${path}`;
function goToBox(path) {
  const box = document.getElementById(boxId(path));
  box?.focus({ preventScroll: true });
  box?.scrollIntoView({ block: "center" });
}

/** Boxes on the last page. They write to memory only, never to the saved return. */
function IdBox({ path, label, span = 3, alone, hint, check, format, max = 60, mode = "text" }) {
  const id = boxId(path);
  const value = get(path, identity) ?? "";
  const [left, setLeft] = useState(Boolean(value));
  const problem = left && value && check ? check(value) : "";
  return html`<div class=${`box span-${span} ${alone ? "alone" : ""} ${problem ? "has-error" : ""}`}><label class="label" for=${id}>${label}</label>
    <input id=${id} type="text" inputmode=${mode} autocomplete="off" spellcheck=${false} maxlength=${max} value=${value} aria-invalid=${Boolean(problem)} aria-describedby=${problem || hint ? `${id}-help` : undefined}
      onInput=${(event) => setIdentity(path, event.currentTarget.value)} onBlur=${(event) => { setLeft(true); if (format) setIdentity(path, format(event.currentTarget.value)); }} />
    ${problem ? html`<span class="error" id=${`${id}-help`} role="alert">${problem}</span>` : hint && html`<span class="hint" id=${`${id}-help`}>${hint}</span>`}
  </div>`;
}

const dashes = (text) => text.replace(/\D/g, "").replace(/^(\d{3})(\d{2})(\d{4})$/, "$1-$2-$3") || text;
const dashesOrNra = (text) => (/^\s*nra\s*$/i.test(text) ? "NRA" : dashes(text));
/** Nobody else on the return has the same number. */
function shared(path) {
  const other = sharesNumber(path, { facts: store.facts, result: store.result, identity });
  return other && `This is also ${other === "you" ? "your own number" : `the number of ${other}`}. Two people never share one`;
}
const numberCheck = (path, kind) => (text) => taxpayerNumberProblem(text, kind) || shared(path);

function Identity() {
  const { facts, result } = store;
  const attached = packetForms(result.federal).map((form) => form.id);
  const joint = facts.filing.status === "married_joint";
  const refund = Number(result.federal.summary.refund) > 0;
  const people = numbered({ facts, result });
  return html`<section class="block"><h2>Your numbers and address</h2>
    <p class="intro">${demo ? "In the full version, what" : "What"} you type here goes into the PDF and nowhere else. It is never saved, and it is gone when you close or reload this tab. To be sure, <a href="#/privacy">switch the internet off first</a>.</p>
    <div class="grid form halves">
      <${IdBox} path="ssn" label=${`Taxpayer number of ${facts.you?.first_name || "you"}`} format=${dashes} check=${numberCheck("ssn", facts.you?.number_kind)} mode="numeric" />
      ${asksSpouseNumber(facts, result) && html`<${IdBox} path="spouse_ssn" label=${`Taxpayer number of ${facts.spouse?.first_name || "your spouse"}`} format=${joint ? dashes : dashesOrNra} check=${(text) => spouseNumberProblem(text, facts) || shared("spouse_ssn")} mode=${joint ? "numeric" : "text"} hint=${joint ? "" : "Type NRA if your spouse has no number and does not need one."} />`}
      ${people.map((person) => html`<${IdBox} key=${person.index} path=${`dependents.${person.index}`} label=${`Taxpayer number of ${person.name}`} format=${dashes} check=${numberCheck(`dependents.${person.index}`, facts.dependents[person.index]?.number_kind)} mode="numeric" />`)}
    </div>
    <div class="grid form">
      <${IdBox} path="street" label="Street address or P.O. box" span=${4} /><${IdBox} path="apartment" label="Apartment" span=${2} max=${10} />
      <${IdBox} path="city" label="City" />${!identity.abroad && html`<${IdBox} path="state" label="State" span=${1} max=${2} format=${(text) => text.toUpperCase()} /><${IdBox} path="zip" label="ZIP code" span=${2} max=${10} mode="numeric" />`}
      ${identity.abroad && html`<${IdBox} path="foreign_country" label="Country" /><${IdBox} path="foreign_province" label="Province or state" /><${IdBox} path="foreign_postal" label="Postal code" alone />`}
    </div>
    <label class="option small"><input type="checkbox" checked=${Boolean(identity.abroad)} onChange=${(event) => setIdentity("abroad", event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">My address is outside the United States</span></label>
    <div class="grid form halves">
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
    <p><button type="button" class="link quiet" disabled=${demo} onClick=${clearIdentity}>Clear these numbers now</button></p>
  </section>`;
}

const fullFacts = () => ({ you: {}, spouse: {}, filing: {}, dependents: [], businesses: [], ...store.facts });

/**
 * One finished PDF. It belongs to the answers in `basis`, so any change takes it away, also while the
 * forms are still being filled. A copy to sign goes as soon as the return is not `ready` any more.
 */
function usePdf(basis, ready) {
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const now = useRef(null);
  now.current = { basis, ready };
  const stands = (file) => (now.current.ready || !file.clean) && file.basis.every((part, index) => part === now.current.basis[index]);
  const file = made && stands(made) ? made : null;
  useEffect(() => () => { now.current = null; }, []);
  // The browser holds a PDF in memory until its address is given back.
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);
  useEffect(() => {
    if (!made || file) return;
    setMade(null);
    setNote("Something changed after this PDF was made, so it is gone. Make a new one when you are done.");
  });
  const make = async (label, build) => {
    const start = now.current.basis;
    const tools = { maps: store.maps, load: loadForm, evaluation: store.result, facts: fullFacts(), identity };
    setBusy(label);
    setNote("");
    setMade(null);
    let words = "";
    try {
      const pdf = await loadWriter();
      const { bytes, ...about } = await build({ pdf, ...tools });
      if (!now.current) return;
      const result = { basis: start, problems: [], contents: [], ...about };
      if (stands(result)) setMade({ ...result, url: URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })) });
      else words = "Something changed while the forms were being filled, so this PDF was thrown away. Make it again.";
    } catch (error) {
      words = `The PDF could not be made. ${error.message}`;
    }
    if (!now.current) return;
    setNote(words);
    setBusy("");
  };
  return { file, busy, note, make };
}

/** The forms, whole or not at all: when something does not fit, there is only a marked copy to look at. */
async function fillForms(tools, { clean, ...more }) {
  const made = await buildPacket({ ...tools, ...more, mark: clean ? undefined : MARK });
  if (!clean || !made.problems.length) return { ...made, clean };
  return { ...(await buildPacket({ ...tools, ...more, mark: MARK })), clean: false };
}

function Pdf({ from }) {
  const { file, note } = from;
  if (!file) return note && html`<p class="page-state" role="status">${note}</p>`;
  return html`<div class="pdf-ready" role="status">
    <p><b>${file.title}</b>, ${plural(file.pages, "page")}</p>
    ${file.problems.length > 0 && html`<div class="error-box"><p>This copy is not for filing:</p><ul>${file.problems.map((text) => html`<li>${text}</li>`)}</ul><p>If a text is too long, write it shorter where you typed it. Then make the PDF again.</p></div>`}
    <p class="actions"><a class="button" href=${file.url} target="_blank" rel="noopener">Open the PDF</a> <a class="line-button" href=${file.url} download=${file.name}>Save the PDF</a></p>
    ${file.contents.length > 1 && html`<details><summary>What is in it</summary><ol class="contents">${file.contents.map((part) => html`<li>${part.copy ? `${part.name}, ${part.copy}` : part.name}${part.status !== "final" ? " (IRS draft)" : ""}, page ${part.from}</li>`)}</ol></details>`}
  </div>`;
}

/** What the lone Form 8843 still needs. The person signs it like a return, and any question left open can mean that it is not enough. */
export function open8843() {
  const { facts, result } = store;
  const letters = unprintable([facts, identity]);
  return [
    ...missing8843({ facts, identity }).map((words) => `Enter ${words}`),
    ...federal(["fix"]).map((issue) => html`<${To} issue=${issue}>${issue.title}</${To}>`),
    ...result.issues.filter((issue) => issue.level === "review" && issue.code.startsWith("f8843.") && !isReviewed(issue)).map((issue) => html`<${To} issue=${issue}>${issue.title}</${To}>, and mark it on Review`),
    ...(letters.length ? [`Write ${inWords(letters.map((text) => `"${text}"`))} with the letters A to Z`] : []),
  ];
}

/** For a nonresident with nothing else to report. The form then goes to the IRS without a return. */
function Lone8843({ own }) {
  const pdf = usePdf([store.facts, identity], true);
  const open = open8843();
  const statement = own.filter(([code]) => code.startsWith("f8843.")).map(([, words]) => words);
  const make = () => pdf.make("8843", async (tools) => {
    const made = await fillForms(tools, { only: "f8843", clean: !open.length });
    return { ...made, title: made.clean ? "Form 8843, ready to sign" : "Form 8843, review copy", name: made.clean ? "2026-form-8843.pdf" : "2026-form-8843-review-copy.pdf" };
  });
  return html`<section class="block"><h2>You may only need Form 8843</h2>
    <p>A nonresident student or scholar with no income to report still sends this form, by June 15, 2027. It uses your name, address and numbers from above.</p>
    <div class="grid form"><${IdBox} path="home_address" label="Your address in your home country" span=${6} max=${120} /></div>
    ${open.length > 0 && html`<p>Until these are done it is a review copy:</p><ul>${open.map((words) => html`<li>${words}</li>`)}</ul>`}
    <p><button type="button" class="line-button" disabled=${Boolean(pdf.busy)} onClick=${make}>${pdf.busy ? "Filling the form" : "Make Form 8843 by itself"}</button></p>
    <${Pdf} from=${pdf} />
    <p>Sign and date page 2, and mail both pages to this address.${statement.length > 0 ? ` Add a signed page about ${inWords(statement)}.` : ""} If you have no taxpayer number, that box stays empty.</p><pre class="address">${FORM_8843_ADDRESS}</pre>
  </section>`;
}

const VOUCHER_NEEDS = ["ssn", "spouse_ssn", "street", "city", "state", "zip", "foreign_country"];

/** Paying what the return owes. The voucher is for the check in the envelope, whatever its amount. */
function Payment({ due }) {
  const { facts, result } = store;
  const { owed } = result.federal.summary;
  const [text, setText] = useState(showMoney(owed));
  const [left, setLeft] = useState(false);
  const { value, error } = readMoney(text);
  const paying = Number(value) > 0 ? value : "";
  const problem = left && !paying ? error ?? "Enter the amount on the check" : "";
  const pdf = usePdf([facts, identity, paying], true);
  const rest = paying ? addMoney([owed, `-${paying}`]) : "0";
  const missing = [
    ...(facts.you?.first_name?.trim() && facts.you?.last_name?.trim() ? [] : ["your full name"]),
    ...missingNumbers({ facts, result, identity }).filter(([path]) => VOUCHER_NEEDS.includes(path) && (path !== "spouse_ssn" || facts.filing.status === "married_joint")).map(([, words]) => words),
  ];
  const make = () => pdf.make("voucher", async (tools) => ({ bytes: await buildVoucher({ ...tools, paying }), pages: 2, title: `Form 1040-V for a check of ${dollars(paying)}`, name: "2026-form-1040-V.pdf" }));
  return html`<section class="block"><h2>Pay ${dollars(owed)}</h2>
    <p>Pay by ${due}, even if you file later. The cheapest way is IRS Direct Pay at <b>irs.gov/payments</b>, straight from a bank account and free. Choose Form 1040 and tax year 2026.</p>
    <p>If you cannot pay it all, file on time anyway, pay what you can, and ask for a payment plan at irs.gov. The penalty for filing late is much larger than the penalty for paying late.</p>
    <h3>If you pay by check or money order</h3>
    <div class="grid form"><div class=${`box span-4 ${problem ? "has-error" : ""}`}><label class="label" for="paying">How much are you paying with this check or money order?</label>
      <input id="paying" class="money" type="text" inputmode="decimal" autocomplete="off" spellcheck=${false} value=${text} aria-invalid=${Boolean(problem)} aria-describedby="paying-help"
        onInput=${(event) => { setLeft(false); setText(event.currentTarget.value); }} onBlur=${() => { setLeft(true); if (paying) setText(showMoney(paying)); }} />
      ${problem ? html`<span class="error" id="paying-help" role="alert">${problem}</span>` : html`<span class="hint" id="paying-help">${Number(rest) > 0 ? `That leaves ${dollars(rest)} to pay by ${due}.` : Number(rest) < 0 ? `That is ${dollars(rest.replace("-", ""))} more than you owe.` : "The whole amount you owe."}</span>`}</div></div>
    ${missing.length > 0 && html`<p>The voucher still needs ${inWords(missing)}.</p>`}
    <p><button type="button" class="line-button" disabled=${Boolean(pdf.busy) || missing.length > 0 || !paying} onClick=${make}>${pdf.busy ? "Filling the form" : "Make a voucher for a check"}</button></p>
    <${Pdf} from=${pdf} />
    <p class="hint">Check that line 3 of the voucher shows the amount on your check. Do not send a voucher when you pay online.</p>
  </section>`;
}

export function FilePage() {
  const { facts, result } = store;
  const steps = gate(identity);
  const ready = steps.every((step) => step.done);
  const pdf = usePdf([facts, identity], ready);
  const [way, setWay] = useState("");
  if (!result?.federal) return html`<section class="block"><${Gate} steps=${steps} /></section>`;

  const { summary, main_form: main } = result.federal;
  const paying = Number(summary.owed) > 0;
  const nonresident = main === "f1040nr";
  const wages = (facts.w2 ?? []).length > 0;
  const due = nonresident && !wages ? "June 15, 2027" : "April 15, 2027";
  const mailTo = (check) => mailingAddress({ form: main, state: identity.state, abroad: identity.abroad, check });
  const attached = packetForms(result.federal);
  const applying = withoutNumber({ facts, result });

  const packet = (clean) => pdf.make(clean ? "final" : "review", async (tools) => {
    const made = await fillForms(tools, { clean });
    return { ...made, title: made.clean ? "Your return, ready to sign" : "Review copy", name: made.clean ? "2026-federal-return.pdf" : "2026-review-copy.pdf" };
  });
  // The person writes these. The other pages are already in the packet.
  const about = {
    "residency.election_statement": "the choice about your spouse", "treaty.statement": "the treaty claim", "nonresident.pay_split": "the pay you earned abroad", "itemized.mortgage_statement": "the person who got your mortgage interest",
    "f8843.visa_change": "the change of your visa type", "f8843.explain": "your steps toward a green card", "retirement.#.rollover": "your rollover, if IRA money went into a workplace plan or was put back in 2027",
  };
  const written = [...new Map(result.issues.map((issue) => issue.code.replace(/\.\d+\./, ".#.")).filter((code) => about[code]).map((code) => [code, about[code]]))];
  const own = written.map(([, words]) => words);
  // Forms that TaxVault does not make. The person adds them if they apply.
  const raised = (code) => result.issues.some((issue) => issue.code === code);
  const more = [
    ...(raised("filing.form_8958") ? ["Form 8958 (unless the two of you gave up all rights to community property)"] : []),
    ...(raised("residency.spouse_8843") ? ["your spouse's Form 8843 (if days of your spouse did not count)"] : []),
  ];
  // Papers from others that have to travel with the return.
  const listed = result.dependents.filter((person) => person.claimable || person.released).map((person) => facts.dependents[person.index]);
  const proof = [
    ...(listed.some((person) => person.other_claim === "received") ? ["the Form 8332 that the other parent signed"] : []),
    ...(listed.some((person) => person.number_kind === "died") ? ["the record of your child's birth"] : []),
    ...(raised("nonresident.sales_list") ? ["the broker's list of your sales"] : []),
  ];
  const silent = attached.some((form) => form.id === "f2441") && identity.care_providers.some((number) => providerNumber(number) === "See Attached Statement");
  const extra = [
    ...(result.dependents.filter((person) => person.claimable).length > 4 ? ["a list of the extra dependents"] : []),
    ...result.federal.statements.map(({ title }) => `a page about ${title.startsWith("Section") ? "small equipment" : title[0].toLowerCase() + title.slice(1)}`),
    ...(silent ? ["a page about the care provider without a number"] : []),
    ...own.map((words) => `a statement about ${words}`),
    ...more,
    ...proof,
  ];

  return html`<div class="filing">
    <section class="block checklist"><${Gate} steps=${steps} /></section>
    <div>
    <${Identity} />
    ${filingNeed().alone && html`<${Lone8843} own=${written} />`}
    <section class="block"><h2>Your responsibility</h2>
      <label class="option"><input type="checkbox" checked=${isAccepted()} onChange=${(event) => accept(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">I have read the whole return and believe it is true, correct and complete<small>You sign under penalties of perjury, not TaxVault. No tax professional has reviewed TaxVault's 2026 rules, so get a second look if anything is unusual for you.</small></span></label>
    </section>
    <section class="block"><h2>Make the PDF</h2>
      <p>${ready ? "Every step on the list is done. The official forms can be filled in." : demo ? "In this demo, every PDF is a review copy with a mark across each page." : "Until every step on the list is done, the PDF is a review copy with a mark across each page."}</p>
      <p class="actions">
        <button type="button" class="button" disabled=${!ready || Boolean(pdf.busy)} onClick=${() => packet(true)}>${pdf.busy === "final" ? "Filling the forms" : "Make the return"}</button>
        <button type="button" class="line-button" disabled=${Boolean(pdf.busy)} onClick=${() => packet(false)}>${pdf.busy === "review" ? "Filling the forms" : "Make a review copy"}</button>
      </p>
      <${Pdf} from=${pdf} />
    </section>
    <section class="block"><h2>How to file</h2>
      <p class="intro">The return is due ${due}. TaxVault never sends it. Choose the way that suits you.</p>
      <div class="ways" role="group" aria-label="Ways to file">${[["online", nonresident ? "Online, with software for Form 1040-NR" : "Online, free, on the IRS website"], ["mail", "On paper, by mail"], ["other", "With a preparer or other software"]].map(([key, label]) => html`<button type="button" class=${way === key ? "line-button on" : "line-button"} aria-pressed=${way === key} onClick=${() => setWay(way === key ? "" : key)}>${label}</button>`)}</div>
      ${way === "online" && !nonresident && html`<ol class="how">
        <li>Use Free File Fillable Forms. The link is at <b>irs.gov/freefile</b>. It has no income limit. It usually opens in late January, and the IRS has not announced the 2027 date yet.</li>
        <li>Add the same forms as your packet: ${attached.map(formTitle).join("; ")}.</li>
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
        <li>Sign and date page 2${facts.filing.status !== "married_joint" ? "" : facts.filing.spouse_died ? ", and write 'Filing as surviving spouse' next to your signature" : ". Both of you sign"}. Without a signature it does not count as filed.</li>
        <li>Attach a copy of each Form W-2 to the front. Add Forms 1099-R and W-2G only if tax was withheld${(facts.form_1042s ?? []).length ? ", and every Form 1042-S" : ""}. Keep the pages in the order of the packet.${own.length > 0 && ` Then add your signed statement about ${inWords(own)}.`}${more.length > 0 && ` Fill in and add ${inWords(more)}.`}${proof.length > 0 && ` Add a copy of ${inWords(proof)}.`}</li>
        <li>${paying ? "Pay online, or put a check and Form 1040-V in the envelope without stapling them. A return with a check goes to another address." : "Do not send a payment."}</li>
        <li>Mail it to the address below. The postmark has to be ${due} or earlier, and a letter dropped in a box can get a later one. Hand it in at a post office counter, ask for a postmark, and use certified mail for proof of the date.</li>
      </ol>
      ${applying.length > 0
        ? html`<p>${inWords(applying)} ${applying.length === 1 && applying[0] !== "you" ? "has" : "have"} no taxpayer number yet. Someone who can get a Social Security number needs it before filing. Everyone else applies for an ITIN together with this return: put Form W-7 and the identity documents on top, leave the number empty, and mail it all to this address, not to the usual one.</p><pre class="address">${ITIN_ADDRESS}</pre>`
        : !mailTo(false) ? html`<p class="hint">${demo ? "The full version shows the address for your state here." : "Enter your state above to see the address."}</p>`
        : paying ? html`<p>If you pay online:</p><pre class="address">${mailTo(false)}</pre><p>With a check in the envelope:</p><pre class="address">${mailTo(true)}</pre>`
        : html`<pre class="address">${mailTo(false)}</pre>`}
      <p class="hint">Addresses can change. Check "${nonresident ? "Where To File" : "Where Do You File?"}" in the current Form ${nonresident ? "1040-NR" : "1040"} instructions at irs.gov before you mail.</p>`}
      ${way === "other" && html`<ol class="how">
        <li>Give the preparer your papers and a review copy. Ask them to explain any difference from TaxVault.</li>
        <li>With other software, enter your papers again and compare total tax ${dollars(summary.total_tax)} and ${paying ? `the amount you owe, ${dollars(summary.owed)}` : `the refund, ${dollars(summary.refund)}`}.</li>
        <li>A difference of a few dollars can come from rounding. Anything larger has a reason. Find it before you file.</li>
      </ol>`}
    </section>
    ${paying && html`<${Payment} due=${due} />`}
    <${StateFiling} />
    <section class="block"><h2>After you file</h2><ul>
      <li>Keep the PDF, your papers and the mailing or acceptance record for at least 3 years after you file. If you file early, count from the due date.</li>
      <li>Keep records of what you paid for investments and digital assets until those 3 years are over for the return that reports their sale. Some records need longer.</li>
      <li>Save your encrypted TaxVault file. Next year's return needs some of these numbers.</li>
      ${!nonresident && facts.screening?.foreign_account_over_10k === "yes" && html`<li>File the FBAR for your foreign accounts at <b>bsaefiling.fincen.gov</b>. It is separate from your tax return. Keep the records of those accounts for 5 years after its due date.</li>`}
      <li>If you find a mistake later, use Form 1040-X. If you need more time, ask for an extension on Form 4868 by ${due}. It gives more time to file, not to pay.</li>
    </ul></section>
    </div></div>`;
}

function Gate({ steps }) {
  const done = steps.filter((step) => step.done).length;
  return html`<h2>Before you can file</h2><p class="intro">${done} of ${steps.length} done.</p>
    <ol class="gate">${steps.map((step) => html`<li key=${step.id} class=${step.done ? "done" : ""}><span class="mark" aria-hidden="true"></span><div><p><b>${step.title}</b><span class="for-reader">${step.done ? ", done" : ", not done"}</span></p>${step.detail && html`<p>${step.detail}${step.go && html` <a href=${`#/${step.go}`}>Go to ${titleInText(step.go)}</a>`}${step.box && !demo && html` <button type="button" class="link inline" onClick=${() => goToBox(step.box)}>Go to the first one</button>`}</p>`}</div></li>`)}</ol>`;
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
  const left = findings(["unsupported", "fix"], "california");
  const stop = left.find((issue) => issue.level === "unsupported");
  const state = left.length ? undefined : store.result.california?.summary;
  const others = store.result.other_states ?? [];
  const summary = store.result.federal.summary;
  if (!state && !left.length && !others.length) return null;
  const owes = Number(state?.owed) > 0;
  const blocked = state?.calfile_blockers ?? [];
  return html`<section class="block"><h2>State return</h2>
    ${left.length > 0 && html`<p><b>California.</b> ${stop ? `There is no estimate, because TaxVault does not cover this: ${stop.title}.` : `There is no estimate yet. ${plural(left.length, "question")} about California ${left.length === 1 ? "has" : "have"} no answer.`} Your federal packet is separate and does not wait for it. <a href="#/state">Go to State taxes</a></p>`}
    ${state && html`<p><b>California, ${state.form}.</b> Estimate: ${owes ? `you owe ${dollars(state.owed)}` : `refund ${dollars(state.refund)}`}, on tax of ${dollars(state.total_tax)}. <a href="#/return/${state.form === "Form 540" ? "ca540" : "ca540nr"}">Read the worksheet</a></p>
      <p>${state.why_not_ready}</p>
      ${blocked.length
        ? html`<p>CalFile, the state's free site, will probably not take this return. Last season it did not accept ${inWords(blocked, "or")}. Use tax software that covers California, or mail ${state.form} when it comes out in January.</p>`
        : html`<p>You can probably file it free with CalFile at <b>ftb.ca.gov</b>, which opens on January 19, 2027. You need a MyFTB account, and registering takes a California return from one of the last 5 years. If you have none, use tax software or mail ${state.form}.</p>`}
      <p>Compare the return you file with this estimate.${Number(store.facts.california.withheld_592b) > 0 && " Add a copy of each Form 592-B and 593 to it."} To mail it, use this address, and check it against the 2026 booklet first.</p>
      <pre class="address">${owes ? FTB.owes : FTB.refund}</pre>`}
    ${(state || left.length > 0) && html`<p>California wants its payment by April 15, 2027, and takes the return until October 15 without a request. If you live or travel outside the United States on April 15, both are due June 15, with interest from April 15, and it takes the return until December 15.</p>`}
    <${OtherStates} heading=${false} />
    ${others.some((other) => other.has_income_tax) && html`<div class="scroll"><table><caption>Federal numbers most state returns ask for</caption><tbody>
      ${[["Wages", store.result.federal.forms[0].lines.find((line) => line.id === "1z")?.value ?? 0], ["Total income", summary.total_income], ["Adjusted gross income", summary.agi], ["Deduction used", summary.deduction], ["Taxable income", summary.taxable_income], ["Total tax", summary.total_tax]].map(([name, value]) => html`<tr><th scope="row">${name}</th><td>${dollars(value)}</td></tr>`)}
    </tbody></table></div>`}
  </section>`;
}
