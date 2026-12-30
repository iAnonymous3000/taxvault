// Brings in a list of sales from a broker or exchange file. The person chooses what each
// column means and sees the totals first, so nothing is guessed.

import { html, useState } from "../vendor/ui.js";
import { get, say, set } from "./store.js";
import { addMoney, dollars, plural, readDate, readMoney, showDate } from "./values.js";

const MAX_ROWS = 5_000;
/** Some files start with a title or a few notes. The headings are looked for in this many rows. */
const TOP = 15;

/**
 * A small CSV reader: quotes, doubled quotes, line breaks inside quotes, and any of , ; tab. Blank
 * rows stay, so that the number of a row is the one a spreadsheet shows.
 */
export function readCsv(text) {
  const clean = text.replace(/^\ufeff/, "");
  const top = clean.split("\n", TOP).join("\n");
  const separator = [",", "\t", ";"].map((mark) => [top.split(mark).length, mark]).sort((a, b) => b[0] - a[0])[0][1];
  const rows = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === separator) { rows.at(-1).push(cell); cell = ""; }
    else if (c === "\n") { rows.at(-1).push(cell.replace(/\r$/, "")); cell = ""; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows.map((row) => row.map((value) => value.trim()));
}

/** Each column with the headings that fit, the best ones first, and whether it is needed. */
const COLUMNS = [
  ["description", "What was sold", [/desc/i, /asset|symbol|security|currency|coin|property/i], true],
  ["quantity", "How many", [/quantity|qty|shares|units/i], false],
  ["acquired", "Date acquired", [/acqui|open.*date|purchase.*date|bought|date.*(purch|acq)/i], true],
  ["sold", "Date sold", [/sold|sale.*date|dispos|close.*date|date.*(sold|sale|disp)/i], true],
  ["proceeds", "Proceeds", [/proceed/i, /sale.*(amount|price|value)|gross/i], true],
  ["basis", "Cost basis", [/basis/i, /cost|purchase.*(price|amount)/i], true],
  ["adjustment_code", "Adjustment code", [/adj.*code/i, /^(\(?f\)?\W*)?code/i], false],
  ["adjustment", "Adjustment amount", [/disallow/i, /adjust|wash/i], false],
];
/** Prices for one share, and columns that hold a yes or a no. */
const NOT_THESE = /\bper\b|unit (price|cost)|method|reported|\?\s*$/i;

/** First column whose heading fits. The person confirms or changes every one. */
export function suggest(headings) {
  const taken = new Set();
  return Object.fromEntries(COLUMNS.map(([key, , patterns]) => {
    const fits = (pattern) => headings.findIndex((heading, at) => !taken.has(at) && pattern.test(heading) && !NOT_THESE.test(heading));
    const index = patterns.map(fits).find((at) => at >= 0) ?? -1;
    if (index >= 0) taken.add(index);
    return [key, index];
  }));
}

/** The number of the row that looks most like headings, or the first one that is not blank. */
export function headingRow(rows) {
  const known = rows.slice(0, TOP).map((row) => Object.values(suggest(row)).filter((index) => index >= 0).length);
  const most = Math.max(...known);
  return most >= 3 ? known.indexOf(most) : Math.max(0, rows.findIndex((row) => row.some(Boolean)));
}

/** Count nonblank rows below the headings. Keep blank rows for the original row numbers. */
export function checkRows(rows, top) {
  let count = 0;
  for (let i = top + 1; i < rows.length; i += 1) {
    if (!rows[i].some(Boolean)) continue;
    count += 1;
    if (count > MAX_ROWS) return `This file has more than ${MAX_ROWS.toLocaleString("en-US")} nonblank rows below the headings. Split it by month, or ask your broker for totals.`;
  }
  return count ? "" : "This file has no rows. Export your sales as a CSV file.";
}

// Similar amounts or dates alone are weak evidence. A repeated trade is a question, never
// permission to discard a row. Cost missing and cost zero must stay different.
const key = (sale) => JSON.stringify([sale.description, sale.acquired, sale.sold,
  ...[sale.proceeds, sale.basis].map((value) => value === "" || value === null || value === undefined ? "" : Number(value))]);

/** Rounds extra decimals to cents, because exchanges export many places. */
function cents(text) {
  // A comma after the point is the way some countries write 1,234.56.
  if (/\..*,/.test(text)) return text;
  const bare = text.replace(/[$,\s]/g, "");
  const long = /^\(?(-?)(\d*)\.(\d{2})(\d)\d*\)?$/.exec(bare);
  if (!long) return text;
  const total = BigInt(long[2] || "0") * 100n + BigInt(long[3]) + (Number(long[4]) >= 5 ? 1n : 0n);
  const negative = long[1] || bare.startsWith("(");
  return `${negative ? "-" : ""}${total / 100n}.${String(total % 100n).padStart(2, "0")}`;
}

