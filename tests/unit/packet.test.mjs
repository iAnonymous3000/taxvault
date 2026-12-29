import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import * as pdf from "../../web/vendor/pdf-lib.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { amount, buildPacket, buildVoucher, layout, packetForms, plainText } from "../../web/modules/packet.js";
import { CASES, FULL } from "./cases.mjs";
import { example, IDENTITY, json, read, run } from "./engine.mjs";

const maps = json("web/forms/2026/maps.json");
const load = async (name) => read(`web/forms/2026/${name}`);
const full = (facts) => ({ you: {}, spouse: {}, filing: {}, dependents: [], businesses: [], ...facts });
const build = (facts, more) => buildPacket({ pdf, maps, load, evaluation: run(facts), facts: full(facts), identity: IDENTITY, ...more });

/** Where each box sits on the blank official form. */
const places = new Map();
beforeAll(async () => {
  for (const id of Object.keys(maps.forms)) {
    const document = await pdf.PDFDocument.load(read(`web/forms/2026/${id}.pdf`));
    const pages = document.getPages();
    const boxes = {};
    for (const field of document.getForm().getFields()) {
      const widget = field.acroField.getWidgets()[0];
      const page = pages.findIndex((entry) => entry.node.Annots()?.asArray().some((ref) => document.context.lookup(ref) === widget.dict));
      boxes[field.getName()] = { page, ...widget.getRectangle() };
    }
    places.set(id, boxes);
  }
});

async function textOf(bytes) {
  const document = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const { items } = await (await document.getPage(number)).getTextContent();
    pages.push(items.filter((item) => item.str.trim()).map((item) => ({ text: item.str.trim(), x: item.transform[4], y: item.transform[5] })));
  }
  return pages;
}

