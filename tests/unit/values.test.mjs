import { describe, expect, it } from "vitest";
import { addMoney, dollars, fingerprint, readCount, readDate, readMoney, showDate, showMoney } from "../../web/modules/values.js";

describe("amounts", () => {
  it.each([
    ["1,234.56", "1234.56"], ["$1,234", "1234"], [" 12 ", "12"], [".5", "0.5"], ["0", "0"], ["000", "0"], ["", ""], ["1234567.8", "1234567.8"], ["5.", "5"],
  ])("reads %s", (text, value) => expect(readMoney(text)).toEqual({ value }));

  it.each(["1,23", "1.234", "abc", "12-3", "1,2345", "--1", "1.2.3", "$", ".", "1e5", "٣"])("refuses %s instead of guessing", (text) => {
    const result = readMoney(text);
    expect(result.value).toBe("");
    expect(result.error).toBeTruthy();
  });

  it("allows negatives only where the form does", () => {
    expect(readMoney("-5").error).toBeTruthy();
    expect(readMoney("(1,200.50)", { negative: true })).toEqual({ value: "-1200.50" });
    expect(readMoney("−7", { negative: true })).toEqual({ value: "-7" });
  });

  it("has a ceiling", () => expect(readMoney("1000000001").error).toBeTruthy());

  it("shows amounts the way forms do", () => {
    expect(showMoney("1234567.5")).toBe("1,234,567.50");
    expect(showMoney("-1200")).toBe("-1,200");
    expect(showMoney("")).toBe("");
    expect(dollars("-1200")).toBe("-$1,200");
    expect(dollars("12.5")).toBe("$12.50");
  });

  it("adds in cents, with no floating point error", () => {
    expect(addMoney(["0.1", "0.2"])).toBe("0.30");
    expect(addMoney(["100", "-250.75", ""])).toBe("-150.75");
    expect(addMoney(Array(1000).fill("0.01"))).toBe("10");
  });
});

describe("dates and counts", () => {
  it.each([["6/15/1990", "1990-06-15"], ["06151990", "1990-06-15"], ["1990-6-15", "1990-06-15"], ["2/29/2024", "2024-02-29"], ["", ""]])("reads %s", (text, value) => expect(readDate(text)).toEqual({ value }));
  it.each(["2/29/2026", "13/1/2026", "6/15/90", "June 1", "0/1/2026"])("refuses %s", (text) => expect(readDate(text).error).toBeTruthy());
  it("shows dates the way forms do", () => {
    expect(showDate("1990-06-15")).toBe("06/15/1990");
    expect(showDate("various")).toBe("various");
  });
  it("keeps counts whole and in range", () => {
    expect(readCount("12", 12)).toEqual({ value: 12 });
    expect(readCount("", 12)).toEqual({ value: null });
    expect(readCount("13", 12).error).toBeTruthy();
    expect(readCount("1.5", 12).error).toBeTruthy();
  });
});

it("notices any change to something already checked", () => {
  const before = { box1: "100", states: [{ state: "CA" }] };
  expect(fingerprint(before)).toBe(fingerprint(structuredClone(before)));
  expect(fingerprint(before)).not.toBe(fingerprint({ ...before, box1: "101" }));
});