const day = (text) => {
  // Exchanges add a time after the date. The date is what the form needs.
  const plain = text.replace(/^((?:19|20)\d{2})(\d{2})(\d{2})$/, "$1-$2-$3").replace(/^(\d{4}-\d{2}-\d{2})[T ].*$/, "$1").replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})(\s.*)?$/, "$120$2").replace(/^(\d{1,2}\/\d{1,2}\/\d{4})\s.*$/, "$1");
  return /^(various|inherited)$/i.test(plain.trim()) ? { value: plain.trim().toLowerCase() } : readDate(plain);
};

/**
 * Turns the rows below the headings into sales. Problems name the row, and any problem stops the
 * import. A line with the totals of the file is left out.
 */
export function toSales(rows, columns, { kind, reporting, headings = [], first = 2 }) {
  const problems = [];
  const firstRow = new Map();
  const pairs = [];
  // Brokers write no code next to a loss that a wash sale disallows. The heading says what it is.
  const wash = !(columns.adjustment_code >= 0) && /wash|disallow/i.test(headings[columns.adjustment] ?? "");
  const isTotal = (row) => /^(grand |sub)?totals?\b/i.test(row.find(Boolean) ?? "") && !row[columns.sold];
  const sales = rows.flatMap((row, index) => {
    if (!row.some(Boolean) || isTotal(row)) return [];
    const cell = (key) => (columns[key] >= 0 ? (row[columns[key]] ?? "") : "");
    const fail = (what) => problems.push(`Row ${index + first}: ${what}`);
    const read = (key, reader, words) => {
      const result = reader(cell(key));
      if (result.error) fail(`${words} "${cell(key)}" cannot be read${reader === day ? " as month/day/year" : ""}`);
      return result.value;
    };
    const adjustment = read("adjustment", (text) => readMoney(cents(text), { negative: true }), "adjustment");
    const sale = {
      kind, reporting, summary: false, description: [cell("description") && cell("quantity"), cell("description")].filter(Boolean).join(" "),
      acquired: read("acquired", day, "date acquired"), sold: read("sold", day, "date sold"),
      proceeds: read("proceeds", (text) => readMoney(cents(text)), "proceeds"),
      basis: read("basis", (text) => readMoney(cents(text)), "cost basis"),
      adjustment_code: wash && Number(adjustment) ? "W" : cell("adjustment_code").toUpperCase(),
      adjustment: Number(adjustment) ? (wash ? adjustment.replace("-", "") : adjustment) : "",
    };
    if (!sale.description) fail("there is no description");
    if (!sale.sold) fail("there is no date sold");
    if (sale.sold && !sale.sold.startsWith("2026")) fail(`it was sold on ${showDate(sale.sold)}, not in 2026`);
    if (sale.proceeds === "") fail("there are no proceeds");
    const match = key(sale);
    if (firstRow.has(match)) pairs.push([firstRow.get(match), index + first]);
    else firstRow.set(match, index + first);
    return [sale];
  });
  return { sales, problems, pairs };
}

/** With the name of the month, so that a file with the day first shows. */
const inWords = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
const bought = (date) => ({ "": "without a date acquired", various: "bought on various dates", inherited: "inherited" })[date] ?? `bought on ${inWords(date)}`;

