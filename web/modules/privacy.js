// The page about privacy: a test that anyone can do, what TaxVault promises, what it cannot promise,
// and the privacy policy. When what TaxVault does with data changes, change this text and its date.

import { html, useEffect, useState } from "../vendor/ui.js";
import { demo } from "./demo.js";
import { files, loadMissing, watchFiles } from "./files.js";
import { plural } from "./values.js";

const CHANGED = "December 29, 2026";
const SOURCE = html`<b class="web-address">github.com/iAnonymous3000/taxvault</b>`;

/** This copy is served by the person's own computer, as in the README, and not by a website. */
const isOwn = ({ hostname }) => ["127.0.0.1", "localhost"].includes(hostname);

/** Who can see that somebody uses this copy. */
export const visitors = (place) => (isOwn(place)
  ? "This copy comes from your own computer, so no website sees your visit."
  : `This copy comes from the server at ${place.host}. Whoever runs it sees what the server of every website sees: the IP address of your connection, the time, and the kind of browser you use.${place.hostname.endsWith(".github.io") ? " This server belongs to GitHub, which says that it keeps the IP address for security." : ""} They do not see ${demo ? "which example you open" : "what you type or which forms you need"}.`);

/** What is true of the demo only. TaxVault Estimate was at the same address before, and could keep a draft. */
const demoOnly = () => [
  ["You cannot enter anything.", "", "So there is nothing about your taxes in this demo that anyone could see, keep or lose. All the people in it are made up."],
  ["It stores nothing in your browser.", "", "When you load the page again, it starts with the first example. Only the history of your browser lists the pages you opened."],
  ["Who sees your visit", "", visitors(location)],
  ["Did you use TaxVault Estimate here before?", "", `That older version could keep a draft with your numbers in this browser. The demo neither reads nor removes it. To remove it, delete the data of ${location.host} in the settings of your browser. This also deletes what other pages at this address keep.`],
];

/** What is said first, the rest of it, and how to check it. */
const PROMISES = [
  ["What you type stays on your device.", "Nobody who makes or hosts TaxVault gets it.", "Do the test above with your own return."],
  ["Everyone loads the same files, all at the start.", "So nobody can tell from them which forms you need.", "Watch the network list of your browser, as described above. It ends when all files are here."],
  ["Social Security numbers, your address and bank details go into your PDFs and nowhere else.", "They are not even in your encrypted file.", "Fill in the File page, then reload it. Those boxes are empty again."],
  ["Your saved file opens only with your passphrase.", "TaxVault keeps no copy of the passphrase and has no other way in.", "Open the file in a text editor. Apart from a few settings, it is scrambled."],
  ["Clear removes your whole return from this tab.", "", "Press Clear, then reload. TaxVault starts empty."],
  ["No account, no cookies, no tracking and no ads.", "", "There is nothing to sign up for. The developer tools of your browser show no cookies from TaxVault."],
];

/** What can go wrong, how, and what to do about it. */
const LIMITS = [
  ["Other programs on your device.", "Viruses, browser extensions and keyboard apps can read along.", "Use your own device and keep it up to date. A private window usually runs without extensions."],
  ["Helpers in your browser.", "Translation, online spelling checks and AI assistants can send what is on this page to the company behind them. Syncing can send the list of pages you opened.", "TaxVault asks the browser to leave its spelling check off. Do not use the other helpers here, or work with the internet off."],
  ["The browser’s own files.", "Browsers keep the answers of an open tab on the disk, and can bring back a closed tab. The history lists the pages you opened.", "Press Clear when you are done. On a shared computer, work in a private window."],
  ["Your PDFs.", "They hold your names, numbers and income, and they are not encrypted. Review copies and payment vouchers too.", "Keep them where only you can open them, and do not send them by email. Your device may copy downloads to a cloud service, such as iCloud Drive."],
  ["A lost passphrase.", "Nobody can open your file without it.", "Write it down and keep it in a safe place."],
  ["A changed copy of TaxVault.", "Anyone may change the source code and put the result online, and a website can change from one visit to the next.", "Use only a copy from a place you trust, and do the test above each time."],
  ["Mistakes in TaxVault.", "No independent expert has checked these promises yet.", "Do the test above in a private window. It protects you even if something on this page is wrong."],
];

const PLACES = [
  ["Your answers,", "with names, dates of birth, income and the numbers of employers", "In this tab and in the browser’s own files. Press Clear to remove them, because a browser can bring back a tab that was only closed."],
  ["What you type on the File page:", "Social Security numbers, your address, bank details", "Only in the memory of this tab, until you reload it, close it or press Clear."],
  ["A document that you open beside a form", "", "Only in the memory of this tab, until you close the document, press Clear or close the tab."],
  ["The encrypted file and the PDFs", "that you save", "Where your browser puts downloads, until you delete them."],
  ["A problem report", "", "On the screen only. It has codes and counts, without names, dates or amounts. Nobody gets it unless you send it."],
];

