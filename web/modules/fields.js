// Input boxes. They look like the boxes on a paper form: number and label at the top left,
// your entry below in blue.

import { html, useEffect, useId, useRef, useState } from "../vendor/ui.js";
import { add, get, remove, set, store } from "./store.js";
import { dollars, readCount, readDate, readMoney, showDate, showMoney } from "./values.js";
import { isJoint, LISTS } from "./sections.js";
import { forgetField, watchField } from "./paper.js";

const join = (base, key) => (base && key ? `${base}.${key}` : base || key);

function Label({ def, id }) {
  return html`<label class="label" for=${id}>${def.box && html`<b class="box-number">${def.box}</b> `}${def.label}</label>`;
}

/** One text-like box. `read` turns typing into a value, or an error the person can act on. */
function TextBox({ def, path, read, show, mode, kind, choices }) {
  const id = useId();
  const stored = get(path);
  const [draft, setDraft] = useState(show(stored));
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    // Follow changes made elsewhere, such as undo or a number picked from a document.
    if (!focused && !error) setDraft(show(stored));
  }, [stored, focused]);

  const commit = (text) => {
    const result = read(text);
    setError(result.error ?? "");
    set(path, result.value);
    setDraft(result.error ? text : show(result.value));
  };
  // A number clicked in a document goes where this box is now. The box can move up when a row goes.
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => forgetField(id), []);
  return html`<div class=${`box span-${def.span} ${error ? "has-error" : ""}`} data-path=${path}>
    <${Label} def=${def} id=${id} />
    <input id=${id} class=${kind} type="text" inputmode=${mode} autocomplete="off" spellcheck=${false} maxlength=${def.max && kind === "words" ? def.max : choices ? 200 : 120} list=${choices ? `${id}-list` : undefined}
      value=${draft} aria-invalid=${Boolean(error)} aria-describedby=${error || def.hint ? `${id}-help` : undefined}
      onFocus=${() => { setFocused(true); if (kind === "money") watchField({ id, label: def.label, fill: (text) => latest.current(text) }); }}
      onInput=${(event) => {
        setDraft(event.currentTarget.value);
        // Keep the running result current while typing, and hold any complaint until the box is left.
        const result = read(event.currentTarget.value);
        if (!result.error) { setError(""); set(path, result.value); }
      }}
      onBlur=${(event) => { setFocused(false); commit(event.currentTarget.value); }} />
    ${choices && html`<datalist id=${`${id}-list`}>${choices.map((choice) => html`<option value=${choice}></option>`)}</datalist>`}
    ${error ? html`<span class="error" id=${`${id}-help`} role="alert">${error}</span>` : def.hint && html`<span class="hint" id=${`${id}-help`}>${def.hint}</span>`}
  </div>`;
}

const Money = ({ def, path }) =>
  html`<${TextBox} def=${def} path=${path} mode="decimal" kind="money" show=${showMoney} read=${(text) => readMoney(text, def)} />`;

const Words = ({ def, path }) => {
  const read = (text) => {
    if (def.ein) {
      const digits = text.replace(/\D/g, "");
      return !text.trim() || digits.length === 9 ? { value: digits.replace(/^(\d{2})(\d{7})$/, "$1-$2") } : { value: "", error: "This number has nine digits" };
    }
    let value = def.upper ? text.toUpperCase() : text;
    if (def.digits) value = value.replace(/\D/g, "");
    return { value: value.replace(/\s+$/, "") };
  };
  return html`<${TextBox} def=${def} path=${path} mode=${def.digits || def.ein ? "numeric" : "text"} kind="words" show=${(value) => value ?? ""} read=${read} />`;
};

/** The six-digit business code. Typing a word finds it in the IRS list. */
const BusinessCode = ({ def, path }) => {
  const codes = store.sources.business_codes;
  const read = (text) => {
    if (!text.trim()) return { value: "" };
    const code = text.trim().slice(0, 6);
    return codes.some(([known]) => known === code) ? { value: code } : { value: "", error: "Choose a code from the list, or type its six digits" };
  };
  const chosen = codes.find(([code]) => code === get(path))?.[1];
  return html`<${TextBox} def=${{ ...def, hint: chosen ?? def.hint }} path=${path} mode="text" kind="words" show=${(value) => value ?? ""} read=${read} choices=${codes.map((entry) => entry.join(" "))} />`;
};

