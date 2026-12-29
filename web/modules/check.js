// What stands between a return and a packet that can be filed.

import { acceptance, findings, get, isMarked, mark, store } from "./store.js";
import { entryName, isOpen, LISTS, SECTIONS } from "./sections.js";
import { missingNumbers } from "./filing.js";
import { packetForms, unprintable } from "./packet.js";
import { dollars, inWords, plural, showDate, showMoney } from "./values.js";

const filled = (value) => value !== undefined && value !== null && value !== "" && value !== false && value !== "unanswered";

function shown(def, value) {
  if (def.type === "money") return def.plain ? showMoney(value) : dollars(value);
  if (def.type === "date") return showDate(value);
  if (def.type === "yesno") return value === "yes" ? "Yes" : "No";
  if (def.type === "check") return "Checked";
  if (def.type === "owner") return value === "spouse" ? "Your spouse" : "You";
  if (def.type === "dependent") return store.facts.dependents?.[value]?.first_name || `Dependent ${Number(value) + 1}`;
  if (def.options) return def.options.find(([key]) => key === value)?.[1] ?? value;
  return String(value);
}

const at = (item, key) => (key ? key.split(".").reduce((part, name) => part?.[name], item) : item);

/** Everything entered in some fields, as `[box, label, value]` rows. */
export function entered(fields, item) {
  const out = [];
  for (const def of fields) {
    if (def.type === "note" || def.virtual) continue;
    if (def.when && !def.when(item, store.facts, store.result)) continue;
    if (def.type === "months") {
      for (const [key, box, label] of def.columns) {
        const list = (item[key] ?? []).filter(filled);
        if (list.length) out.push([box, label, new Set(list).size === 1 ? `${dollars(list[0])} for ${plural(list.length, "month")}` : list.map(dollars).join(", ")]);
      }
      continue;
    }
    const value = at(item, def.key);
    if (def.type === "rows") {
      (value ?? []).forEach((row) => out.push(...entered(def.columns, row)));
    } else if (def.type === "years") {
      if ((value ?? []).some(filled)) out.push(["", def.label, value.map((visa, index) => visa && `${2020 + index} ${visa}`).filter(Boolean).join(", ")]);
    } else if (filled(value)) {
      out.push([def.box ?? "", def.label, shown(def, value)]);
    }
  }
  return out;
}

/** Entries under the headings they have on screen. */
function groups(blocks, item, when = () => true) {
  return blocks.filter(when).map((block) => ({ title: block.title ?? "", rows: entered([...(block.fields ?? []), ...(block.after ?? [])], item) })).filter((group) => group.rows.length);
}

/** Every document and page with entries, ready to compare with the papers. */
export function papers() {
  const { facts, result } = store;
  const out = [];
  for (const entry of SECTIONS) {
    if (!isOpen(entry, facts, result)) continue;
    const lists = [entry.list, ...(entry.blocks ?? []).map((block) => block.list)].filter(Boolean);
    const single = groups(entry.blocks ?? [], facts, (block) => !block.when || block.when({}, facts, result));
    if (single.length && entry.id !== "choices") out.push({ key: entry.id, title: entry.title, tag: "", go: entry.id, groups: single, thing: single });
    for (const id of lists) {
      const list = LISTS[id];
      (facts[list.path] ?? []).forEach((item, index) => out.push({
        key: `${list.path}.${index}`, title: entryName(list, item, index), tag: list.tag, paper: list.paper, go: entry.id,
        groups: groups(list.blocks, item), thing: item,
      }));
    }
  }
  return out;
}

/** What a point to check is about: its words, and the answers behind it. A mark goes when either changes. */
function behind(issue) {
  const { page = "", entry = "" } = store.places.get(issue) ?? {};
  if (entry) return [issue, get(entry)];
  const answers = [...store.questions].filter(([, question]) => question.page === page).map(([path]) => get(path) ?? "");
  return [issue, answers.some(filled) ? answers : store.facts];
}
export const isReviewed = (issue) => isMarked("reviewed", issue.code, behind(issue));
export const review = (issue, on) => mark("reviewed", issue.code, behind(issue), on);

export const federal = (levels) => findings(levels).filter((issue) => issue.section !== "california");

