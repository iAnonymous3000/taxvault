// Writes a computed return into the official IRS PDFs. Runs in the browser and in Node.
// Social Security and bank numbers arrive in `identity`, straight from the last screen, and
// are never stored.

import { demo } from "./demo.js";
import { providerNumber, shownAddress } from "./filing.js";

/** Across every page of a copy that is not for filing. The demo makes no other copies. */
export const MARK = "REVIEW COPY, DO NOT FILE";

/** Lines where the form asks for a written zero, or the two amounts above cancel out. Others stay blank. */
const SHOW_ZERO = {
  f1040: ["1z", "9", "11a", "11b", "15", "18", "22", "24a", "24c", "25d", "33"],
  f1040nr: ["1z", "9", "11a", "11b", "15", "18", "22", "24a", "24c", "25d", "33"],
  f1040s1a: ["15", "27", "36", "41"],
  f1040s8: ["10", "14", "20", "25"],
  f1040s3a: ["3", "5", "6", "8"],
  f1040sc: ["31"],
  f1040sd: ["7", "15", "16"],
  f1040sse: ["9", "10"],
  f1040sa: ["4"],
  f1040nrn: ["18"],
  f2441: ["6", "9b", "20", "22", "25", "26"],
  f8863: ["15", "18"],
  f8880: ["5a", "5b"],
  f8889: ["5", "12", "16"],
  f8959: ["6", "16", "17", "22"],
  f8960: ["4c"],
  f8962: ["24", "25", "26"],
  f8995: ["4", "8", "13", "15", "18", "19"],
  f6251: ["5", "6", "7", "9", "11", "21", "29"],
};

/** Boxes that need a written zero when the box beside them has an amount, such as a full rollover. */
const ZERO_BESIDE = { f1040: { "4b": "4a", "5b": "5a", "6b": "6a", "32b": "32a" }, f1040nr: { "32b": "32a" } };

/** Lines whose value is already printed on the form. */
const PREPRINTED = { f1040sse: ["7"] };

/** Rows that fit on one copy of a form. */
const SALES_PER_PAGE = 11;
const INTEREST_ROWS = 14;
const DIVIDEND_ROWS = 15;
const NEC_ROWS = 5;
const CARE_COLUMNS = 3;

/** IRS forms print basic Latin letters only. Accents are dropped, as on Social Security cards. */
export function plainText(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[ßẞ]/g, "ss")
    .replace(/[øØ]/g, (c) => (c === "ø" ? "o" : "O"))
    .replace(/[łŁ]/g, (c) => (c === "ł" ? "l" : "L"))
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "AE"))
    .replace(/[œŒ]/g, (c) => (c === "œ" ? "oe" : "OE"))
    .replace(/[ðÐ]/g, (c) => (c === "ð" ? "d" : "D"))
    .replace(/[þÞ]/g, (c) => (c === "þ" ? "th" : "Th"))
    .replace(/ı/g, "i")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7e\n]/g, "?");
}

/** Everything typed that would print as a question mark, such as a name in another script. */
export function unprintable(value) {
  if (typeof value === "string") return plainText(value).includes("?") && !value.includes("?") ? [value] : [];
  return value && typeof value === "object" ? [...new Set(Object.values(value).flatMap(unprintable))] : [];
}

/** Whole dollars with commas. Cents only where the form keeps them. */
export function amount(value, { cents = false, positive = false } = {}) {
  let text = String(value);
  const negative = text.startsWith("-");
  text = text.replace("-", "");
  const [whole, fraction = ""] = text.split(".");
  const shown = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (cents ? `.${fraction.padEnd(2, "0").slice(0, 2)}` : "");
  return negative && !positive ? `(${shown})` : shown;
}

const digits = (value) => String(value ?? "").replace(/\D/g, "");
const dashedSsn = (value) => digits(value).replace(/^(\d{3})(\d{2})(\d{4})$/, "$1-$2-$3");
const isZero = (value) => Number(value) === 0;

/** A dependent's number, or the word the IRS wants for a child who was born and died in the year. */
function dependentNumber(facts, identity, index) {
  return facts.dependents?.[index]?.number_kind === "died" ? "Died" : dashedSsn(identity.dependents?.[index]);
}

/** A long text on the two rows the form has for it. */
function twoRows(text, room) {
  if (text.length <= room) return [text, ""];
  const cut = text.lastIndexOf(" ", Math.max(room, Math.ceil(text.length / 2) + 4));
  return cut > 0 ? [text.slice(0, cut), text.slice(cut + 1)] : [text, ""];
}

/** Countries on line 7b. It starts short, behind the question, and goes on along a longer second line. */
function countryRows(text) {
  if (text.length <= 48) return [text, ""];
  const room = Math.max(48, Math.ceil(text.length * 0.39));
  const comma = text.lastIndexOf(", ", room);
  const cut = comma > 0 ? comma + 1 : text.lastIndexOf(" ", room);
  return cut > 0 ? [text.slice(0, cut), text.slice(cut + 1)] : [text, ""];
}

