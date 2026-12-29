import { describe, expect, it } from "vitest";
import { checkRows, headingRow, readCsv, suggest, toSales } from "../../web/modules/importer.js";

const options = { kind: "digital", reporting: "basis_not_reported", owner: "you" };

describe("reading files", () => {
  it("handles quotes, commas in cells, line breaks, tabs and a byte order mark", () => {
    expect(readCsv('\ufeffa,"b, c","say ""hi"""\r\n1,"two\nlines",3\n')).toEqual([["a", "b, c", 'say "hi"'], ["1", "two\nlines", "3"], [""]]);
    expect(readCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(readCsv("a;b\n1,5;2")).toEqual([["a", "b"], ["1,5", "2"]]);
  });

  it("recognizes common headings and leaves the rest to the person", () => {
    expect(suggest(["Asset", "Date Acquired", "Date Sold", "Proceeds", "Cost Basis", "Gain"])).toEqual({ description: 0, quantity: -1, acquired: 1, sold: 2, proceeds: 3, basis: 4, adjustment_code: -1, adjustment: -1 });
    expect(suggest(["x", "y"]).proceeds).toBe(-1);
  });
});

describe("files as brokers and exchanges write them", () => {
  const taken = (text) => {
    const rows = readCsv(text);
    const top = headingRow(rows);
    const { sales, problems } = toSales(rows.slice(top + 1), suggest(rows[top]), { ...options, headings: rows[top], first: top + 2 });
    return [problems, sales.map((sale) => [sale.description, sale.acquired, sale.sold, sale.proceeds, sale.basis, sale.adjustment_code, sale.adjustment])];
  };
  const share = ["10 AAPL", "2020-03-03", "2026-06-06", "2000.00", "750.00", "", ""];
  it("skips a title and the prices for one share, and reads a wash sale", () => {
    const text = `"Realized Gain/Loss for XXXX-1234 as of Fri Jan 15 2027",""\n"Symbol","Name","Closed Date","Opened Date","Quantity","Proceeds Per Share","Cost Per Share","Proceeds","Cost Basis (CB)","Gain/Loss ($)","Term","Wash Sale?","Disallowed Loss"\n"AAPL","APPLE INC","06/06/2026","03/03/2020","10","$200.00","$75.00","$2,000.00","$750.00","$1,250.00","Long Term","No",""\n"MSFT","MICROSOFT","07/06/2026","01/03/2026","5","$400.00","$450.00","$2,000.00","$2,250.00","($250.00)","Short Term","Yes","$250.00"`;
    expect(taken(text)).toEqual([[], [share, ["5 MSFT", "2026-01-03", "2026-07-06", "2000.00", "2250.00", "W", "250.00"]]]);
  });
  it("reads dates without marks between the numbers, and a zero as no adjustment", () => {
    const text = "1099-B,TAX YEAR,DATE ACQUIRED,SALE DATE,DESCRIPTION,SHARES,COST BASIS,SALES PRICE,TERM,WASH AMT DISALLOWED\n1099-B,2026,20200303,20260606,AAPL,10,750.00,2000.00,LONG,0.00";
    expect(taken(text)).toEqual([[], [share]]);
  });
  it("leaves out blank lines and a line with totals", () => {
    const text = "Description,Date Acquired,Date Sold,Proceeds,Cost Basis\n\n10 AAPL,03/03/2020,06/06/2026,2000.00,750.00\nTotal,,,2000.00,750.00\n\n";
    expect(taken(text)).toEqual([[], [share]]);
  });
  it("counts rows as a spreadsheet does, with the title and blank lines", () => {
    const [problems] = taken("Capital gains 2026\n\nAsset,Date Acquired,Date Sold,Proceeds,Cost Basis\nBTC,2024-01-05,2026-06-06,6000.98,4000.12\n\nETH,soon,2026-06-06,6000.98,4000.12\n");
    expect(problems).toEqual(['Row 6: date acquired "soon" cannot be read as month/day/year']);
  });
  it("takes the first line with words when it knows no heading", () => {
    expect(headingRow(readCsv("\n\nWhat,When,How much\nETH,2026-06-06,6000.98"))).toBe(2);
    expect(headingRow(readCsv(""))).toBe(0);
  });
  it("takes the code from a file with the headings of Form 8949", () => {
    const text = "(a) Description of property,(b) Date acquired,(c) Date sold or disposed of,(d) Proceeds (sales price),(e) Cost or other basis,(f) Code(s) from instructions,(g) Amount of adjustment,(h) Gain or (loss)\n5 MSFT,01/03/2026,07/06/2026,2000.00,2250.00,W,250.00,0.00";
    expect(taken(text)).toEqual([[], [["5 MSFT", "2026-01-03", "2026-07-06", "2000.00", "2250.00", "W", "250.00"]]]);
    const code = (heading) => suggest(["Description", heading]).adjustment_code;
    for (const heading of ["Code", "Codes", "Code(s)", "Codes (f)", "(f) Code", "f. Code", "Adj. code", "Code or codes"]) expect(code(heading), heading).toBe(1);
    // These name the box on Form 1099-B, the security or the holding period.
    for (const heading of ["1099-B code", "Form 8949 code", "CUSIP code", "Term code", "Currency code"]) expect(code(heading), heading).toBe(-1);
  });
  it("refuses decimal commas and dates with the day first", () => {
    const [problems] = taken("Asset;Date Acquired;Date Sold;Proceeds;Cost Basis\nBTC;25/01/2024;2026-06-06;1.234,56;1.000,00");
    expect(problems).toEqual(['Row 2: date acquired "25/01/2024" cannot be read as month/day/year', 'Row 2: proceeds "1.234,56" cannot be read', 'Row 2: cost basis "1.000,00" cannot be read', "Row 2: there are no proceeds"]);
  });
});

describe("turning rows into sales", () => {
  const columns = { description: 0, acquired: 1, sold: 2, proceeds: 3, basis: 4, adjustment_code: -1, adjustment: -1 };

  it("rounds long decimals to cents and drops the time of day", () => {
    const { sales, problems } = toSales([["0.1 BTC", "2024-01-05T10:00:00Z", "1/9/2026 13:22", "$9,000.129", "4,500.125"]], columns, options);
    expect(problems).toEqual([]);
    expect(sales[0]).toMatchObject({ acquired: "2024-01-05", sold: "2026-01-09", proceeds: "9000.13", basis: "4500.13", kind: "digital", summary: false });
  });

  it("leaves an unknown cost blank and never calls it zero", () => {
    const { sales, problems } = toSales([["ETH", "various", "2/2/2026", "100", ""]], columns, options);
    expect(problems).toEqual([]);
    expect(sales[0].basis).toBe("");
  });

  it("stops on anything it cannot read, with the row number", () => {
    const { problems } = toSales([["ETH", "1/1/2025", "2/2/2025", "100", "50"], ["", "soon", "2/2/2026", "ten", "50"]], columns, options);
    expect(problems).toEqual(expect.arrayContaining([expect.stringContaining("Row 2: it was sold on 02/02/2025"), expect.stringContaining('Row 3: date acquired "soon"'), expect.stringContaining('Row 3: proceeds "ten"'), expect.stringContaining("Row 3: there is no description")]));
  });
});

describe("limits and repeated sales", () => {
  const header = "Asset,Date Acquired,Date Sold,Proceeds,Cost Basis";
  const sale = "Example,2025-01-02,2026-02-03,25.00,20.00";
  it("allows 5,000 data rows regardless of the title, header, blank rows or final newline", () => {
    for (const end of ["", "\n", "\r\n\r\n"]) {
      const rows = readCsv(["Export", "", header, "", ...Array(5000).fill(sale)].join("\n") + end);
      expect(checkRows(rows, headingRow(rows))).toBe("");
      rows.push(sale.split(","));
      expect(checkRows(rows, headingRow(rows))).toContain("5,000");
    }
    expect(checkRows(readCsv(header + "\n  \n"), 0)).toContain("no rows");
  });

  it("identifies the original row numbers and preserves each sale, including identical trades", () => {
    const rows = readCsv([header, sale, "", "Total,,,25,20", sale.replace("25.00,20.00", "25,20"), sale, sale.replace("20.00", "19")].join("\n"));
    const { pairs, sales, problems } = toSales(rows.slice(1), suggest(rows[0]), options);
    expect(problems).toEqual([]);
    expect(pairs).toEqual([[2, 5], [2, 6]]);
    expect(sales).toHaveLength(4);
  });

  it("distinguishes a missing cost from an explicit zero", () => {
    const rows = readCsv([header, sale.replace("20.00", "0"), sale.replace("20.00", "")].join("\n"));
    expect(toSales(rows.slice(1), suggest(rows[0]), options).pairs).toEqual([]);
  });
});
