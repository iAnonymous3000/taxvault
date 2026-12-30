# Security policy

TaxVault handles tax data, so a privacy leak and a wrong result are both treated as security problems.

## Report privately

Use GitHub's private vulnerability reporting for this repository. If it is not available, contact the maintainer through GitHub before sharing details in public.

Please report these privately:

- any way for tax data to leave the browser, stay behind in it, or be read by another page
- weaknesses in the encrypted file
- a wrong tax result, or a situation that should stop the return and does not
- a way to get a finished packet without the review steps
- a way to enter something or to open a file in the demo, or to get a PDF from it without the mark "REVIEW COPY, DO NOT FILE"
- problems in a dependency, the build or the publish workflows

Include the commit, the steps to reproduce it, and what it affects. Use made-up data. Never send a real return, taxpayer number or document. The app can make a problem report with codes and counts only, under About.

## What TaxVault protects against

- **Network leaks.** The page's Content Security Policy allows background requests to its own files only. The part that reads PDFs is a worker. It starts from memory, so the policy holds for it too, even on a host that sends no security headers. The policy does not cover WebRTC, and in some browsers not `preconnect`, so a test checks that neither TaxVault nor its libraries have code for these. Browser tests fail if any request goes elsewhere. All files are loaded at the start and are the same for everyone, so the server of a website cannot tell from them which forms somebody needs. One browser test types in a whole return, compares it with its paper and makes the PDF with the internet switched off.
- **Other pages and people on your network.** The local server listens on 127.0.0.1, refuses other host names, and forbids framing.
- **Data left behind.** Answers are kept in the tab's session storage, which the browser holds in its own files until the tab is closed, and may restore if the tab is reopened. The Clear button removes them. They include names, dates of birth, income and the numbers of employers and businesses. What is typed on the File page, such as Social Security numbers, the home address and bank details, is held in memory only. The demo stores nothing.
- **A lost or stolen file.** Saved files use AES-256-GCM with a key derived from your passphrase (PBKDF2-SHA256, 600,000 rounds). The strength of the passphrase is what protects the file. There is no recovery.
- **Tampered libraries.** Third-party code is copied into the repository from locked versions and checked against checksums in continuous integration.

## What it cannot protect against

- malware, browser extensions or other people with access to your computer
- helpers in the browser that send what is on the page to their maker, such as translation and AI assistants
- the PDFs you make, including review copies and payment vouchers, which contain your taxpayer numbers and are not encrypted
- a copy of TaxVault that someone else changed or hosts

## Supported versions

Only the newest commit on `main` gets fixes. Tax rules change during the season, so use the newest version before you file.