/** Form lines as a lookup, plus helpers for table rows. */
function view(form) {
  const lines = new Map(form.lines.map((line) => [line.id, line]));
  return {
    id: form.id,
    copy: form.copy,
    lines,
    get: (id) => lines.get(id)?.value,
    text: (id) => String(lines.get(id)?.value ?? ""),
    rows(prefix) {
      let count = 0;
      while ([...lines.keys()].some((id) => id.startsWith(`${prefix}.${count}.`))) count += 1;
      return count;
    },
  };
}

/** Text for one line, or null to leave the box empty. */
function printed(v, line, closed) {
  switch (line.kind) {
    case "money":
      if (isZero(line.value) && !SHOW_ZERO[v.id]?.includes(line.id) && isZero(v.get(ZERO_BESIDE[v.id]?.[line.id]) ?? 0)) return null;
      return amount(line.value, { positive: closed });
    case "count":
      return isZero(line.value) ? null : String(line.value);
    case "text":
      return line.value === "" ? null : plainText(line.value);
    default:
      return null;
  }
}

/**
 * Turns one engine form into the pages to fill: `[{ values, checks, keep }]`, where `keep`
 * lists the page numbers (from 0) of the official PDF that go in the packet.
 */
export function layout(form, map, identity, facts) {
  const v = view(form);
  const closed = new Set(map.parentheses);
  const values = {};
  const checks = [];
  const joint = facts.filing.status === "married_joint";
  const you = plainText(`${facts.you.first_name} ${facts.you.last_name}`.trim());
  const spouse = plainText(`${facts.spouse?.first_name ?? ""} ${facts.spouse?.last_name ?? ""}`.trim());
  const both = joint ? `${you} & ${spouse}` : you;
  const ssn = dashedSsn(identity.ssn);
  const owner = form.copy === "Your spouse" ? "spouse" : "you";
  // These forms end with instruction pages that do not go to the IRS.
  const all = [...Array(["f1040sei", "f8880", "f8843"].includes(form.id) ? 1 : map.pages).keys()];

  for (const line of form.lines) {
    if (line.kind === "check") {
      if (line.value) checks.push(line.id);
    } else {
      const text = printed(v, line, closed.has(line.id));
      if (text !== null) values[line.id] = text;
    }
  }
  values.name = both;
  values.ssn = ssn;
  const copies = [{ values, checks, keep: all }];

  switch (form.id) {
    case "f1040":
    case "f1040nr": {
      Object.assign(values, {
        first_name: plainText(withInitial(facts.you.first_name)),
        last_name: plainText(facts.you.last_name),
        ssn: digits(identity.ssn),
        street: plainText(identity.street),
        apartment: plainText(identity.apartment),
        city: plainText(identity.city),
        state: plainText(identity.state).toUpperCase(),
        zip: plainText(identity.zip),
        foreign_country: plainText(identity.foreign_country),
        foreign_province: plainText(identity.foreign_province),
        foreign_postal: plainText(identity.foreign_postal),
        occupation: plainText(identity.occupation),
        phone: plainText(identity.phone),
        email: plainText(identity.email),
        ip_pin: digits(identity.ip_pin),
      });
      checks.push("designee_no");
      if (joint) {
        Object.assign(values, {
          spouse_ssn: digits(identity.spouse_ssn),
          spouse_occupation: plainText(identity.spouse_occupation),
          spouse_ip_pin: digits(identity.spouse_ip_pin),
        });
      } else if (facts.filing.status === "married_separate" && form.id === "f1040") {
        values.spouse_ssn = /^nra$/i.test(String(identity.spouse_ssn ?? "").trim()) ? "NRA" : digits(identity.spouse_ssn);
      }
      // A gain and a loss that cancel out still have to show on line 7a.
      if (form.id === "f1040" && facts.sales?.length && !values["7a"]) values["7a"] = "0";
      const refund = Number(v.get("35a") ?? 0) > 0;
      if (refund && identity.routing && identity.account) {
        values.routing = digits(identity.routing);
        values.account = plainText(identity.account).replace(/\s/g, "");
        checks.push(identity.account_type === "savings" ? "savings" : "checking");
      }
      for (let row = 0; v.lines.has(`dep.${row}.index`); row += 1) {
        const index = v.text(`dep.${row}.index`);
        delete values[`dep.${row}.index`];
        if (index !== "") values[`dep.${row}.ssn`] = dependentNumber(facts, identity, Number(index)).replace(/-/g, "");
      }
      // Publication 519 wants these words to the left of the amount.
      if (v.get("12a_india")) values.india = { beside: "12a", text: "Standard Deduction Allowed Under U.S.-India Income Tax Treaty" };
      break;
    }
    case "f1040s1a": {
      // Tips the employer never saw go on Form 4137, which TaxVault does not prepare.
      for (let row = 0; row < v.rows("4"); row += 1) Object.assign(values, { [`4.${row}.unreported`]: "0", [`4.${row}.larger`]: values[`4.${row}.amount`] });
      for (let row = 0; row < v.rows("28"); row += 1) checks.push(`28.${row}.new`, `28.${row}.us`);
      return splitSchedule1A(v, copies[0]);
    }
    case "f1040sb":
      if (values["7b"]) [values["7b"], values["7b_more"]] = countryRows(values["7b"]);
      return splitScheduleB(v, copies[0]);
    case "f8949":
      return splitSales(v, copies[0], all);
    case "f1040sc": {
      values.name = form.spouse ? spouse : you;
      values.ssn = dashedSsn(form.spouse ? identity.spouse_ssn : identity.ssn);
      values.D = digits(values.D);
      const [year, month, day] = v.text("43").split("-");
      if (day) Object.assign(values, { "43_month": month, "43_day": day, "43_year": year });
      delete values["43"];
      break;
    }
    case "f1040sse":
    case "f5329":
    case "f8889":
      // Form 8889 takes the names on the return, with the number of the person who owns the HSA.
      if (form.id !== "f8889") values.name = owner === "spouse" ? spouse : you;
      values.ssn = dashedSsn(owner === "spouse" ? identity.spouse_ssn : identity.ssn);
      break;
    case "f2441": {
      if (v.get("8")) values["8"] = String(Math.round(Number(v.get("8")) * 100)).padStart(2, "0");
      const pages = [];
      for (let i = 0; v.lines.has(`1a.${i}`); i += 1) {
        const part = (id) => plainText(v.text(`1b.${i}.${id}`));
        const number = providerNumber(identity.care_providers?.[Number(v.text(`1a.${i}.index`))]);
        if (number === "See Attached Statement") pages.push(["Form 2441, line 1c", [`I asked ${values[`1a.${i}`]} for a taxpayer number and did not get one.`]]);
        if (i >= CARE_COLUMNS) {
          pages.push(["Form 2441, line 1, more care providers", [`${values[`1a.${i}`]}, ${part("street")}, ${part("city")}, ${part("state")} ${part("zip")}`, `Identifying number: ${number}`, "Household employee: no", `Amount paid: ${amount(v.get(`1e.${i}`))}`]]);
          for (const line of ["1a", "1e"]) delete values[`${line}.${i}`];
          continue;
        }
        if (values[`1a.${i}`]) values[`1a.${i}`] = { rows: twoRows(values[`1a.${i}`], 28) };
        // One tall box with six printed rows: two for the street, then apartment, city, state, ZIP.
        if (part("street")) values[`1b.${i}`] = { rows: [...twoRows(part("street"), 30), "", part("city"), part("state"), part("zip")] };
        // The box takes nine digits, so the words are drawn into it.
        values[`1c.${i}`] = number === "See Attached Statement" ? { rows: ["See Attached Statement"] } : number;
      }
      for (let i = 0; v.lines.has(`2a.${i}`); i += 1) {
        const index = Number(v.text(`2a.${i}.index`));
        const person = facts.dependents[index];
        if (i >= CARE_COLUMNS) {
          pages.push(["Form 2441, line 2, more qualifying persons", [plainText(`${person.first_name} ${person.last_name}`), `Social Security number: ${dependentNumber(facts, identity, index)}`, `Over age 12 and disabled: ${checks.includes(`2c.${i}`) ? "yes" : "no"}`, `Qualified expenses: ${amount(v.get(`2d.${i}`))}`]]);
          delete values[`2d.${i}`];
          continue;
        }
        values[`2a.${i}.first`] = plainText(person.first_name);
        values[`2a.${i}.last`] = plainText(person.last_name);
        values[`2b.${i}`] = dependentNumber(facts, identity, index);
        // Someone without costs still counts for the limit, and is listed with a zero.
        values[`2d.${i}`] ??= "0";
      }
      copies[0].checks = checks.filter((id) => !/^(1d|2c)\.([3-9]|\d\d)/.test(id));
      copies[0].pages = pages;
      break;
    }
    case "f1040s1":
      if (values["8z_note"]) values["8z_note"] = { rows: twoRows(values["8z_note"], 70) };
      break;
    case "f1040sei":
      for (let i = 0; i < 3; i += 1) {
        const name = `${v.text(`1.${i}.first`)} ${v.text(`1.${i}.last`)}`.trim();
        if (!name) continue;
        values[`1.${i}.name`] = plainText(name);
        values[`2.${i}`] = dependentNumber(facts, identity, Number(v.text(`1.${i}.index`)));
        [...v.text(`3.${i}`)].forEach((digit, place) => (values[`3.${i}.${place}`] = digit));
        delete values[`3.${i}`];
      }
      break;
    case "f1040s8":
      if (Number(v.get("12")) > 0) checks.push("12_yes");
      else checks.push("12_no");
      if (v.get("16b")) {
        values["16b_count"] = String(v.get("4"));
        if (v.lines.has("19")) checks.push(Number(v.get("19")) > 0 ? "19_yes" : "19_no");
        // The question names the most that three children can bring.
        if (v.lines.has("20")) checks.push(Number(v.get("4")) >= 3 ? "20_yes" : "20_no");
      }
      break;
    case "f8863":
      return splitStudents(v, copies[0], identity, facts, both);
    case "f8880":
      if (v.get("9")) values["9"] = String(v.get("9")).replace(/^0?\./, "").slice(0, 1);
      break;
    case "f8995":
      for (let row = 0; row < v.rows("1"); row += 1) {
        // A sole owner without an employer number uses a Social Security number. The rows are in
        // the order of the businesses, because two spouses can use the same name for theirs.
        values[`1.${row}.b`] ||= dashedSsn(facts.businesses[row]?.owner === "spouse" ? identity.spouse_ssn : identity.ssn);
      }
      break;
    case "f8962":
      // The first name on the return, also for a couple.
      values.name = you;
      if (v.get("7")) values["7"] = Number(v.get("7")).toFixed(4);
      values["5"] = String(v.get("5"));
      break;
    case "f1040s3a":
      checks.push(Number(v.get("6")) > 0 ? "6_yes" : "6_no");
      break;
    case "f1040nrn":
      return splitNec(v, copies[0]);
    case "f8843": {
      const parts = withInitial(facts.you.first_name);
      Object.assign(values, {
        first_name: plainText(parts),
        last_name: plainText(facts.you.last_name),
        ssn: dashedSsn(identity.ssn),
        "3b": plainText(identity.passport),
      });
      for (const line of Object.keys(map.fields).filter((id) => /^(7|11)_20\d\d$/.test(id))) {
        // One-letter boxes: F-1 becomes F.
        if (values[line]) values[line] = values[line].slice(0, 1).toUpperCase();
      }
      break;
    }
    default:
  }
  return copies;
}

