// The demo on the website shows made-up people, and nobody can enter anything. These tests ask every way
// to change a return, once in the app and once in the demo, and read the mark on every page of its PDFs.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as pdf from "../../web/vendor/pdf-lib.js";
import { CASES } from "./cases.mjs";
import { example, IDENTITY, json, read, run } from "./engine.mjs";

const NAME = "family_two_children";
const KEPT = JSON.stringify({ facts: { tax_year: 2026, you: { first_name: "Planted" } }, app: {} });

/** The modules of the app or of the demo, as a page loads them. Gives back what they read and wrote in the tab too. */
async function app(locked) {
  vi.resetModules();
  const written = [];
  vi.doMock("../../web/modules/demo.js", async (original) => ({ ...await original(), demo: locked }));
  vi.stubGlobal("sessionStorage", { getItem: (key) => { written.push(`read ${key}`); return KEPT; }, setItem: (key) => written.push(`write ${key}`), removeItem: (key) => written.push(`remove ${key}`) });
  vi.stubGlobal("fetch", async (address) => ({ ok: true, json: async () => json(new URL(address).pathname.split(/(?=web\/)/).at(-1)) }));
  vi.doMock("../../web/modules/files.js", () => ({ loadExample: async (id) => example(id) }));
  const engine = await import("../../web/pkg/taxvault_wasm.js");
  engine.initSync({ module: read("web/pkg/taxvault_wasm_bg.wasm") });
  const store = await import("../../web/modules/store.js");
  const { demo, closeBox } = await import("../../web/modules/demo.js");
  const { buildPacket, buildVoucher, MARK } = await import("../../web/modules/packet.js");
  return { store, demo, closeBox, buildPacket, buildVoucher, MARK, written };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("../../web/modules/files.js");
  vi.doUnmock("../../web/modules/demo.js");
  vi.useRealTimers();
});

/** Everything in the store that can change the return, the marks of the person or the numbers for the PDF. */
const CHANGES = {
  set: ["you.first_name", "Me"], setUnread: ["w2.0.box1", "19,50", ""], add: ["w2", { employer: "Mine" }], remove: ["w2", 0, "Form W-2"],
  mark: ["checked", "w2.0", { box1: "1" }, true], markPaper: [0, true], confirmList: ["situations", false], accept: [true],
  setIdentity: ["ssn", "123-45-6789"], clearIdentity: [], load: [{ facts: { tax_year: 2026, you: { first_name: "Me" } } }], clearAll: [],
};
/** What only reads, or changes nothing but the screen. */
const HARMLESS = ["start", "openExample", "subscribe", "work", "isPaperMarked", "seek", "get", "unread", "say", "see", "isSeen", "isMarked", "acceptance", "isAccepted", "saved", "content", "findings"];

describe("the store", () => {
  it("has no way to change a return that these tests do not know", async () => {
    const { store } = await app(false);
    const functions = Object.keys(store).filter((name) => typeof store[name] === "function");
    expect(functions.sort()).toEqual([...Object.keys(CHANGES), ...HARMLESS].sort());
  });

  const state = (store) => JSON.stringify([store.content(), store.identity, store.store.result]);

  it.each(Object.entries(CHANGES))("%s changes the return in the app, and nothing in the demo", async (name, values) => {
    vi.useFakeTimers();
    for (const locked of [false, true]) {
      const { store, demo } = await app(locked);
      expect(demo).toBe(locked);
      await store.openExample(NAME);
      // Clearing the numbers needs one to clear.
      store.setIdentity("street", "1 Main Street");
      const before = state(store);
      if (locked && name === "load") expect(() => store.load(...values)).toThrow("its own examples only");
      else store[name](...values);
      expect(state(store) === before, `${name}, ${locked ? "demo" : "app"}`).toBe(locked);
      if (locked) expect(store.identity).toEqual({ dependents: [], care_providers: [], account_type: "checking" });
    }
  });

  it("neither reads nor writes anything in the tab of the demo", async () => {
    for (const locked of [false, true]) {
      const { store, written } = await app(locked);
      await store.start().catch(() => {});
      await store.openExample(NAME);
      store.see("wages");
      expect(written).toEqual(locked ? [] : ["read taxvault-2026", "write taxvault-2026"]);
      expect(store.content().app.example).toBe(example(NAME).name);
    }
  });
});

describe("a closed box", () => {
  const closed = async (type, props = {}) => {
    const { closeBox } = await app(true);
    const element = { type, props: { ...props } };
    closeBox(element);
    // An element can be drawn again, so closing it twice is the same as once.
    closeBox(element);
    return element.props;
  };

  it("cannot be typed in, but can be read and copied", async () => {
    for (const type of ["text", "password", "number", "date", undefined]) expect(await closed("input", { type, value: "1" })).toEqual({ type, value: "1", readonly: true });
    expect(await closed("textarea")).toEqual({ readonly: true });
  });

  it("offers no suggestions, because Safari would put the chosen one into it", async () => {
    expect(await closed("input", { type: "text", list: "paper-names" })).toEqual({ type: "text", readonly: true });
  });

  it("cannot be chosen, ticked or given a file", async () => {
    for (const type of ["checkbox", "radio", "file"]) expect(await closed("input", { type })).toEqual({ type, disabled: true });
    expect(await closed("select", { value: "CA" })).toEqual({ value: "CA", disabled: true });
  });

  it("stays open only where it changes nothing but the view", async () => {
    expect(await closed("input", { type: "checkbox", "data-view": true })).toEqual({ type: "checkbox", "data-view": true });
    expect(await closed("input", { type: "checkbox", "data-view": undefined })).toHaveProperty("disabled", true);
    for (const type of ["button", "a", "option", () => null]) expect(await closed(type)).toEqual({});
  });
});

describe("a PDF", () => {
  const maps = json("web/forms/2026/maps.json");
  const load = async (name) => read(`web/forms/2026/${name}`);
  const inputs = (facts) => ({ pdf, maps, load, evaluation: run(facts), facts: { you: {}, spouse: {}, filing: {}, dependents: [], businesses: [], ...facts }, identity: IDENTITY });
  const marks = async (bytes, mark) => {
    const document = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    const pages = await Promise.all([...Array(document.numPages)].map(async (_, index) => (await (await document.getPage(index + 1)).getTextContent()).items.map((item) => item.str).join(" ")));
    return pages.map((text) => text.includes(mark));
  };

  // Nobody asks for the mark here, as for a copy to sign.
  const WAYS = {
    "a return": [example("freelancer_crypto_california").facts, "buildPacket", {}],
    "a return with a page that TaxVault writes itself": [CASES.new_laptop, "buildPacket", {}],
    "Form 8843 by itself": [example("student_from_india").facts, "buildPacket", { only: "f8843" }],
    "the payment voucher": [example("freelancer_crypto_california").facts, "buildVoucher", { paying: "100" }],
  };
  it.each(Object.entries(WAYS))("of %s has the mark on every page in the demo, and on none in the app", async (what, [facts, build, more]) => {
    for (const locked of [false, true]) {
      const tools = await app(locked);
      const made = await tools[build]({ ...inputs(facts), ...more });
      if (what.includes("writes itself")) expect(made.contents.at(-1).id).toBe("statement");
      const pages = await marks(made.bytes ?? made, tools.MARK);
      expect(pages.length).toBeGreaterThan(0);
      expect(pages.every((page) => page === locked), pages.join()).toBe(true);
    }
  });
});