const DateBox = ({ def, path }) => {
  const read = (text) => (def.words?.includes(text.trim().toLowerCase()) ? { value: text.trim().toLowerCase() } : readDate(text));
  // Many people write the day first, so the order is always shown.
  const hint = !def.hint ? "Month/day/year" : /^(\d|Month)/.test(def.hint) ? def.hint : `Month/day/year. ${def.hint}`;
  return html`<${TextBox} def=${{ ...def, hint }} path=${path} mode="text" kind="date" show=${showDate} read=${read} />`;
};

const Count = ({ def, path }) =>
  html`<${TextBox} def=${def} path=${path} mode="numeric" kind="count" show=${(value) => (value ?? "") === "" ? "" : String(value)} read=${(text) => readCount(text, def.max)} />`;

function Select({ def, path, options = def.options }) {
  const id = useId();
  const value = get(path);
  return html`<div class=${`box span-${def.span}`} data-path=${path}>
    <${Label} def=${def} id=${id} />
    <select id=${id} class=${value === undefined || value === null || value === "" || value === "unanswered" ? "empty" : ""} value=${value ?? ""}
      onChange=${(event) => {
        const chosen = options.find(([key]) => String(key) === event.currentTarget.value);
        set(path, chosen ? chosen[0] : undefined);
      }}>
      <option value="">Choose</option>
      ${options.map(([key, label]) => html`<option value=${key}>${label}</option>`)}
    </select>
    ${def.hint && html`<span class="hint">${def.hint}</span>`}
  </div>`;
}

const Owner = ({ def, path }) => {
  const names = [["you", get("you.first_name") || "You"], ["spouse", get("spouse.first_name") || "Your spouse"]];
  return html`<${Select} def=${def} path=${path} options=${names} />`;
};