/** The form asks for a first name and middle initial in one box. */
function withInitial(name) {
  return String(name ?? "").trim();
}

/** More employers or cars than the tables hold go on extra copies, without totals. */
function splitSchedule1A(v, first) {
  const size = { 4: 5, 16: 5, 28: 2 };
  const pageOfTable = { 4: 0, 16: 1, 28: 2 };
  const count = Math.max(1, ...Object.keys(size).map((table) => Math.ceil(v.rows(table) / size[table])));
  const copies = Array.from({ length: count }, (_, copy) => ({ values: {}, checks: [], keep: copy ? [0] : first.keep }));
  const place = (id, put) => {
    const row = /^(4|16|28)\.(\d+)\.(\w+)$/.exec(id);
    if (!row) return put(copies[0], id);
    const copy = copies[Math.floor(Number(row[2]) / size[row[1]])];
    if (!copy.keep.includes(pageOfTable[row[1]])) copy.keep.push(pageOfTable[row[1]]);
    return put(copy, `${row[1]}.${Number(row[2]) % size[row[1]]}.${row[3]}`);
  };
  for (const [id, text] of Object.entries(first.values)) place(id, (copy, line) => { copy.values[line] = text; });
  for (const id of first.checks) place(id, (copy, line) => copy.checks.push(line));
  for (const copy of copies) Object.assign(copy.values, { name: first.values.name, ssn: first.values.ssn });
  return copies;
}

