// The saved file: AES-256-GCM with a key stretched from the passphrase by PBKDF2. It opens
// only with the passphrase, and there is no way to recover one.

const ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 12;

const encode = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function keyFor(passphrase, salt, iterations) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** The header is authenticated too, so nobody can weaken the settings without breaking the file. */
const headerBytes = ({ format, version, tax_year, kdf, iterations, salt, cipher, iv }) =>
  new TextEncoder().encode(JSON.stringify({ format, version, tax_year, kdf, iterations, salt, cipher, iv }));

export async function lock(content, passphrase, taxYear) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const file = {
    format: "taxvault", version: 2, tax_year: taxYear, kdf: "PBKDF2-SHA256", iterations: ITERATIONS,
    salt: encode(salt), cipher: "AES-256-GCM", iv: encode(iv),
  };
  const key = await keyFor(passphrase, salt, ITERATIONS);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: headerBytes(file) }, key, new TextEncoder().encode(JSON.stringify(content)));
  return JSON.stringify({ ...file, data: encode(new Uint8Array(data)) });
}

export async function unlock(text, passphrase, taxYear) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("This is not a TaxVault file.");
  }
  if (file?.format !== "taxvault" || file.version !== 2 || typeof file.data !== "string") throw new Error("This is not a TaxVault file from this version.");
  if (file.tax_year !== taxYear) throw new Error(`This file is for tax year ${file.tax_year}. This version prepares ${taxYear}.`);
  if (!(file.iterations >= 100_000 && file.iterations <= 10_000_000)) throw new Error("This file has settings that TaxVault does not accept.");
  try {
    const key = await keyFor(passphrase, decode(file.salt), file.iterations);
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(file.iv), additionalData: headerBytes(file) }, key, decode(file.data));
    return JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw new Error("That passphrase does not open this file, or the file is damaged.");
  }
}
