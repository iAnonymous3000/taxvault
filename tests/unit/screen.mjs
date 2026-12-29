// What a person sees for one return, read from the same definitions as the app.
import { isJoint, isOpen, LISTS, SCREENING, SECTIONS, SITUATIONS } from "../../web/modules/sections.js";
import { run } from "./engine.mjs";

export const get = (from, path) => path.split(".").reduce((at, key) => at?.[key], from);
/** The same return with one answer changed. */
export const put = (facts, path, value) => {
  const copy = structuredClone(facts);
  const keys = path.split(".");
  const last = keys.pop();
  keys.reduce((at, key) => (at[key] ??= {}), copy)[last] = value;
  return copy;
};
/** w2.0.box1 and w2.1.box1 are the same question. */
export const general = (path) => path.replace(/\.\d+(?=\.|$)/g, "[]");

/**
 * Every field on screen for one return, as [path, definition, page]. `unfold` opens every optional
 * part too, and `hidden` adds the questions that this person does not see.
 */
export function onScreen(facts, result, { unfold = false, hidden = false } = {}) {
  const out = [];
  let shown = "";
  const visit = (blocks, base, item) => {
    for (const block of blocks ?? []) {
      if (!hidden && block.when && !block.when(item, facts, result)) continue;
      if (!hidden && !unfold && block.folded?.(item, facts, result)) continue;
      const fields = [...(block.fields ?? []), ...(block.after ?? [])];
      const ticked = unfold ? Object.fromEntries(fields.filter((def) => def.virtual).map((def) => [def.key, true])) : {};
      for (const def of fields) {
        if (def.type === "months") for (const [key, box, label] of def.columns) out.push([`${base}.${key}`, { type: "month_list", key, box, label }, shown]);
        if (!def.key || def.virtual || (!hidden && def.when && !def.when(item, facts, result, ticked))) continue;
        const path = base ? `${base}.${def.key}` : def.key;
        if (def.type === "rows") (get(facts, path) ?? []).forEach((row, index) => visit([{ fields: def.columns }], `${path}.${index}`, row));
        else out.push([path, def, shown]);
      }
      if (block.list) list(block.list);
    }
  };
  const list = (name) => (facts[LISTS[name].path] ?? []).forEach((item, index) => visit(LISTS[name].blocks, `${LISTS[name].path}.${index}`, item));
  for (const entry of SECTIONS) {
    if (!hidden && !isOpen(entry, facts, result)) continue;
    shown = entry.id;
    visit(entry.blocks, "", {});
    if (entry.list) list(entry.list);
  }
  return out;
}

/** Whether a question offers this answer. Text and amounts can be anything. */
const offers = (def, answer) => !def.options || def.options.some(([key]) => key === answer);
const blank = (value) => value === undefined || value === null || value === "" || value === false;
const pick = (from, keys) => Object.fromEntries(keys.filter((key) => from?.[key] !== undefined).map((key) => [key, from[key]]));

/**
 * The same return, typed in from an empty page by someone who answers only what is on screen.
 * An answer that no question asks for never gets in, and neither does one that its question does not offer.
 */
export function typed(facts) {
  let now = {
    tax_year: facts.tax_year,
    situations: pick(facts.situations, ["answered", ...SITUATIONS.map(([key]) => key)]),
    screening: pick(facts.screening, ["answered", ...SCREENING.map(([key]) => key)]),
    choices: pick(facts.choices, ["income_complete"]),
  };
  for (;;) {
    const result = run(now);
    const before = JSON.stringify(now);
    for (const entry of SECTIONS.filter((section) => isOpen(section, now, result))) {
      for (const name of [entry.list, ...(entry.blocks ?? []).map((block) => block.list)].filter(Boolean)) {
        const { path, start, owned } = LISTS[name];
        const item = () => ({ ...structuredClone(start), ...(owned && !isJoint(now) ? { owner: "you" } : {}) });
        if (facts[path]?.length && !now[path]?.length) now = put(now, path, facts[path].map(item));
      }
    }
    for (const [path, def] of onScreen(now, result, { unfold: true })) {
      const answer = get(facts, path);
      if (!blank(answer) && offers(def, answer)) now = put(now, path, answer);
    }
    // Rows start empty and are filled in the next round.
    now = withRows(now, facts, result);
    if (JSON.stringify(now) === before) return now;
  }
}

function withRows(now, facts, result) {
  for (const entry of SECTIONS.filter((section) => isOpen(section, now, result))) {
    const tables = (blocks, base, item) => {
      for (const block of blocks ?? []) {
        if (block.when && !block.when(item, now, result)) continue;
        for (const def of [...(block.fields ?? []), ...(block.after ?? [])]) {
          if (def.type !== "rows" || (def.when && !def.when(item, now, result))) continue;
          const path = base ? `${base}.${def.key}` : def.key;
          const wanted = get(facts, path) ?? [];
          if (wanted.length && (get(now, path) ?? []).length < wanted.length) now = put(now, path, wanted.map((_, index) => get(now, path)?.[index] ?? {}));
        }
      }
    };
    tables(entry.blocks, "", {});
    for (const name of [entry.list, ...(entry.blocks ?? []).map((block) => block.list)].filter(Boolean)) {
      (now[LISTS[name].path] ?? []).forEach((item, index) => tables(LISTS[name].blocks, `${LISTS[name].path}.${index}`, item));
    }
  }
  return now;
}