describe("the official forms", () => {
  it("are the exact files that were checked", () => {
    for (const [id, form] of Object.entries(maps.forms)) {
      expect(createHash("sha256").update(read(`web/forms/2026/${id}.pdf`)).digest("hex"), id).toBe(form.file_sha256);
      expect(form.url).toMatch(/^https:\/\/www\.irs\.gov\/pub\/irs-(pdf|dft)\//);
    }
  });

  it("have a real box for every line in the map", () => {
    for (const [id, form] of Object.entries(maps.forms)) {
      for (const [line, name] of Object.entries(form.fields)) expect(places.get(id)[name], `${id} line ${line}`).toBeTruthy();
    }
  });
});

describe.each(Object.entries({ ...CASES, ...FULL }))("the packet for %s", (_, facts) => {
  it("puts every number in its own box", async () => {
    const evaluation = run(facts);
    const made = await build(facts);
    expect(made.problems).toEqual([]);
    const pages = await textOf(made.bytes);
    expect(pages).toHaveLength(made.pages);
    let next = 0;
    let checked = 0;
    for (const form of packetForms(evaluation.federal)) {
      const map = maps.forms[form.id];
      for (const copy of layout(form, map, IDENTITY, full(facts))) {
        for (const [line, text] of Object.entries(copy.values)) {
          const box = places.get(form.id)[map.fields[line]];
          if (!box || !text || text.beside) continue;
          const page = pages[next + copy.keep.indexOf(box.page)];
          const inside = page.filter((item) => item.x >= box.x - 1 && item.x <= box.x + box.width + 1 && item.y >= box.y - 2 && item.y <= box.y + box.height + 1);
          // Texts in tall boxes run over several rows.
          const found = inside.sort((a, b) => Math.round(b.y - a.y) || a.x - b.x).map((item) => item.text).join("").replace(/\s/g, "");
          expect(found, `${form.id} line ${line}`).toContain((text.rows?.join("") ?? String(text)).replace(/\s/g, ""));
          checked += 1;
        }
        next += copy.keep.length;
      }
    }
    // Rows that did not fit on the forms follow on a statement.
    const statement = made.contents.find((part) => part.id === "statement");
    expect(next).toBe(statement ? statement.from - 1 : pages.length);
    expect(checked).toBeGreaterThan(20);
  });
});

describe("special cases", () => {
  it("marks every page of a review copy", async () => {
    const made = await build(example("family_two_children").facts, { mark: "REVIEW COPY, DO NOT FILE" });
    const pages = await textOf(made.bytes);
    expect(pages.every((page) => page.some((item) => item.text === "REVIEW COPY, DO NOT FILE"))).toBe(true);
  });

  it("adds a statement when a table has more rows than the form", async () => {
    const { facts } = example("single_parent_credits");
    const child = facts.dependents[0];
    const many = { ...facts, dependents: ["Ana", "Ben", "Cal", "Dee", "Eli", "Fay"].map((first_name) => ({ ...child, first_name })) };
    const made = await build(many);
    expect(made.problems).toEqual([]);
    expect(made.contents.at(-1).name).toBe("Statement");
    const last = (await textOf(made.bytes)).at(-1).map((item) => item.text).join(" ");
    expect(last).toContain("Eli");
    expect(last).toContain("Fay");
    expect(last).toContain("000-55-5555");
    expect(last).not.toContain("Ana");
  });

  it("adds copies of Schedule 1-A for more than five employers", async () => {
    const { facts } = example("single_wages");
    const job = { ...facts.w2[0], box1: 9000, box3: 9000, box5: 9000 };
    const jobs = Array.from({ length: 7 }, (_, i) => ({ ...job, employer: `Cafe ${i}`, ein: `12-345670${i}`, box12: [{ code: "TP", amount: 100 + i }] }));
    const made = await build({ ...facts, w2: jobs });
    expect(made.problems).toEqual([]);
    expect(made.contents.map((part) => part.id)).not.toContain("statement");
    const { from, to } = made.contents.find((part) => part.id === "f1040s1a");
    const pages = (await textOf(made.bytes)).slice(from - 1, to).map((page) => page.map((item) => item.text).join(" "));
    expect(pages).toHaveLength(4);
    expect(pages[0]).toMatch(/Cafe 0.*Cafe 4.*721/);
    expect(pages[3]).toMatch(/Cafe 5.*Cafe 6/);
    expect(pages[3]).not.toContain("721");
  });

  it("writes a zero where the instructions ask for one", () => {
    const { facts } = example("single_wages");
    const page1 = (change) => {
      const whole = full({ ...facts, ...change });
      return layout(run(whole).federal.forms[0], maps.forms.f1040, IDENTITY, whole)[0].values;
    };
    expect(page1({})).not.toHaveProperty("5b");
    expect(page1({})).not.toHaveProperty("7a");
    const plan = { owner: "you", payer: "Old plan", gross: 9000, taxable: 0, codes: "G", is_ira: "no", federal_withheld: 0 };
    expect(page1({ retirement: [plan] })).toMatchObject({ "5a": "9,000", "5b": "0" });
    expect(page1({ w2: [], social_security: [{ net_benefits: 9000, federal_withheld: 0 }] })).toMatchObject({ "6a": "9,000", "6b": "0" });
    const sale = { description: "ABC", kind: "security", reporting: "basis_reported", acquired: "2025-02-03", sold: "2026-03-04", proceeds: 500, basis: 500 };
    expect(page1({ sales: [sale] })["7a"]).toBe("0");
  });

  it("names a nonresident spouse who is treated as a resident", () => {
    const facts = CASES.citizen_with_a_nonresident_spouse;
    const [copy] = layout(run(facts).federal.forms[0], maps.forms.f1040, IDENTITY, full(facts));
    expect(copy.values.spouse_election_name).toBe("Jordan Sample");
    expect(copy.checks).toContain("spouse_election");
  });

  it("puts both names and the owner's number on a spouse's Form 8889", () => {
    const { facts } = example("family_two_children");
    const spouse = { ...facts, hsa: facts.hsa.map((account) => ({ ...account, owner: "spouse" })) };
    const form = run(spouse).federal.forms.find((entry) => entry.id === "f8889");
    const [copy] = layout(form, maps.forms.f8889, IDENTITY, full(spouse));
    expect([copy.values.name, copy.values.ssn]).toEqual(["Alex Sample & Jordan Sample", "000-65-4321"]);
  });

  it("marks a spouse who died, with the date after the word Spouse", () => {
    const facts = CASES.spouse_who_died;
    const [copy] = layout(run(facts).federal.forms[0], maps.forms.f1040, IDENTITY, full(facts));
    expect(copy.checks).toContain("deceased");
    expect([copy.values.spouse_death_month, copy.values.spouse_death_day, copy.values.spouse_death_year]).toEqual(["08", "14", "2026"]);
  });

  it("writes NRA for a spouse without a number on a separate return", () => {
    const facts = CASES.separated_in_california;
    const spouse = (spouse_ssn) => layout(run(facts).federal.forms[0], maps.forms.f1040, { ...IDENTITY, spouse_ssn }, full(facts))[0].values.spouse_ssn;
    expect(spouse("nra")).toBe("NRA");
    expect(spouse("123-45-6788")).toBe("123456788");
  });

  it("starts Schedule OI on January 1 for someone who was already here", () => {
    const facts = { ...example("student_from_india").facts, nonresident: { ...example("student_from_india").facts.nonresident, trips: [{ entered: "", left: "2026-03-10" }, { entered: "2026-03-20", left: "" }] } };
    const form = run(facts).federal.forms.find((entry) => entry.id === "f1040nro");
    const [copy] = layout(form, maps.forms.f1040nro, IDENTITY, full(facts));
    expect([copy.values["G.0.in"], copy.values["G.0.out"], copy.values["G.1.in"], copy.values["G.1.out"]]).toEqual(["01/01/2026", "03/10/2026", "03/20/2026", undefined]);
  });

  it("splits long lists of sales over pages whose totals add up", async () => {
    const { facts } = example("capital_loss");
    const sale = { ...facts.sales[0], kind: "digital", reporting: "basis_not_reported", acquired: "2024-01-05", sold: "2026-03-04", summary: false, adjustment: "", adjustment_code: "" };
    const many = { ...facts, sales: Array.from({ length: 25 }, (_, i) => ({ ...sale, description: `${i} ETH`, proceeds: `${100 + i}.10`, basis: "50.05" })) };
    const evaluation = run(many);
    const made = await build(many);
    const sales = made.contents.find((part) => part.id === "f8949");
    expect(sales.to - sales.from + 1).toBe(3);
    const form = evaluation.federal.forms.find((entry) => entry.id === "f8949");
    const cents = layout(form, maps.forms.f8949, IDENTITY, full(many)).map((page) => Number(page.values["p2.2h"].replace(/,/g, "")));
    expect(cents.reduce((a, b) => a + b, 0)).toBeCloseTo(25 * 50.05 + 300, 2);
  });

  it("cuts no text off, and moves a long list to a page of its own", async () => {
    const { facts } = example("single_wages");
    const jobs = ["Plasma donations", "Research study at the university", "Poll worker pay", "Interest part of a settlement for lost wages", "Referral bonus from my bank", "Property tax refund for 2025", "Executor of my uncle's estate"];
    const income = (count) => ({ ...facts, other_income: jobs.slice(0, count).map((description, index) => ({ kind: "other", description, amount: 100 + index, federal_withheld: 0 })) });
    const [few, many] = [await build(income(3)), await build(income(7))];
    expect([few.problems, many.problems]).toEqual([[], []]);
    expect(few.contents.map((part) => part.id)).not.toContain("statement");
    const pages = (await textOf(many.bytes)).map((page) => page.map((item) => item.text).join(" "));
    expect(pages.some((text) => text.includes("See attached statement"))).toBe(true);
    for (const [index, job] of jobs.entries()) expect(pages.at(-1)).toContain(`${job} $${100 + index}`);
    // A name too long for its box makes itself smaller first, and is reported when that is not enough.
    const sale = { description: "", kind: "security", reporting: "basis_reported", acquired: "2024-01-15", sold: "2026-04-03", proceeds: 1000, basis: 700.25 };
    const named = (description) => build({ ...facts, sales: [{ ...sale, description }] });
    expect((await named("VANGUARD INDEX FDS VANGUARD TOTAL STOCK MARKET ETF 100.0000 SHARES CUSIP 922908769")).problems).toEqual([]);
    expect((await named("VANGUARD ".repeat(30))).problems).toHaveLength(1);
    expect((await named("0123456789abcdef".repeat(5))).problems).toHaveLength(1);
  });

  it("makes a payment voucher and a lone Form 8843", async () => {
    const owed = example("moved_to_california").facts;
    const voucher = await textOf(await buildVoucher({ pdf, maps, load, evaluation: run(owed), facts: full(owed), identity: IDENTITY }));
    expect(voucher[0].map((item) => item.text)).toEqual(expect.arrayContaining(["4,246", "000-12-3456"]));
    const student = example("student_from_india").facts;
    const lone = await build(student, { only: "f8843" });
    // The signature is on page 2.
    expect(lone.pages).toBe(2);
    expect((await textOf(lone.bytes))[0].map((item) => item.text).join(" ")).toContain("100 Example Ave 4B");
  });

  it("prints the amount of the check on the voucher, which can be less than the balance", async () => {
    const owed = example("moved_to_california").facts;
    const line3 = async (paying) => (await textOf(await buildVoucher({ pdf, maps, load, evaluation: run(owed), facts: full(owed), identity: IDENTITY, paying })))[0].map((item) => item.text);
    const part = await line3("500");
    expect(part).toContain("500");
    expect(part).not.toContain("4,246");
    expect(await line3("1250.5")).toContain("1,250.50");
  });

  it("writes every country on Schedule B, on two lines when it has to", async () => {
    const { facts } = example("single_wages");
    const abroad = (countries) => build({ ...facts, screening: { ...facts.screening, foreign_account: "yes", foreign_account_over_10k: "yes", foreign_account_countries: countries, foreign_funds: "no", foreign_assets_over_8938: "no" } });
    const ten = ["United Kingdom", "Canada", "India", "Ireland", "Germany", "France", "South Africa", "United Arab Emirates", "South Korea", "Switzerland"];
    for (const count of [1, 2, 4, 6, 8, 10]) {
      const made = await abroad(ten.slice(0, count).join(", "));
      expect(made.problems, `${count} countries`).toEqual([]);
      const { from } = made.contents.find((part) => part.id === "f1040sb");
      const words = (await textOf(made.bytes))[from - 1].map((item) => item.text).join(" ").replace(/\s+/g, " ");
      for (const country of ten.slice(0, count)) expect(words, `${count} countries`).toContain(country);
    }
  });

  it("drops accents the way Social Security cards do", () => {
    expect(plainText("José Ångström Łukasz Đặng Weiß")).toBe("Jose Angstrom Lukasz Dang Weiss");
    expect(plainText("O’Neil – Smith")).toBe("O'Neil - Smith");
    expect(plainText("王")).toBe("?");
  });

  it("writes amounts as the forms print them", () => {
    expect(amount("-1234")).toBe("(1,234)");
    expect(amount("-1234", { positive: true })).toBe("1,234");
    expect(amount("1234.5", { cents: true })).toBe("1,234.50");
  });
});
