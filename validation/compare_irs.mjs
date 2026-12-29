// Compares TaxVault with the made-up returns that the IRS publishes for testing tax software.
//
// validation/irs has one file for each return:
//   given      the first page of the IRS file, and the papers such as Form W-2.
//   printed    every form of the return, box by box, as the IRS prints it. Nothing here comes from TaxVault.
//   facts      the same inputs as answers for TaxVault.
//   implied    answers that no paper gives, but that a printed box leaves no choice about.
//   open       what the IRS leaves out. Nothing is guessed: `tries` has the answers that were tried.
//   result     what came out. A box that differs is there as [IRS, TaxVault].
//   reasons    who is right about each difference, and where the IRS says so.
//   proof      a run without what TaxVault does not cover. It shows that every other amount is the same.
//   notes      where a return contradicts itself or the forms of 2026.
// Boxes have the names of web/forms/2026/maps.json. A box without a name there is described in words.
// Addresses of employers, signatures, preparers and attached letters are left out.
//
//   node validation/compare_irs.mjs            the table in docs/validation.md
//   node validation/compare_irs.mjs 1040-14    every difference of one return
import { fileURLToPath } from "node:url";
import { json, run } from "../tests/unit/engine.mjs";
import { put } from "../tests/unit/screen.mjs";
import { layout, packetForms } from "../web/modules/packet.js";

export const RETURNS = ["1040-1", "1040-2", "1040-3", "1040-4", "1040-5", "1040-6", "1040-12", "1040-13", "1040-14", "1040nr-1", "1040nr-2", "1040nr-3"];
export const load = (id) => json(`validation/irs/${id}.json`);

const maps = json("web/forms/2026/maps.json");
export const change = (facts, answers) => Object.entries(answers).reduce((now, [path, value]) => put(now, path, value), facts);

/** The return with every combination of answers to what the IRS leaves out. */
export function versions({ facts, implied, open }) {
  const known = implied.reduce((now, entry) => change(now, entry.facts), facts);
  return open.filter((entry) => entry.tries).reduce((list, { tries }) => list.flatMap((version) => tries.map((answers) => change(version, answers))), [known]);
}

/** Names, numbers and the address, which the engine never sees. The IRS prints X for the bank account. */
function identity(printed) {
  const form = printed["Form 1040"] ?? printed["Form 1040-NR"];
  return { ...form, routing: "", account: "", dependents: Object.keys(form).filter((box) => /^dep\.\d\.ssn$/.test(box)).map((box) => form[box]) };
}

/** What TaxVault makes of one version: the stops, the open questions and, without either, every box it fills. */
export function prepare({ printed }, facts) {
  const result = run(facts);
  if (result.error) throw new Error(result.error);
  const codes = (level) => result.issues.filter((issue) => issue.level === level && issue.section !== "california").map((issue) => issue.code);
  const [stops, questions, boxes] = [codes("unsupported"), codes("fix"), {}];
  if (!stops.length && !questions.length) {
    for (const form of packetForms(result.federal)) {
      const { title, fields } = maps.forms[form.id];
      const [{ values, checks }, ...more] = layout(form, maps.forms[form.id], identity(printed), { businesses: [], ...facts });
      if (more.length) throw new Error(`${title} takes more than one copy, which this comparison does not read`);
      const filled = { ...values, ...Object.fromEntries(checks.map((box) => [box, "X"])) };
      boxes[title] = Object.fromEntries(Object.entries(filled).filter(([box]) => fields[box]));
    }
  }
  return { stops, questions, boxes, issues: result.issues };
}

/** One way of writing for both sides: words in capitals, numbers of people without dashes, empty as null. */
function plain(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") return value;
  return String(typeof value === "object" ? value.rows?.join(" ") ?? value.text : value).trim().toUpperCase().replace(/(?<=\d)-(?=\d)/g, "") || null;
}
const amount = (text) => (/^\(?-?[\d,]+\)?$/.test(text ?? "") ? Number(text.replace(/[(),]/g, "")) * (text.startsWith("(") ? -1 : 1) : text);

/**
 * Both sides, box by box and in both directions. An empty box and a written zero are the same amount,
 * so they are listed apart from the differences. Forms on one side only are listed by name.
 */
export function compare(printed, boxes) {
  const found = { same: 0, zeros: {}, different: {}, only_irs: Object.keys(printed).filter((title) => !boxes[title]), only_taxvault: Object.keys(boxes).filter((title) => !printed[title]) };
  for (const title of Object.keys(printed).filter((name) => boxes[name])) {
    for (const box of new Set([...Object.keys(printed[title]), ...Object.keys(boxes[title])])) {
      const irs = plain(printed[title][box]);
      const taxvault = typeof irs === "string" ? plain(boxes[title][box]) : amount(plain(boxes[title][box]));
      if (irs === taxvault) found.same += Number(typeof irs === "number");
      else if ((irs ?? 0) === (taxvault ?? 0)) (found.zeros[title] ??= []).push(box);
      else (found.different[title] ??= {})[box] = [irs, taxvault];
    }
  }
  return found;
}

/** The differences that are amounts, and not ticks or words. */
export const amounts = (different) => Object.entries(different).flatMap(([title, boxes]) => Object.entries(boxes).filter(([, pair]) => pair.some((value) => typeof value === "number")).map(([box, pair]) => [title, box, ...pair]));

/** agrees, differs, stops, asks when a question is still open, or prepared when the IRS prints no results to compare. */
export function outcome(entry, { stops, questions, boxes }) {
  if (stops.length) return "stops";
  if (questions.length) return "asks";
  if (!entry.prints_results) return "prepared";
  const { different, only_irs, only_taxvault } = compare(entry.printed, boxes);
  return amounts(different).length || only_irs.length || only_taxvault.length ? "differs" : "agrees";
}

const LABELS = { agrees: "Agrees", differs: "Differs", stops: "Stops", prepared: "Can be prepared" };

/** The table in docs/validation.md. */
export function table() {
  const rows = RETURNS.map(load).map(({ title, about, source, prints_results, result }) => `| [${title}](${source.url}) | ${about} | ${prints_results ? "Yes" : "No"} | ${LABELS[result.outcome]}. ${result.words} |`);
  return ["| Return | What is on it | The IRS prints results | TaxVault |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , id] = process.argv;
  if (!id) console.log(table());
  else {
    const entry = load(id);
    const list = versions(entry).map((facts) => prepare(entry, facts));
    const [{ stops, questions, boxes, issues }] = list;
    console.log(`${entry.title}, ${entry.person}. The first of ${list.length} versions ${outcome(entry, list[0])}.`);
    for (const issue of issues.filter(({ code }) => [...stops, ...questions].includes(code))) console.log(`  ${issue.title}. ${issue.detail}`);
    if (!stops.length && !questions.length) console.log(JSON.stringify(compare(entry.printed, boxes), null, 1));
  }
}