const DependentSelect = ({ def, path }) => {
  const people = (store.facts.dependents ?? []).map((person, index) => [index, `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim() || `Dependent ${index + 1}`]);
  return html`<${Select} def=${{ ...def, hint: people.length ? def.hint : "Add the person under Dependents first" }} path=${path} options=${people} />`;
};

function Choices({ def, path, options }) {
  const name = useId();
  const value = get(path) ?? def.fallback;
  const yesNo = def.type === "yesno";
  return html`<fieldset class=${`question span-6 ${yesNo ? "yes-no" : "pick"}`} data-path=${path}>
    <legend>${def.label}</legend>
    <div class="options">
      ${options.map(([key, label, detail]) => html`<label class="option">
        <input type="radio" name=${name} value=${key} checked=${value === key} onChange=${() => set(path, key)} />
        <span class="tick" aria-hidden="true"></span>
        <span class="option-text">${label}${detail && html`<small>${detail}</small>`}</span>
      </label>`)}
    </div>
    ${def.hint && html`<p class="hint">${def.hint}</p>`}
  </fieldset>`;
}

const YesNo = ({ def, path }) => html`<${Choices} def=${def} path=${path} options=${[["yes", "Yes"], ["no", "No"]]} />`;

const Pick = ({ def, path }) => {
  const nonresident = store.result?.residency?.track === "nonresident";
  return html`<${Choices} def=${def} path=${path} options=${def.options.filter((option) => !(nonresident && option[3] === "resident"))} />`;
};

function Check({ def, path, value, onChange }) {
  const id = useId();
  return html`<div class=${`check span-${def.span}`} data-path=${path}>
    <label class="option">
      <input id=${id} type="checkbox" checked=${Boolean(value ?? get(path))} onChange=${(event) => (onChange ?? ((on) => set(path, on)))(event.currentTarget.checked)} />
      <span class="tick" aria-hidden="true"></span>
      <span class="option-text">${def.box && html`<b class="box-number">${def.box}</b> `}${def.label}${def.hint && html`<small>${def.hint}</small>`}</span>
    </label>
  </div>`;
}
export { Check };

/** Keys that stay with their rows. After one is removed, a box must not show what was typed there. */
function useRowKeys(rows) {
  const last = useRef({ rows: [], keys: [], next: 0 });
  if (last.current.rows !== rows) {
    const before = last.current;
    let next = before.next;
    const keys = rows.map((row, index) => {
      const at = before.rows.indexOf(row);
      if (at >= 0) return before.keys[at];
      // Typing replaces the row in its place. Anything else is a new row, or one that came back.
      if (rows.length === before.rows.length) return before.keys[index];
      next += 1;
      return next;
    });
    last.current = { rows, keys, next };
  }
  return last.current.keys;
}

const NO_ROWS = [];

function Rows({ def, path }) {
  const list = get(path) ?? NO_ROWS;
  const keys = useRowKeys(list);
  return html`<div class="rows span-6" data-path=${path}>
    ${def.label && html`<p class="rows-label">${def.label}</p>`}
    ${list.map((item, index) => html`<div class="row" key=${keys[index]} role="group" aria-label=${`Entry ${index + 1}`}>
      <${Fields} fields=${def.columns} base=${`${path}.${index}`} item=${item} form=${true} />
      <button type="button" class="link quiet" onClick=${() => remove(path, index, "Entry")}>Remove<span class="for-reader"> entry ${index + 1}</span></button>
    </div>`)}
    <button type="button" class="link" onClick=${() => add(path, {})}>${def.add}</button>
  </div>`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Form 1095-A: twelve months by three columns, with a shortcut for years with no changes. */
function Months({ def, path }) {
  const same = () => {
    for (const [key] of def.columns) {
      const list = get(join(path, key)) ?? [];
      if (list[0]) set(join(path, key), Array(12).fill(list[0]));
    }
  };
  return html`<div class="months span-6" role="group" aria-label=${def.label}>
    <p class="rows-label">${def.label}</p>
    <div class="months-grid">
      <span></span>${def.columns.map(([, box, label]) => html`<span class="months-head"><b class="box-number">${box}</b> ${label}</span>`)}
      ${MONTHS.map((month, index) => html`<span class="months-name">${month}</span>
        ${def.columns.map(([key, , label]) => html`<${MonthCell} path=${`${join(path, key)}.${index}`} label=${`${label}, ${month}`} />`)}`)}
    </div>
    <button type="button" class="link" onClick=${same}>Copy January to every month</button>
  </div>`;
}

const MonthCell = ({ path, label }) => html`<div class="month-cell"><${TextBox} def=${{ label, span: 1 }} path=${path} mode="decimal" kind="money" show=${showMoney} read=${readMoney} /></div>`;

/** Form 8843 asks for the visa held in each of six earlier years. The engine wants 2020 first. */
function Years({ def, path }) {
  return html`<div class="rows span-6" data-path=${path}><p class="rows-label">${def.label}. ${def.hint}</p><div class="grid form">
    ${def.years.map((year) => html`<${YearCell} def=${{ label: String(year), span: 1, upper: true, max: 5 }} path=${path} index=${year - 2020} />`)}
  </div></div>`;
}

function YearCell({ def, path, index }) {
  const id = useId();
  const list = [...Array(6)].map((_, at) => get(path)?.[at] ?? "");
  return html`<div class="box span-1"><${Label} def=${def} id=${id} />
    <input id=${id} type="text" autocomplete="off" maxlength="5" value=${list[index]} onInput=${(event) => set(path, list.map((value, at) => (at === index ? event.currentTarget.value.toUpperCase() : value)))} /></div>`;
}

const KINDS = {
  money: Money, text: Words, business_code: BusinessCode, date: DateBox, count: Count, select: Select, owner: Owner, dependent: DependentSelect,
  yesno: YesNo, pick: Pick, check: Check, rows: Rows, months: Months, years: Years,
};

/** Draws the fields that apply. `form` puts them in ruled boxes like the paper. */
function Fields({ fields, base = "", item = {}, form = false }) {
  // Ticks that only open more boxes. Conditions get the entry itself, because some look it up in its list.
  const [opened, setOpened] = useState({});
  const shown = fields
    .filter((def) => !def.when || def.when(item, store.facts, store.result, opened))
    .map((def) => (typeof def.hint === "function" ? { ...def, hint: def.hint(item, store.facts, store.result) } : def));
  if (!shown.length) return null;
  return html`<div class=${form ? "grid form" : "grid"}>
    ${shown.map((def) => {
      if (def.type === "note") return html`<p class="note span-6">${def.label}</p>`;
      if (def.virtual) return html`<${Check} def=${def} value=${Boolean(opened[def.key])} onChange=${(on) => setOpened({ ...opened, [def.key]: on })} />`;
      return html`<${KINDS[def.type]} key=${`${def.key}-${def.label}`} def=${def} path=${join(base, def.key)} />`;
    })}
  </div>`;
}

/** A group of fields under one heading. Optional groups start folded behind an "Add" button. */
export function Block({ block, base = "", item = {} }) {
  const [open, setOpen] = useState(!block.folded?.(item, store.facts, store.result));
  if (block.when && !block.when(block.item ?? item, store.facts, store.result)) return null;
  const body = html`
    ${block.intro && html`<p class="intro">${block.intro}</p>`}
    ${block.fields && html`<${Fields} fields=${block.fields} base=${base} item=${item} form=${block.form} />`}
    ${block.after && html`<${Fields} fields=${block.after} base=${base} item=${item} />`}
    ${block.list && html`<${Entries} list=${LISTS[block.list]} />`}`;
  if (block.folded && !open) {
    return html`<section class="block folded"><button type="button" class="line-button" aria-expanded="false" onClick=${() => setOpen(true)}>${block.opens}</button></section>`;
  }
  return html`<section class="block">${block.title && html`<h2>${block.title}</h2>`}${body}</section>`;
}

/** Repeating papers. Each one folds to a single line so a long list stays readable. */
export function Entries({ list }) {
  const items = store.facts[list.path] ?? [];
  const [open, setOpen] = useState(items.length === 1 ? 0 : -1);
  const create = () => {
    const start = structuredClone(list.start);
    // On a joint return the person has to say whose paper it is.
    if (list.owned && !isJoint(store.facts)) start.owner = "you";
    setOpen(add(list.path, start));
  };
  return html`<div class="papers">
    ${items.map((item, index) => {
      const title = list.title(item)?.trim() || `${list.one[0].toUpperCase()}${list.one.slice(1)} ${index + 1}`;
      const amount = list.amount(item);
      const problems = (store.result?.issues ?? []).filter((issue) => {
        // Finding codes look like "w2.0.box1": the list, the entry, the matter.
        const [name, entry] = issue.code.split(".");
        return issue.level === "fix" && name.startsWith((list.codes ?? list.path).slice(0, 3)) && entry === String(index);
      }).length;
      return html`<article class=${`paper ${open === index ? "open" : ""}`} key=${index} aria-label=${title}>
        <header>
          <button type="button" class="paper-head" aria-expanded=${open === index} onClick=${() => setOpen(open === index ? -1 : index)}>
            ${list.tag && html`<span class="tag">${list.tag}</span>`}
            <span class="paper-title">${title}</span>
            ${problems > 0 && html`<span class="count">${problems} open</span>`}
            ${amount && html`<span class="paper-amount">${dollars(amount)}</span>`}
          </button>
        </header>
        ${open === index && html`<div class="paper-body">
          ${list.blocks.map((block) => html`<${Block} key=${block.title ?? "main"} block=${block} base=${`${list.path}.${index}`} item=${item} />`)}
          <footer class="paper-foot">
            <button type="button" class="line-button" onClick=${() => setOpen(-1)}>Done</button>
            <button type="button" class="link quiet" onClick=${() => { setOpen(-1); remove(list.path, index, title); }}>Remove</button>
          </footer>
        </div>`}
      </article>`;
    })}
    <button type="button" class=${items.length ? "line-button" : "button"} onClick=${create}>${items.length ? list.add.replace(/^Add an? /, "Add another ") : list.add}</button>
  </div>`;
}