function splitScheduleB(v, first) {
  const interest = v.rows("1");
  const dividends = v.rows("5");
  const pages = Math.max(1, Math.ceil(interest / INTEREST_ROWS), Math.ceil(dividends / DIVIDEND_ROWS));
  return Array.from({ length: pages }, (_, page) => {
    const values = {};
    for (const [id, text] of Object.entries(first.values)) {
      const row = /^([15])\.(\d+)\.(name|amount)$/.exec(id);
      if (!row) {
        // Totals and answers belong on the last copy only.
        if (page === pages - 1 || id === "name" || id === "ssn") values[id] = text;
        continue;
      }
      const size = row[1] === "1" ? INTEREST_ROWS : DIVIDEND_ROWS;
      const index = Number(row[2]);
      if (Math.floor(index / size) === page) values[`${row[1]}.${index % size}.${row[3]}`] = text;
    }
    return { values, checks: page === pages - 1 ? first.checks : [], keep: [0] };
  });
}

function splitSales(v, first, all) {
  const letter = v.copy.replace("Box ", "");
  const part = "ABCGHI".includes(letter) ? 1 : 2;
  const count = v.rows("1");
  const pages = Math.ceil(count / SALES_PER_PAGE);
  return Array.from({ length: pages }, (_, page) => {
    const values = { [`p${part}.name`]: first.values.name, [`p${part}.ssn`]: first.values.ssn };
    const total = { d: 0n, e: 0n, g: 0n, h: 0n };
    for (let row = 0; row < SALES_PER_PAGE; row += 1) {
      const index = page * SALES_PER_PAGE + row;
      if (index >= count) break;
      for (const column of "abcdefgh") {
        const line = v.lines.get(`1.${index}.${column}`);
        if (!line) continue;
        values[`p${part}.${row}.${column}`] = line.kind === "money" ? amount(line.value, { cents: true }) : plainText(line.value);
        if (column in total) total[column] += toCents(line.value);
      }
    }
    // Each page carries its own totals, which add up on Schedule D.
    for (const [column, cents] of Object.entries(total)) {
      if (column !== "g" || cents !== 0n) values[`p${part}.2${column}`] = amount(fromCents(cents), { cents: true });
    }
    return { values, checks: [letter], keep: [all[part - 1]] };
  });
}

