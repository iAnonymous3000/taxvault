// The page about privacy makes promises. These tests read the source of the app for anything that
// would break them without a visible mistake.
import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { visitors } from "../../web/modules/privacy.js";
import { read } from "./engine.mjs";

const NAMES = ["app.js", ...readdirSync(new URL("../../web/modules/", import.meta.url)).map((name) => `modules/${name}`)];
const using = (pattern) => NAMES.filter((name) => pattern.test(read(`web/${name}`).toString()));

it("loads files in one place, where all of them are loaded at the start", () => {
  // The store needs the list of forms before there is a page.
  expect(using(/\bfetch\(/)).toEqual(["modules/files.js", "modules/store.js"]);
  expect(using(/\bimport\(|\bnew \w*Worker\b/)).toEqual(["modules/files.js"]);
});

it("takes no picture from a file, which would load with the first use", () => {
  const addresses = [...read("web/app.css").toString().matchAll(/url\("([^"]*)/g)].map((match) => match[1]);
  expect(addresses.length).toBeGreaterThan(3);
  expect(addresses.filter((address) => !/^(vendor\/fonts\/|data:)/.test(address))).toEqual([]);
});

it("has no other way to send something or to leave something behind", () => {
  expect(using(/XMLHttpRequest|WebSocket|WebTransport|EventSource|sendBeacon|RTCPeerConnection|serviceWorker|window\.open|localStorage|indexedDB|\bcaches\b|document\.cookie/)).toEqual([]);
  expect(using(/sessionStorage/)).toEqual(["modules/store.js"]);
});

it("has no code for a connection that the rule in the page does not cover, and neither do its libraries", () => {
  const shipped = readdirSync(new URL("../../web/", import.meta.url), { recursive: true }).filter((name) => /\.(m?js|html)$/.test(name));
  expect(shipped).toContain("vendor/pdfjs/pdf.worker.min.mjs");
  // WebRTC connects browsers directly. The other two only prepare a connection, but the name of a site can carry something too.
  expect(shipped.filter((name) => /RTCPeerConnection|preconnect|dns-prefetch/.test(read(`web/${name}`).toString()))).toEqual([]);
});

it("switches the browser's spelling check off in every box for text", () => {
  // Chrome does not take this from the page around a box, so each one needs it.
  const boxes = NAMES.flatMap((name) => read(`web/${name}`).toString().split("\n")).filter((line) => /<(input|textarea)\b/.test(line) && !/type="(checkbox|radio|file)"/.test(line));
  expect(boxes.length).toBeGreaterThan(8);
  expect(boxes.filter((line) => !line.includes("spellcheck=${false}"))).toEqual([]);
});

it("says who sees a visit, on a website and on one's own computer", () => {
  for (const hostname of ["127.0.0.1", "localhost"]) expect(visitors({ hostname, host: `${hostname}:4173` })).toContain("no website sees your visit");
  const online = visitors({ hostname: "tax.example", host: "tax.example" });
  for (const words of ["tax.example", "IP address", "do not see what you type"]) expect(online).toContain(words);
  expect(online).not.toContain("GitHub");
  // The demo is on GitHub Pages, whose owner says that it keeps the address of every visitor.
  expect(visitors({ hostname: "someone.github.io", host: "someone.github.io" })).toContain("GitHub, which says that it keeps the IP address");
});
