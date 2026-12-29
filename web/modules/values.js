// Reading and showing amounts, dates and numbers. Nothing is guessed: text that cannot be
// read is refused with a message, and the box counts as blank until it is fixed.

export const TAX_YEAR = 2026;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LIMIT = 1_000_000_000;

/** `{ value, error }`. The value is plain text such as "-1234.56", or "" when blank. */
export function readMoney(text, { negative = false } = {}) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { value: "" };
  const closed = /^\(.*\)$/.test(trimmed);
  const bare = trimmed.replace(/[$\s()]/g, "").replace(/^[−–]/, "-");
  // Commas are welcome only where they separate thousands, so 1,23 is not read as 123.
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)?(\.\d{0,2})?$/.test(bare) || !/\d/.test(bare)) {
    return { value: "", error: "Enter an amount such as 1,234.56" };
  }
  let value = bare.replace(/,/g, "").replace(/\.$/, "").replace(/^(-?)\./, "$10.");
  value = value.replace(/^(-?)0+(?=\d)/, "$1");
  if (closed && !value.startsWith("-")) value = `-${value}`;
  if (Number(value) === 0) value = "0";
  if (value.startsWith("-") && !negative) return { value: "", error: "This box cannot be negative" };
  if (Math.abs(Number(value)) > LIMIT) return { value: "", error: "That is larger than TaxVault accepts" };
  return { value };
}

const group = (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "1234.5" becomes "1,234.50". */
export function showMoney(value) {
  if (value === undefined || value === null || value === "") return "";
  const [whole, cents] = String(value).replace("-", "").split(".");
  const sign = String(value).startsWith("-") ? "-" : "";
  return `${sign}${group(whole)}${cents === undefined ? "" : `.${cents.padEnd(2, "0")}`}`;
}

/** Whole dollars with a dollar sign, for sentences: "$1,234" or "-$1,234". */
export function dollars(value) {
  const [whole, cents = ""] = String(value ?? 0).replace("-", "").split(".");
  const shown = Number(cents) ? `${group(whole)}.${cents.padEnd(2, "0")}` : group(whole);
  return `${Number(value) < 0 ? "-" : ""}$${shown}`;
}

export const percent = (ratio, places = 1) => `${(Number(ratio) * 100).toFixed(places).replace(/\.0+$/, "")}%`;

/** Reads "6/15/1990", "06-15-1990", "06151990" or "1990-06-15". Stores "1990-06-15". */
export function readDate(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { value: "" };
  const error = "Enter a date as month/day/year, such as 6/15/2026";
  const us = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(trimmed) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(trimmed);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const [year, month, day] = us ? [us[3], us[1], us[2]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (!year) return { value: "", error };
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const real = date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  if (!real || Number(year) < 1900) return { value: "", error };
  return { value: `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` };
}

/** "1990-06-15" becomes "06/15/1990". Other text, such as "various", stays as it is. */
export function showDate(value) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  return parts ? `${parts[2]}/${parts[3]}/${parts[1]}` : (value ?? "");
}

export function readCount(text, max) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { value: null };
  if (!/^\d+$/.test(trimmed)) return { value: null, error: "Enter a whole number" };
  if (Number(trimmed) > max) return { value: null, error: `The most this can be is ${max}` };
  return { value: Number(trimmed) };
}

/** Adds amounts exactly, in cents. */
export function addMoney(values) {
  let cents = 0n;
  for (const value of values) {
    const [whole, fraction = ""] = String(value || "0").replace("-", "").split(".");
    const size = BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
    cents += String(value).startsWith("-") ? -size : size;
  }
  const size = cents < 0n ? -cents : cents;
  const rest = size % 100n;
  return `${cents < 0n ? "-" : ""}${size / 100n}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

/** A short fingerprint, used to notice when something already checked has changed. */
export function fingerprint(value) {
  const text = JSON.stringify(value);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(36);
}

/** "a, b and c" */
export const inWords = (items, last = "and") => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}` : items[0] ?? "");

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * What else has to move after entry `index` left the list at `path`. Numbers typed on the last page
 * and entries that point to a dependent go by the place in the list.
 */
export function afterRemoval(facts, identity, path, index) {
  const without = (list) => (list ?? []).filter((_, at) => at !== index);
  if (path === "care.providers") return { facts, identity: { ...identity, care_providers: without(identity.care_providers) } };
  if (path !== "dependents") return { facts, identity };
  const follow = (entry) => {
    if (typeof entry.dependent !== "number" || entry.dependent < index) return entry;
    const { dependent, ...rest } = entry;
    return dependent === index ? rest : { ...rest, dependent: dependent - 1 };
  };
  const next = { ...facts };
  if (facts.education) next.education = facts.education.map(follow);
  if (facts.care?.people) next.care = { ...facts.care, people: facts.care.people.map(follow) };
  return { facts: next, identity: { ...identity, dependents: without(identity.dependents) } };
}

/** The same for what is kept by path, such as text typed into the box "w2.1.box1". */
export function keysAfterRemoval(kept, path, index) {
  const out = {};
  for (const [key, value] of Object.entries(kept ?? {})) {
    const [, place, rest] = (key.startsWith(`${path}.`) && /^(\d+)(.*)$/.exec(key.slice(path.length + 1))) || [];
    if (place === undefined || Number(place) < index) out[key] = value;
    else if (Number(place) > index) out[`${path}.${Number(place) - 1}${rest}`] = value;
  }
  return out;
}