function toCents(value) {
  const [whole, fraction = ""] = String(value).replace("-", "").split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2) || "0");
  return String(value).startsWith("-") ? -cents : cents;
}

function fromCents(cents) {
  const size = cents < 0n ? -cents : cents;
  return `${cents < 0n ? "-" : ""}${size / 100n}.${String(size % 100n).padStart(2, "0")}`;
}

function splitStudents(v, first, identity, facts, name) {
  const [a, b, c] = dashedSsn(identity.ssn).split("-");
  const page1 = { ...first.values, ssn_a: a ?? "", ssn_b: b ?? "", ssn_c: c ?? "" };
  delete page1.ssn;
  // Lines 20 to 31 belong to the students, on their own copies of page 2.
  for (const line of Object.keys(page1)) if (/^(2\d|3[01])[a-z]?\d?\.\d/.test(line)) delete page1[line];
  for (const line of ["6", "17"]) {
    // The decimal point is printed, with a box on each side.
    if (v.get(line) !== undefined) [page1[`${line}_whole`], page1[line]] = Number(v.get(line)).toFixed(3).split(".");
  }
  const students = [];
  let count = 0;
  while (v.lines.has(`20.${count}`)) count += 1;
  for (let i = 0; i < count; i += 1) {
    const who = v.text(`20.${i}.index`);
    const number = { you: identity.ssn, spouse: identity.spouse_ssn }[who] ?? identity.dependents?.[Number(who)];
    const [x, y, z] = dashedSsn(number).split("-");
    const values = {
      "p2.name": name, "p2.ssn_a": a ?? "", "p2.ssn_b": b ?? "", "p2.ssn_c": c ?? "",
      20: plainText(v.text(`20.${i}`)), "21_a": x ?? "", "21_b": y ?? "", "21_c": z ?? "",
    };
    for (const school of ["22a", "22b"]) {
      Object.assign(values, { [school]: plainText(v.text(`${school}.${i}.name`)), [`${school}1`]: plainText(v.text(`${school}.${i}.address`)) });
      [...digits(v.text(`${school}.${i}.ein`))].forEach((digit, place) => (values[`${school}4.${place}`] = digit));
    }
    for (const line of ["27", "28", "29", "30", "31"]) {
      const amountLine = v.get(`${line}.${i}`);
      // Line 28 asks for a written zero when line 27 is $2,000 or less.
      if (amountLine !== undefined && (!isZero(amountLine) || (line === "28" && !isZero(v.get(`27.${i}`))))) values[line] = amount(amountLine);
    }
    const checks = [];
    for (const id of first.checks) {
      const match = /^(22[ab][23]|23|24|25|26)\.(\d+)_(yes|no)$/.exec(id);
      if (match && Number(match[2]) === i) checks.push(`${match[1]}_${match[3]}`);
    }
    students.push({ values, checks, keep: [1] });
  }
  return [{ values: page1, checks: first.checks.filter((id) => id === "7_box"), keep: [0] }, ...students];
}

function splitNec(v, first) {
  // Line 13 has one box per rate. The engine's own total across rates has no box.
  delete first.values["13"];
  const count = v.rows("16");
  const pages = Math.max(1, Math.ceil(count / NEC_ROWS));
  return Array.from({ length: pages }, (_, page) => {
    const values = {};
    for (const [id, text] of Object.entries(first.values)) {
      const row = /^16\.(\d+)\.(\w)$/.exec(id);
      if (!row) {
        if (page === 0 || id === "name" || id === "ssn") values[id] = text;
      } else if (Math.floor(Number(row[1]) / NEC_ROWS) === page) {
        values[`16.${Number(row[1]) % NEC_ROWS}.${row[2]}`] = text;
      }
    }
    return { values, checks: [], keep: [0] };
  });
}

