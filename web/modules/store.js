// The return being prepared, the engine's answer to it, and the numbers that are never saved.

import startEngine, { evaluate, rule_sources } from "../pkg/taxvault_wasm.js";
import { demo } from "./demo.js";
import { loadExample } from "./files.js";
import { allItems, entryOf, listsNow, questions, questionsOf } from "./questions.js";
import { screenFor } from "./sections.js";
import { afterRemoval, fingerprint, keysAfterRemoval, TAX_YEAR } from "./values.js";

const SESSION_KEY = `taxvault-${TAX_YEAR}`;

/**
 * `facts` goes to the engine. `app` holds what only the screens need: what the person marked, the
 * text that no box could read, the pages they have left at least once, what the lists said when
 * they confirmed them, and the reasons behind the papers that they removed from Your documents.
 */
const blank = () => ({ facts: { tax_year: TAX_YEAR }, app: { checked: {}, reviewed: {}, entered: {}, accepted: "", example: "", unread: {}, seen: {}, lists: {}, removed: [] } });

export const store = {
  facts: blank().facts,
  app: blank().app,
  /** What the engine said about `facts`, with the items that the screens add. */
  result: null,
  sources: null,
  maps: null,
  /** Changed since the last saved file. */
  unsaved: false,
  /** The browser refused to keep the tab copy, so a reload would lose the return. */
  tabCopy: true,
  notice: null,
  /** The questions on screen by path, and where each open item leads: `{ page, path, entry }`. */
  questions: new Map(),
  places: new Map(),
  /** The questions that keep the return open, by path. */
  asks: new Set(),
  /** The question that a link asked for. The question clears it when it gets there. */
  target: "",
};

/** Social Security, bank and similar numbers. Held in memory only, and never evaluated. */
export let identity = emptyIdentity();

function emptyIdentity() {
  return { dependents: [], care_providers: [], account_type: "checking" };
}

const listeners = new Set();
export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const announce = () => listeners.forEach((listener) => listener());

export async function start() {
  const maps = await fetch(new URL("../forms/2026/maps.json", import.meta.url));
  if (!maps.ok) throw new Error("The IRS form files are missing.");
  store.maps = await maps.json();
  await startEngine();
  store.sources = JSON.parse(rule_sources());
  try {
    // Other pages can share the address of the demo, so it does not even look.
    const kept = demo ? null : JSON.parse(sessionStorage.getItem(SESSION_KEY));
    if (kept?.facts?.tax_year === TAX_YEAR) adopt(kept, { unsaved: true });
  } catch {
    // Nothing usable was kept. Start blank.
  }
  recalculate();
}

function adopt(content, { unsaved }) {
  const before = { facts: store.facts, app: store.app };
  store.facts = content.facts;
  // A return that was typed in elsewhere has no list of pages seen. All of them count.
  store.app = { ...blank().app, seen: null, ...content.app };
  recalculate();
  if (store.result.error) {
    const reason = store.result.error;
    Object.assign(store, before);
    recalculate();
    throw new Error(reason);
  }
  store.unsaved = unsaved;
}

export const work = (facts) => JSON.parse(evaluate(JSON.stringify(facts)));

let engine = null;
function recalculate() {
  engine = work(store.facts);
  sort();
}

/** Adds what the screens notice to what the engine said, and finds the question behind each item. */
function sort() {
  const { facts, app } = store;
  store.places = new Map();
  store.asks = new Set();
  store.questions = new Map();
  store.result = engine;
  if (engine.error) return;
  const shown = questions(facts, engine);
  store.questions = shown;
  store.result = { ...engine, issues: allItems(facts, app, engine, shown, isPaperMarked) };
  for (const issue of store.result.issues) {
    const paths = questionsOf(issue, shown, facts);
    store.places.set(issue, { page: shown.get(paths[0])?.page ?? screenFor(issue.section, issue.code), path: paths[0] ?? "", entry: entryOf(issue, paths[0]) });
    if (issue.level === "fix") for (const path of paths) store.asks.add(path);
  }
}

