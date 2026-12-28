// Runs the browser build of the engine inside Node for tests.
import { readFileSync } from "node:fs";
import { evaluate, initSync, rule_sources } from "../../web/pkg/taxvault_wasm.js";

const root = new URL("../../", import.meta.url);
initSync({ module: readFileSync(new URL("web/pkg/taxvault_wasm_bg.wasm", root)) });

export const run = (facts) => JSON.parse(evaluate(JSON.stringify(facts)));
export const sources = () => JSON.parse(rule_sources());
export const read = (path) => readFileSync(new URL(path, root));
export const json = (path) => JSON.parse(read(path));
export const EXAMPLES = ["capital_loss", "family_two_children", "freelancer_crypto_california", "high_income_couple", "moved_to_california", "retired_couple", "single_parent_credits", "single_wages", "student_from_india", "student_with_treaty"];
export const example = (name) => json(`web/examples/${name}.json`);
/** Numbers no real person has. The Social Security Administration never issues 000. */
export const IDENTITY = {
  ssn: "000-12-3456", spouse_ssn: "000-65-4321", dependents: ["000-11-1111", "000-22-2222", "000-33-3333", "000-44-4444", "000-55-5555", "000-66-6666"],
  street: "100 Example Ave", apartment: "4B", city: "Fresno", state: "CA", zip: "93721", occupation: "Analyst", spouse_occupation: "Teacher",
  phone: "559-555-0100", email: "alex@example.com", routing: "121000248", account: "1234567890", account_type: "checking", passport: "X0000000", care_providers: ["00-0000000", "00-0000001", "00-0000002", "00-0000003"],
};
/** The same person with an address in another country and the less common answers. */
export const ABROAD = {
  ...IDENTITY, abroad: true, foreign_country: "India", foreign_province: "KA", foreign_postal: "560001",
  account_type: "savings", ip_pin: "123456", spouse_ip_pin: "654321", home_address: "1 Example Road, Bengaluru",
};