/** Forms in the packet, in the order the IRS wants them attached. */
export function packetForms(federal) {
  const rank = (form) => {
    const [, number, letter] = /^(\d+)([A-Z]?)$/.exec(form.sequence) ?? [0, "999", ""];
    return Number(number) * 100 + (letter ? letter.charCodeAt(0) : 0);
  };
  return federal.forms
    .map((form, index) => ({ form, index }))
    .filter(({ form }) => form.attach)
    .sort((a, b) => rank(a.form) - rank(b.form) || a.index - b.index)
    .map(({ form }) => form);
}

/** Words for tables that can run past the printed rows. */
const TABLES = {
  dep: "Dependents",
  G: "Item G, dates you entered and left the United States",
  L: "Item L, income exempt under a treaty",
  1: "Line 1",
};

/** Puts text and check marks into one copy of an official form. */
async function fill(pdf, bytes, map, copy, note) {
  const document = await pdf.PDFDocument.load(bytes);
  const font = await document.embedFont(pdf.StandardFonts.Helvetica);
  const fields = document.getForm();
  const drawings = [];
  for (const [line, text] of Object.entries(copy.values)) {
    const name = map.fields[line] ?? map.fields[text?.beside];
    if (!text) continue;
    if (!name) {
      note(line, text);
      continue;
    }
    const field = fields.getTextField(name);
    const { x, y, width, height } = field.acroField.getWidgets()[0].getRectangle();
    if (text.beside) {
      const size = 6.5;
      drawings.push({ page: pageOf(document, field), x: x - font.widthOfTextAtSize(text.text, size) - 30, top: y + height, row: height, width: 400, size, rows: [text.text], cover: true });
      continue;
    }
    if (text.rows) {
      for (const row of text.rows) if (tooLong(row, font, width - 4)) note(line, row, tooLong(row, font, width - 4));
      drawings.push({ page: pageOf(document, field), x: x + 2, top: y + height, row: height / text.rows.length, width: width - 4, rows: text.rows });
      continue;
    }
    const multiline = field.isMultiline();
    const limit = field.getMaxLength() ?? (multiline ? tooTall(text, font, width - 4, height - 2) : tooLong(text, font, width - 4));
    if (limit !== undefined && text.length > limit) note(line, text, limit);
    const shown = limit === undefined ? text : text.slice(0, limit);
    field.setText(shown);
    if (multiline) field.setFontSize(rowsSize(shown, font, width - 4, height - 2));
    else fit(field, text, font);
  }
  for (const line of copy.checks) {
    const name = map.fields[line];
    if (name) fields.getCheckBox(name).check();
    else note(line, "check");
  }
  fields.updateFieldAppearances(font);
  fields.flatten();
  for (const { page, x, top, row, width, rows, size: largest = 9, cover } of drawings) {
    rows.forEach((text, index) => {
      if (!text) return;
      let size = largest;
      while (size > SMALLEST && font.widthOfTextAtSize(text, size) > width) size -= 0.25;
      const shown = text.slice(0, tooLong(text, font, width));
      const y = top - row * (index + 1) + 3;
      // The form prints dots where these words go.
      if (cover) page.drawRectangle({ x: x - 2, y: y - 1.5, width: font.widthOfTextAtSize(shown, size) + 4, height: size + 1, color: pdf.rgb(1, 1, 1) });
      page.drawText(shown, { x, y, size, font, color: pdf.rgb(0, 0, 0.5) });
    });
  }
  return document;
}

const SMALLEST = 5;

/** How many characters fit in a box at the smallest size, or undefined when all of them do. */
function tooLong(text, font, width) {
  if (font.widthOfTextAtSize(text, SMALLEST) <= width) return undefined;
  let count = text.length;
  while (count > 0 && font.widthOfTextAtSize(text.slice(0, count), SMALLEST) > width) count -= 1;
  return count;
}

/** Whether a text fits in a box, in at most so many rows. The PDF library breaks and spaces them like this. */
function rowsFit(text, font, size, width, height, most = Infinity) {
  let rows = 0;
  for (const paragraph of text.split("\n")) {
    rows += 1;
    let used = 0;
    for (const word of paragraph.match(/\S+ ?/g) ?? []) {
      if (font.widthOfTextAtSize(word.trimEnd(), size) > width) return false;
      const wide = font.widthOfTextAtSize(word, size);
      if (used && used + wide > width) {
        rows += 1;
        used = 0;
      }
      used += wide;
    }
  }
  return rows <= most && rows * font.heightAtSize(size) * 1.2 <= height;
}

/** The largest size at which all rows fit. Two rows come first, because many boxes have a line printed in the middle. */
function rowsSize(text, font, width, height) {
  for (const [most, least] of [[2, 6], [Infinity, SMALLEST]]) {
    for (let size = 8; size >= least; size -= 0.25) if (rowsFit(text, font, size, width, height, most)) return size;
  }
  return SMALLEST;
}

