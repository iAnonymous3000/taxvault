// The return being prepared, the engine's answer to it, and the numbers that are never saved.

import startEngine, { evaluate, rule_sources } from "../pkg/taxvault_wasm.js";
import { afterRemoval, fingerprint, TAX_YEAR } from "./values.js";

const SESSION_KEY = `taxvault-${TAX_YEAR}`;

const blank = () => ({ facts: { tax_year: TAX_YEAR }, app: { checked: {}, reviewed: {}, accepted: "", example: "" } });

export const store = {
  facts: blank().facts,
  app: blank().app,
  /** What the engine said about `facts`. */
  result: null,
  sources: null,
  maps: null,
  /** Changed since the last saved file. */
  unsaved: false,
  /** The browser refused to keep the tab copy, so a reload would lose the return. */
  tabCopy: true,
  notice: null,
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
    const kept = JSON.parse(sessionStorage.getItem(SESSION_KEY));
    if (kept?.facts?.tax_year === TAX_YEAR) adopt(kept, { unsaved: true });
  } catch {
    // Nothing usable was kept. Start blank.
  }
  recalculate();
}

function adopt(content, { unsaved }) {
  const before = { facts: store.facts, app: store.app };
  store.facts = content.facts;
  store.app = { ...blank().app, ...content.app };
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

function recalculate() {
  store.result = work(store.facts);
}

/** Undo puts back the whole return as it was, so the offer ends with the next change. */
function endUndo() {
  if (store.notice?.run) store.notice = null;
}

function changed() {
  store.unsaved = true;
  endUndo();
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ facts: store.facts, app: store.app }));
    store.tabCopy = true;
  } catch {
    store.tabCopy = false;
  }
  announce();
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

export function set(path, value) {
  if (get(path) === value) return;
  store.facts = write(store.facts, path.split("."), value);
  recalculate();
  changed();
}

export function add(path, item) {
  const list = get(path) ?? [];
  set(path, [...list, item]);
  return list.length;
}

/** Removes a list item and offers to put it back. */
export function remove(path, index, name) {
  const before = { facts: store.facts, app: store.app };
  const numbers = identity;
  const facts = write(store.facts, path.split("."), (get(path) ?? []).filter((_, at) => at !== index));
  ({ facts: store.facts, identity } = afterRemoval(facts, identity, path, index));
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
  store.app = { ...store.app, ...change };
  changed();
}

/** Marks something as checked by the person. It opens again if the thing changes. */
export function mark(kind, key, thing, on) {
  const marks = { ...store.app[kind] };
  if (on) marks[key] = fingerprint(thing);
  else delete marks[key];
  setApp({ [kind]: marks });
}
export const isMarked = (kind, key, thing) => store.app[kind][key] === fingerprint(thing);

/** "I have read the whole return" is about this return. Any change to an answer undoes it. */
export const accept = (on) => setApp({ accepted: on ? fingerprint(store.facts) : "" });
export const isAccepted = () => store.app.accepted === fingerprint(store.facts);

export function setIdentity(path, value) {
  endUndo();
  identity = write(identity, path.split("."), value);
  announce();
}

export function clearIdentity() {
  identity = emptyIdentity();
  announce();
}

export function load(content, { unsaved = false } = {}) {
  if (!content?.facts) throw new Error("This file does not hold a return.");
  adopt(content, { unsaved });
  const kept = store.unsaved;
  clearIdentity();
  changed();
  store.unsaved = kept;
  announce();
}

export function clearAll() {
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