/**
 * Whether the return has to be filed, and why. `alone` is for a nonresident who sends only Form 8843.
 * Someone whom a choice with a spouse makes a resident adds that form to Form 1040.
 * With tax to pay, or with any other form in the packet, that form cannot go without the return.
 * What stops a return can be income, or ask for another form. Unless the return has to be filed anyway,
 * nobody can tell then: `unsure`.
 */
export function filingNeed() {
  const { residency, federal: made } = store.result;
  const need = made.filing_need;
  const unsure = !need.required && federal(["unsupported"]).length > 0;
  if (need.required || !residency.needs_8843 || residency.track !== "nonresident") return { ...need, unsure, alone: false };
  if (Number(made.summary.total_tax) > 0) return { required: true, reasons: ["There is tax on this return."], alone: false };
  const more = packetForms(made).find((form) => !["f1040nr", "f1040nro", "f8843"].includes(form.id));
  if (more) return { required: true, reasons: [`${more.name} has to go with a return.`], alone: false };
  if (unsure) return { required: false, unsure, reasons: ["Form 8843 by itself may not be enough."], alone: false };
  return { ...need, alone: true };
}

/** Forms in the packet that the IRS has published only as drafts. */
const draftForms = () => packetForms(store.result.federal).filter((form) => store.maps.forms[form.id]?.status !== "final").map((form) => form.name).filter((name, index, all) => all.indexOf(name) === index);

/** Why the return has to be read again although no answer has changed. */
const READ_AGAIN = {
  other: "The result is not the one you read, although your answers are the same. This version of TaxVault works it out differently. Read the return again.",
  unknown: "You read this return in an earlier version of TaxVault, which did not keep the result. It may be different now, so read it again.",
};

/** The steps before a clean packet. Every one has to be done. */
export function gate(identity) {
  if (!store.result?.federal) return [{ id: "start", done: false, title: "Finish the first pages", detail: "TaxVault needs to know which return you file and your filing status.", go: "residency" }];
  const stops = federal(["unsupported"]);
  const open = federal(["fix"]);
  const reviews = federal(["review"]).filter((issue) => !isReviewed(issue));
  const compare = papers().filter((paper) => !isMarked("checked", paper.key, paper.thing));
  const drafts = draftForms();
  const letters = unprintable([store.facts, identity]);
  const missing = missingNumbers({ facts: store.facts, result: store.result, identity });
  const accepted = acceptance();
  return [
    { id: "unsupported", done: !stops.length, title: "TaxVault covers everything on this return", detail: stops.length ? `${stops[0].title}${stops.length > 1 ? `, and ${stops.length - 1} more` : ""}. Use a preparer or full tax software for this return.` : "", go: "review" },
    { id: "answers", done: !open.length, title: "Every question answered", detail: open.length ? `${plural(open.length, "question")} left.` : "", go: "review" },
    { id: "reviews", done: !reviews.length, title: "Every point checked", detail: reviews.length ? `${plural(reviews.length, "point")} left to check.` : "", go: "review" },
    { id: "papers", done: !compare.length, title: "Entries compared with your papers", detail: compare.length ? `${plural(compare.length, "entry", "entries")} left to compare.` : "", go: "review" },
    { id: "forms", done: !drafts.length, title: "All IRS forms are final", detail: drafts.length ? `The IRS has published only a draft of ${inWords(drafts)}. A return on a draft form cannot be filed. Get a newer version of TaxVault after the final forms come out.` : "" },
    { id: "numbers", done: !missing.length, title: "Your numbers and address filled in", detail: missing.length ? `Still needed: ${inWords(missing.length > 4 ? [...missing.slice(0, 3).map(([, words]) => words), `${missing.length - 3} more`] : missing.map(([, words]) => words))}.` : "", box: missing[0]?.[0] },
    ...(letters.length ? [{ id: "letters", done: false, title: "Only letters the forms can print", detail: `Write ${inWords(letters.map((text) => `"${text}"`))} with the letters A to Z, as on your Social Security card or passport.` }] : []),
    { id: "accepted", done: accepted === "yes", title: "You take responsibility for the return", detail: READ_AGAIN[accepted] ?? "", go: "return" },
  ];
}