/** The same as `tooLong` for a box with several rows. */
function tooTall(text, font, width, height) {
  if (rowsFit(text, font, SMALLEST, width, height)) return undefined;
  let count = text.length;
  while (count > 0 && !rowsFit(text.slice(0, count), font, SMALLEST, width, height)) count -= 1;
  return count;
}

function pageOf(document, field) {
  const target = field.acroField.getWidgets()[0].P();
  return document.getPages().find((page) => page.ref === target) ?? document.getPage(0);
}

/**
 * Builds the packet.
 *
 * @param {object} input
 * @param {object} input.pdf the pdf-lib module
 * @param {object} input.maps contents of forms/2026/maps.json
 * @param {(file: string) => Promise<ArrayBuffer>} input.load reads one official PDF
 * @param {object} input.evaluation engine result
 * @param {object} input.facts the return that was evaluated
 * @param {object} input.identity numbers and address from the last screen
 * @param {string} [input.mark] text printed across every page of a review copy
 * @param {string} [input.only] build one form by itself, such as Form 8843
 */
export async function buildPacket({ pdf, maps, load, evaluation, facts, identity: typed, mark: asked, only }) {
  const mark = demo ? MARK : asked;
  const identity = shownAddress(typed);
  const packet = await pdf.PDFDocument.create();
  const cache = new Map();
  const contents = [];
  const problems = new Set();
  const extra = new Map();
  const forms = only ? evaluation.federal.forms.filter((form) => form.id === only) : packetForms(evaluation.federal);
  for (const form of forms) {
    const map = maps.forms[form.id];
    if (!map) {
      problems.add(`${form.name} has no official PDF in this build.`);
      continue;
    }
    if (!cache.has(form.id)) cache.set(form.id, await load(`${form.id}.pdf`));
    const start = packet.getPageCount();
    for (const copy of layout(form, map, identity, facts)) {
      if (only === "f8843") {
        Object.assign(copy.values, addresses(identity));
        // The signature is on the second page. With a return, that page stays out.
        copy.keep = [0, 1];
      }
      const document = await fill(pdf, cache.get(form.id), map, copy, (line, text, limit) => {
        const cell = /^(dep|[A-Z]|\d+)\.(\d+)\.(\w+)$/.exec(line);
        if (limit) {
          problems.add(`${form.name}, line ${line}: only ${limit} characters fit, so the end was cut off.`);
        } else if (cell && map.fields[`${cell[1]}.0.${cell[3]}`]) {
          const key = `${form.name}: ${TABLES[cell[1]] ?? `Line ${cell[1]}`}`;
          if (!extra.has(key)) extra.set(key, new Map());
          const rows = extra.get(key);
          if (!rows.has(cell[2])) rows.set(cell[2], []);
          rows.get(cell[2]).push(`${rowLabel(form, line)}: ${text === "check" ? "yes" : cell[3] === "ssn" && digits(text) ? dashedSsn(text) : text}`);
        } else if (!IGNORED.test(line) && !PREPRINTED[form.id]?.includes(line)) {
          problems.add(`${form.name}, line ${line} has no box on the form.`);
        }
      });
      if (mark) await stamp(pdf, document, mark);
      for (const page of await packet.copyPages(document, copy.keep)) packet.addPage(page);
      for (const [title, cells] of copy.pages ?? []) {
        if (!extra.has(title)) extra.set(title, new Map());
        extra.get(title).set(String(extra.get(title).size), cells);
      }
    }
    contents.push({ id: form.id, name: form.name, title: form.title, copy: form.copy, status: map.status, from: start + 1, to: packet.getPageCount() });
  }
  const written = only ? [] : evaluation.federal.statements;
  if (extra.size || written.length) {
    const start = packet.getPageCount();
    await statement(pdf, packet, extra, written, facts, identity, evaluation.federal.main_form, mark);
    contents.push({ id: "statement", name: "Statement", title: "What the instructions ask for on a separate page", status: "final", from: start + 1, to: packet.getPageCount() });
  }
  packet.setTitle(mark ? "2026 tax return, review copy" : "2026 tax return");
  packet.setCreator("TaxVault");
  packet.setProducer("TaxVault");
  return { bytes: await packet.save(), pages: packet.getPageCount(), contents, problems: [...problems] };
}

/** What goes in the boxes of Form 1040-V. A check can be for less than the balance. */
export function voucher(federal, facts, identity, paying = federal.summary.owed) {
  const joint = facts.filing.status === "married_joint";
  const values = {
    ssn: dashedSsn(identity.ssn),
    spouse_ssn: joint ? dashedSsn(identity.spouse_ssn) : "",
    amount: amount(paying, { cents: !Number.isInteger(Number(paying)) }),
    first_name: plainText(facts.you.first_name),
    last_name: plainText(facts.you.last_name),
    spouse_first_name: joint ? plainText(facts.spouse?.first_name) : "",
    spouse_last_name: joint ? plainText(facts.spouse?.last_name) : "",
  };
  for (const key of ["street", "apartment", "city", "state", "zip", "foreign_country", "foreign_province", "foreign_postal"]) {
    values[key] = plainText(identity[key]);
  }
  return values;
}