/** The person can say that everything on a paper is entered, where TaxVault cannot tell. */
const paperMark = (index) => [store.facts.documents[index].form, store.facts.documents[index].from ?? ""];
export const markPaper = (index, on) => mark("entered", `documents.${index}`, paperMark(index), on);
export const isPaperMarked = (index) => isMarked("entered", `documents.${index}`, paperMark(index));

/** Asks for a question. The page it is on opens the right entry and puts the cursor there. */
export function seek(path) {
  store.target = path;
  announce();
}

/** Undo puts back the whole return as it was, so the offer ends with the next change. */
function endUndo() {
  if (store.notice?.run) store.notice = null;
}

function changed() {
  store.unsaved = true;
  endUndo();
  keepInTab();
  announce();
}

function keepInTab() {
  if (demo) return;
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(content()));
    store.tabCopy = true;
  } catch {
    store.tabCopy = false;
  }
}

export function get(path, from = store.facts) {
  return path.split(".").reduce((at, key) => at?.[key], from);
}

function write(at, [key, ...rest], value) {
  const copy = Array.isArray(at) ? [...at] : { ...at };
  if (rest.length) copy[key] = write(at?.[key] ?? (/^\d+$/.test(rest[0]) ? [] : {}), rest, value);
  else if (value === undefined) delete copy[key];
  else copy[key] = value;
  return copy;
}

/**
 * In the demo, no answer, mark or number changes, whoever asks. Everything here that changes one starts
 * with this check, and openExample() is the only way to another return.
 */
function put(path, value, unread = store.app.unread) {
  if (demo) return;
  store.facts = write(store.facts, path.split("."), value);
  // A mark that is taken off and set again is a new reason to expect its paper.
  store.app = { ...store.app, unread, removed: store.app.removed.filter((reason) => reason !== path) };
  recalculate();
  changed();
}

/** An answer. Text that could not be read there before is gone with it. */
export function set(path, value) {
  const before = get(path);
  const others = Object.entries(store.app.unread).filter(([place]) => place !== path && !place.startsWith(`${path}.`));
  const settled = others.length !== Object.keys(store.app.unread).length;
  // Passing through an empty box is not a change, and must not undo what was checked.
  if (!settled && (before === value || (before === undefined && (value === "" || value === null)))) return;
  put(path, value, settled ? Object.fromEntries(others) : undefined);
}

/**
 * Text that cannot be read, such as "19,50". The answer counts as blank, and the text stays in its
 * box and keeps the return open until the person fixes or clears it.
 */
export function setUnread(path, text, value) {
  if (store.app.unread[path] !== text) put(path, value, { ...store.app.unread, [path]: text });
}
export const unread = (path) => store.app.unread[path];

export function add(path, item) {
  const list = get(path) ?? [];
  put(path, [...list, item]);
  return list.length;
}

/** Removes a list item and offers to put it back. `reasons` are why a paper was expected. They do not list it again. */
export function remove(path, index, name, reasons = []) {
  if (demo) return;
  const before = { facts: store.facts, app: store.app };
  const numbers = identity;
  const facts = write(store.facts, path.split("."), (get(path) ?? []).filter((_, at) => at !== index));
  ({ facts: store.facts, identity } = afterRemoval(facts, identity, path, index));
  const kept = Object.fromEntries(["checked", "entered", "unread"].map((kind) => [kind, keysAfterRemoval(store.app[kind], path, index)]));
  store.app = { ...store.app, ...kept, removed: [...store.app.removed, ...reasons] };
  recalculate();
  changed();
  say(`${name} removed.`, "Undo", () => {
    Object.assign(store, before);
    identity = numbers;
    recalculate();
    changed();
  });
}

let noticeTimer;
export function say(text, action, run) {
  clearTimeout(noticeTimer);
  store.notice = { text, action, run: run && (() => { store.notice = null; run(); announce(); }) };
  noticeTimer = setTimeout(() => { store.notice = null; announce(); }, action ? 12_000 : 6_000);
  announce();
}

