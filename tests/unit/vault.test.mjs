import { describe, expect, it } from "vitest";
import { lock, unlock } from "../../web/modules/vault.js";

const content = { facts: { tax_year: 2026, you: { first_name: "Ängström" } }, app: { checked: {} } };
const phrase = "correct horse battery staple";

describe("the saved file", () => {
  it("opens with the passphrase and gives back exactly what went in", async () => {
    expect(await unlock(await lock(content, phrase, 2026), phrase, 2026)).toEqual(content);
  });

  it("shows nothing about the person", async () => {
    const file = await lock(content, phrase, 2026);
    expect(file).not.toContain("ngstr");
    expect(JSON.parse(file).iterations).toBeGreaterThanOrEqual(600_000);
  });

  it("uses a new salt and nonce every time", async () => {
    const [a, b] = [JSON.parse(await lock(content, phrase, 2026)), JSON.parse(await lock(content, phrase, 2026))];
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
  });

  it("refuses a wrong passphrase, a changed byte and a changed header", async () => {
    const file = await lock(content, phrase, 2026);
    await expect(unlock(file, "correct horse battery stable", 2026)).rejects.toThrow("does not open");
    const parsed = JSON.parse(file);
    const flipped = { ...parsed, data: parsed.data.replace(/^./, (c) => (c === "A" ? "B" : "A")) };
    await expect(unlock(JSON.stringify(flipped), phrase, 2026)).rejects.toThrow("does not open");
    await expect(unlock(JSON.stringify({ ...parsed, iterations: 100_000 }), phrase, 2026)).rejects.toThrow("does not open");
  });

  it("refuses other years, other files and unsafe settings", async () => {
    const file = await lock(content, phrase, 2026);
    await expect(unlock(file, phrase, 2027)).rejects.toThrow("tax year 2026");
    await expect(unlock("not json", phrase, 2026)).rejects.toThrow("not a TaxVault file");
    await expect(unlock("{}", phrase, 2026)).rejects.toThrow("not a TaxVault file");
    await expect(unlock(JSON.stringify({ ...JSON.parse(file), iterations: 1 }), phrase, 2026)).rejects.toThrow("settings");
  });
});