const policy = () => [
  ["What TaxVault collects", "", "Nothing. Your return is worked out in your browser. TaxVault does not send your answers, your documents, your file or your PDFs to the people who make it, or to anybody else. So there is nothing that they could sell, share, lose or be made to hand over."],
  ["Cookies and tracking", "", "None. TaxVault measures nothing, shows no ads and loads nothing from other companies. A “Do Not Track” setting changes nothing, because there is nothing to switch off."],
  ["Who sees that you use it", "", visitors(location)],
  ["When you file", "", "You send the return yourself, to the IRS or through a filing service. From then on, their privacy rules apply."],
  ["Your rights", "", "You can see, correct and delete everything yourself, in this tab and in your own files. The people who make TaxVault cannot do it for you, because they have nothing of yours."],
  ["Changes", "", `This text was last changed on ${CHANGED}. Every version stays in the public history of the source code.`],
  ["Questions and problems", "", html`The file SECURITY.md at ${SOURCE} says how to report a problem. Never send a real return or a taxpayer number.`],
];

/** Two things that belong together, side by side where there is room. */
const pairs = (list) => html`<dl class="pairs">${list.map(([title, more, answer]) => html`<div><dt><b>${title}</b> ${more}</dt><dd>${answer}</dd></div>`)}</dl>`;

/** Whether the test can start, on lines like those of a form. */
function Ready() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const again = () => redraw((count) => count + 1);
    const stop = watchFiles(again);
    window.addEventListener("online", again);
    window.addEventListener("offline", again);
    again();
    return () => {
      stop();
      window.removeEventListener("online", again);
      window.removeEventListener("offline", again);
    };
  }, []);
  const missing = files.needed - files.here;
  const line = (label, value) => html`<li class="line"><div class="line-row"><span class="line-label">${label}</span><span class="line-amount">${value}</span></div></li>`;
  return html`<div class="strip">
    <ul class="lines plain">
      ${line("Files that TaxVault needs", files.needed)}
      ${line("Files that are here", files.here)}
      ${line("Internet, as your browser reports it", navigator.onLine ? "On" : "Off")}
    </ul>
    <p role="status"><b>${files.loading ? "Still loading. Please wait." : missing ? `${plural(missing, "file")} did not load. Check your internet connection and try again.` : navigator.onLine ? "All files are here. You can switch the internet off now." : "All files are here, and the internet is off. You can start."}</b></p>
    ${!files.loading && missing > 0 && html`<p><button type="button" class="line-button" onClick=${loadMissing}>Try again</button></p>`}
  </div>`;
}

export function PrivacyPage() {
  return html`
    ${demo && html`<section class="block"><h2>This demo</h2>${pairs(demoOnly())}</section>`}
    <section class="block"><h2>Check it yourself</h2>
      <p>You do not have to take TaxVault’s word for ${demo ? "what this demo does" : "anything on this page"}. While the internet is off, nothing can be sent. ${demo ? "The demo works without it too. Try it:" : "So do your return with the internet off:"}</p>
      <div class="test">
        <ol>
          <li>Wait until all files are here.</li>
          <li>Switch the internet off. On a computer, turn off Wi-Fi and unplug the network cable. On a phone, turn on airplane mode and check that Wi-Fi is off. To be sure, try another website in a new tab. It must not load.${!isOwn(location) && " Do not reload this page while the internet is off."}</li>
          ${demo ? html`<li>Open <a href="#/start">an example</a>, read the return and make a review copy on the File page. Then switch the internet on again.</li>` : html`<li>Do your return, make the PDF and save your file. Or try it first with <a href="#/start">an example</a>.</li>
          <li>Press Clear, which is under Steps on a small screen, and close this tab. Only then switch the internet on again.</li>`}
        </ol>
        <${Ready} />
      </div>
      <p>This shows that ${demo ? "the demo works" : "TaxVault can do the whole return"} without sending anything. ${!demo && "The last step counts, because the tab keeps your answers until then. A private window is safest: when you close all private windows, the browser deletes everything that a page has stored. "}The test does not show what other programs on your device do.</p>
      <details><summary>If you know the developer tools of your browser</summary><ul>
        <li>Open the network list and reload this page. TaxVault loads its own files and nothing else. After the last one, only lines that begin with “data:” or “blob:” can follow. They come from this tab and not from the internet.</li>
        <li>Open the list of what this site has stored. ${demo ? "The demo adds nothing to it. An entry that begins with “taxvault:” is from TaxVault Estimate, and another page at this address may have left others." : "There is at most one entry, in the session storage. It holds your answers, without anything that you typed on the File page. Clear removes it."}</li>
        <li>The first lines of the page hold a rule for the browser, the Content-Security-Policy. It makes the browser refuse background requests to other sites, also from the part that reads PDFs. It does not cover WebRTC, the technique of video calls, and in some browsers it does not cover a connection that a page only prepares. A test checks that neither TaxVault nor its libraries have code for these.</li>
        <li>The source code is open, at ${SOURCE}. Its tests do a whole return with the internet off, in the engines of Chrome, Firefox and Safari, each time the code changes.</li>
      </ul></details>
    </section>
    <section class="block"><h2>What ${demo ? "the full version" : "TaxVault"} promises</h2><p class="intro">${demo && "From here on, this page is about the full version, in which people do their own return. It is not on a website yet. The privacy policy at the end is for this demo too. "}Each promise comes with a way to check it.</p>${pairs(PROMISES)}</section>
    <section class="block"><h2>What it cannot promise</h2><p class="intro">Each limit comes with what you can do about it.</p>${pairs(LIMITS)}</section>
    <section class="block"><h2>Where your data is</h2>${pairs(PLACES)}</section>
    <section class="block"><h2>Privacy policy</h2>${pairs(policy())}</section>`;
}