function setApp(change) {
  if (demo) return;
  store.app = { ...store.app, ...change };
  sort();
  changed();
}

/** Remembers that a page was left, or that the person asked what is missing on it. Not a change to save. */
export function see(page) {
  if (!store.app.seen || store.app.seen[page]) return;
  store.app = { ...store.app, seen: { ...store.app.seen, [page]: true } };
  keepInTab();
  announce();
}
export const isSeen = (page) => !store.app.seen || Boolean(store.app.seen[page]);

/** Marks something as checked by the person. It opens again if the thing changes. */
export function mark(kind, key, thing, on) {
  const marks = { ...store.app[kind] };
  if (on) marks[key] = fingerprint(thing);
  else delete marks[key];
  setApp({ [kind]: marks });
}
export const isMarked = (kind, key, thing) => store.app[kind][key] === fingerprint(thing);

/** "I read this list" is about what it says now. A later version asks about the entries that are new by then. */
export function confirmList(name, on) {
  if (on) setApp({ lists: { ...store.app.lists, [name]: listsNow()[name] } });
  set(`${name}.answered`, on);
}

/**
 * What the federal return comes to: the filed forms and the attached pages, with their amounts, marks and
 * numbers. `copy` counts, because it tells whose form it is. Names, explanations and the order are left
 * out, so another version can say the same in other words, or list it in another order.
 */
function outcome({ forms, statements }) {
  const numbers = (text) => text.replace(/\D+/g, " ").trim();
  const filled = (lines) => lines.map(({ id, kind, value }) => [id, kind === "text" ? numbers(value) : Number(value)]).filter(([, value]) => value).sort();
  return [...forms.filter((form) => form.attach).map(({ id, copy, spouse, lines }) => [id, copy, spouse, filled(lines)]), ...statements.map(({ text }) => numbers(text))].sort();
}

/**
 * "I have read the whole return" is about the answers and about what came out of them. It holds a
 * fingerprint of each, so a change to an answer undoes it, and so does another version of TaxVault that
 * comes to something else. Earlier versions kept only the first one.
 */
export const accept = (on) => setApp({ accepted: on ? `${fingerprint(store.facts)}.${fingerprint(outcome(store.result.federal))}` : "" });
/** "yes" while that holds. With the same answers, "other" means that the result is another one now, and "unknown" that the return does not tell. */
export function acceptance() {
  const [answers, result] = store.app.accepted.split(".");
  if (answers !== fingerprint(store.facts)) return "";
  if (!result) return "unknown";
  return result === fingerprint(outcome(store.result.federal)) ? "yes" : "other";
}
export const isAccepted = () => acceptance() === "yes";

export function setIdentity(path, value) {
  if (demo) return;
  endUndo();
  identity = write(identity, path.split("."), value);
  announce();
}

export function clearIdentity() {
  if (demo) return;
  endUndo();
  identity = emptyIdentity();
  announce();
}

export function load(content, options) {
  if (demo) throw new Error("The demo opens its own examples only.");
  replace(content, options);
}

/** Opens one of the examples that come with this version, so their lists are up to date. */
export async function openExample(id) {
  const example = await loadExample(id);
  replace({ facts: example.facts, app: { example: example.name, lists: listsNow() } });
}

function replace(content, { unsaved = false } = {}) {
  if (!content?.facts) throw new Error("This file does not hold a return.");
  adopt(content, { unsaved });
  const kept = store.unsaved;
  clearIdentity();
  changed();
  store.unsaved = kept;
  announce();
}

export function clearAll() {
  if (demo) return;
  Object.assign(store, blank(), { unsaved: false, notice: null });
  identity = emptyIdentity();
  sessionStorage.removeItem(SESSION_KEY);
  recalculate();
  announce();
}

export function saved() {
  store.unsaved = false;
  announce();
}

export const content = () => ({ facts: store.facts, app: store.app });

/** Open findings of the given levels, for one section or for all. */
export function findings(levels, section) {
  const issues = store.result?.issues ?? [];
  return issues.filter((issue) => levels.includes(issue.level) && (!section || issue.section === section));
}