export function ImportSales({ done }) {
  const [file, setFile] = useState(null);
  const [columns, setColumns] = useState({});
  const [kind, setKind] = useState("");
  const [reporting, setReporting] = useState("");
  const [problem, setProblem] = useState("");
  const [checked, setChecked] = useState(false);
  const open = async (event) => {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!chosen) return;
    const rows = readCsv(await chosen.text());
    const top = headingRow(rows);
    const error = checkRows(rows, top);
    if (error) return setProblem(error);
    setChecked(false);
    setProblem("");
    setFile({ name: chosen.name, headings: rows[top], rows: rows.slice(top + 1), first: top + 2 });
    return setColumns(suggest(rows[top]));
  };
  if (!file) {
    return html`<div class="importer">
      <h2>Import from a file</h2>
      <p class="intro">Most brokers and exchanges can export a CSV of closed trades or a gain and loss report. The file is read here and is not kept. Each file can have up to ${MAX_ROWS.toLocaleString("en-US")} nonblank rows below the headings, including any totals.</p>
      <label class="button file"><input type="file" accept=".csv,text/csv,text/plain" onChange=${open} />Choose a CSV file</label>
      <button type="button" class="link quiet" onClick=${done}>Cancel</button>
      ${problem && html`<p class="error" role="alert">${problem}</p>`}
    </div>`;
  }
  const ready = COLUMNS.every(([key, , , needed]) => !needed || columns[key] >= 0) && kind && reporting;
  const { sales, problems, pairs = [] } = ready ? toSales(file.rows, columns, { ...file, kind, reporting }) : { sales: [], problems: [] };
  const blankBasis = sales.filter((sale) => sale.basis === "").length;
  const adjusted = addMoney(sales.map((sale) => sale.adjustment));
  const here = new Set((get("sales") ?? []).map(key));
  const again = sales.filter((sale) => here.has(key(sale))).length;
  const needsReview = again > 0 || pairs.length > 0;
  const canAdd = sales.length > 0 && problems.length === 0 && (!needsReview || checked);
  const choose = (label, value, change, options, span = 3) => html`<label class=${`box span-${span} alone`}><span class="label">${label}</span><select value=${value} class=${value === "" || value === -1 ? "empty" : ""} onChange=${(event) => { setChecked(false); change(event.currentTarget.value); }}>${options.map(([key, words]) => html`<option value=${key}>${words}</option>`)}</select></label>`;
  const finish = () => {
    if (!canAdd) return;
    set("sales", [...(get("sales") ?? []), ...sales]);
    say(`${plural(sales.length, "sale")} added.`);
    done();
  };
  return html`<div class="importer">
    <h2>${file.name}</h2>
    <p class="intro">Say what each column holds. TaxVault filled in the headings it recognized. Check them.</p>
    <div class="grid form">
      ${choose("These are", kind, setKind, [["", "Choose"], ["digital", "Digital assets"], ["security", "Stocks, funds or bonds"]], 6)}
      ${choose("What the broker sent, Form 1099-B or 1099-DA", reporting, setReporting, [["", "Choose"], ["basis_reported", "Cost reported to IRS"], ["basis_not_reported", "Cost not reported to IRS"], ["not_reported", "No form"]], 6)}
      ${COLUMNS.map(([key, label, , needed]) => choose(`${label}${needed ? "" : " (if any)"}`, columns[key], (value) => setColumns({ ...columns, [key]: Number(value) }), [[-1, needed ? "Choose" : "None"], ...file.headings.map((heading, index) => [index, heading || `Column ${index + 1}`])]))}
    </div>
    ${ready && problems.length > 0 && html`<div class="error-box" role="alert"><p>${plural(problems.length, "row")} cannot be used. Fix the file or the columns above.</p><ul>${problems.slice(0, 8).map((text) => html`<li>${text}</li>`)}</ul></div>`}
    ${ready && !problems.length && sales.length > 0 && html`<div class="totals">
      <p>The first one is ${sales[0].description}, ${bought(sales[0].acquired)} and sold on ${inWords(sales[0].sold)}. Compare it and these totals with your broker's before you add them.</p>
      <dl><dt>Sales</dt><dd>${sales.length}</dd><dt>Proceeds</dt><dd>${dollars(addMoney(sales.map((s) => s.proceeds)))}</dd><dt>Cost basis</dt><dd>${dollars(addMoney(sales.map((s) => s.basis)))}</dd>${Number(adjusted) !== 0 && html`<dt>Adjustments</dt><dd>${dollars(adjusted)}</dd>`}${blankBasis > 0 && html`<dt>Without a cost</dt><dd>${blankBasis}</dd>`}</dl>
      ${again > 0 && html`<p class="error" role="alert">${again === sales.length ? "These sales are" : again === 1 ? "One of these sales is" : `${again} of these sales are`} already on this page. Added again, they count twice.</p>`}
      ${pairs.length > 0 && html`<p class="error" role="alert">Possible repeats in this file. Compare rows ${pairs.slice(0, 4).map(([one, two]) => one + " and " + two).join(", ")}${pairs.length > 4 ? " and " + (pairs.length - 4) + " more pairs" : ""}. The description, dates, proceeds and cost match. Separate trades can look alike.</p>`}
      ${pairs.length > 4 && html`<details><summary>See all ${pairs.length} matching pairs</summary><p>${pairs.map(([one, two]) => one + " and " + two).join(", ")}</p></details>`}
      ${needsReview && html`<label class="option"><input type="checkbox" checked=${checked} onChange=${(event) => setChecked(event.currentTarget.checked)} /><span class="tick" aria-hidden="true"></span><span class="option-text">I checked the possible repeats and want to add every sale in this file<small>Otherwise, cancel and correct the file. Nothing has been added yet.</small></span></label>`}
      ${blankBasis > 0 && html`<p class="hint">Sales without a cost stay open until you enter one. TaxVault never uses zero for you.</p>`}
    </div>`}
    <p class="actions"><button type="button" class="button" disabled=${!canAdd} onClick=${finish}>Add ${ready ? plural(sales.length, "sale") : "these sales"}</button> <button type="button" class="link quiet" onClick=${done}>Cancel</button></p>
  </div>`;
}
