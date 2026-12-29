// Ordinary situations that TaxVault once got wrong, or left without a word. Separate reviews found
// them and worked out each amount without the program. validation/situations.json holds the returns:
// `refund`, `owed` or `tax` is the right result, `stops` is what has to keep the return from being
// finished, and `finds` is what the person has to be told. Where someone typed something wrong,
// `instead` is what they do after they were told, and the right result is the one after that.
import { describe, expect, it } from "vitest";
import { merge } from "./cases.mjs";
import { json, run } from "./engine.mjs";
import { typed } from "./screen.mjs";

const situations = json("validation/situations.json");
const open = (result) => result.issues.filter((issue) => ["fix", "unsupported"].includes(issue.level)).map((issue) => issue.code);

describe("situations from the reviews", () => {
  it("each have an amount or a stop to check", () => {
    const idle = situations.filter((entry) => !["refund", "owed", "tax"].some((key) => key in entry) && !entry.stops?.length);
    expect(idle.map((entry) => entry.story)).toEqual([]);
  });
  it.each(situations.map((entry) => [entry.story, entry]))("%s", (_, { facts, stops = [], finds = [], instead, track, california, ...amounts }) => {
    const result = run(facts);
    expect(result.error).toBeUndefined();
    expect(open(result)).toEqual(stops);
    expect(result.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(finds));
    if (track) expect(result.residency.track).toBe(track);
    if (california !== undefined) expect(Number(result.california.summary.total_tax)).toBe(california);
    const { refund, owed, total_tax } = (instead ? run(merge(facts, instead)) : result).federal?.summary ?? {};
    const mine = { refund: Number(refund), owed: Number(owed), tax: Number(total_tax) };
    for (const key of ["refund", "owed", "tax"]) if (key in amounts) expect(mine[key], key).toBe(amounts[key]);
    // Everything these returns hold can be typed in from an empty page.
    expect(typed(facts)).toEqual(facts);
  });
});