/** Form 1040-V, for people who pay by check. */
export async function buildVoucher({ pdf, maps, load, evaluation, facts, identity, paying }) {
  const values = voucher(evaluation.federal, facts, shownAddress(identity), paying);
  const document = await fill(pdf, await load("f1040v.pdf"), maps.forms.f1040v, { values, checks: [] }, () => {});
  if (demo) await stamp(pdf, document, MARK);
  document.setTitle("2026 Form 1040-V");
  return document.save();
}

/** Form 8843 asks for both addresses when it is sent by itself. */
export function addresses(identity) {
  // Someone who has left has no U.S. address any more.
  if (identity.abroad) return { home_address: plainText(identity.home_address) };
  const us = [
    [identity.street, identity.apartment].filter(Boolean).join(" "),
    [identity.city, [identity.state, identity.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
  ];
  return { us_address: plainText(us.filter(Boolean).join("\n")), home_address: plainText(identity.home_address) };
}

const rowLabel = (form, line) =>
  form.lines.find((entry) => entry.id === line)?.label ?? { ssn: "Social Security number", larger: "Larger amount" }[line.split(".").pop()] ?? line;

/** A plain page for rows beyond the printed table, and for the words that some rules ask for. */
async function statement(pdf, packet, tables, written, facts, identity, mainForm, mark) {
  const document = await pdf.PDFDocument.create();
  const font = await document.embedFont(pdf.StandardFonts.Helvetica);
  const bold = await document.embedFont(pdf.StandardFonts.HelveticaBold);
  let page;
  let y = 0;
  const write = (text, face, size, indent = 0) => {
    for (const row of wrap(text, face, size, 504 - indent)) {
      if (y < 60) {
        page = document.addPage([612, 792]);
        y = 740;
      }
      page.drawText(row, { x: 54 + indent, y, size, font: face });
      y -= size * 1.45;
    }
  };
  write(`Statement attached to 2026 Form ${mainForm === "f1040nr" ? "1040-NR" : "1040"}`, bold, 14);
  write(`${plainText(`${facts.you.first_name} ${facts.you.last_name}`.trim())}    ${dashedSsn(identity.ssn)}`, font, 10);
  const { us_address: address } = addresses(identity);
  if (address) write(address.replaceAll("\n", ", "), font, 10);
  for (const [title, rows] of tables) {
    y -= 10;
    write(title, bold, 11);
    for (const [index, cells] of rows) write(`${Number(index) + 1}. ${cells.join(";  ")}`, font, 10, 12);
  }
  for (const { title, text } of written) {
    y -= 10;
    write(plainText(title), bold, 11);
    write(plainText(text), font, 10);
  }
  if (mark) await stamp(pdf, document, mark);
  for (const copied of await packet.copyPages(document, document.getPageIndices())) packet.addPage(copied);
}

function wrap(text, font, size, width) {
  const rows = [""];
  for (const word of text.split(" ")) {
    const next = rows.at(-1) ? `${rows.at(-1)} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && rows.at(-1)) rows.push(word);
    else rows[rows.length - 1] = next;
  }
  return rows;
}

/** Lines the engine keeps for its own explanations, without a box on the printed form. */
const IGNORED = /^(benefits_(yes|no)|1b\.\d\.(street|city|state|zip)|2a\.\d|1d\.\d_no|1\.\d\.(first|last)|13$|limit|5a_sales)|^fs_|\.index$|_note$|^12a_india$|^9b$|^C$|^B$|^name$|^ssn$/;

/** Shrinks long text until it fits its box. */
function fit(field, text, font) {
  const widget = field.acroField.getWidgets()[0];
  const { width, height } = widget.getRectangle();
  let size = Math.min(9.5, height - 2.5);
  while (size > 5 && font.widthOfTextAtSize(text, size) > width - 4) size -= 0.25;
  field.setFontSize(size);
}

async function stamp(pdf, document, mark) {
  const font = await document.embedFont(pdf.StandardFonts.HelveticaBold);
  for (const page of document.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.min(44, (Math.hypot(width, height) * 0.62) / font.widthOfTextAtSize(mark, 1));
    const angle = Math.atan2(height, width);
    const length = font.widthOfTextAtSize(mark, size);
    page.drawText(mark, {
      x: width / 2 - (Math.cos(angle) * length) / 2,
      y: height / 2 - (Math.sin(angle) * length) / 2,
      size,
      font,
      color: pdf.rgb(0.75, 0.1, 0.1),
      opacity: 0.22,
      rotate: pdf.degrees((angle * 180) / Math.PI),
    });
  }
}
