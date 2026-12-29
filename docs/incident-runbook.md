# If something is wrong with a published build

Use this when a build that other people can reach may give a wrong tax result, misses a situation it should stop on, or exposes data. The demo counts too, also when somebody can enter something in it or gets a PDF without its mark.

## First hour

1. Take the page down. In the repository settings, under Pages, unpublish the site. A wrong tax result is worse than no page.
2. Write down who reported it, when, the commit that was live, and what a user would have seen.
3. If data could have left the browser, treat it as a security incident and follow [SECURITY.md](../SECURITY.md).

## Find out who is affected

- Which result is wrong, by how much, and in which direction.
- The first commit with the problem. `git bisect` with a failing test is the quickest way.
- Whether it changes filed returns. TaxVault keeps no record of its users, so you cannot contact them. A notice on the page and in the repository is the only way to reach them.

## Fix it

1. Add a test that fails because of the problem.
2. Fix it, then run `npm run check` and the comparisons in `validation/`.
3. Look for the same mistake elsewhere. A misread line number is rarely alone.
4. Go through the [release checklist](release-checklist.md) again. The earlier approval no longer counts.

## Tell people

Publish a short notice that says which returns were affected, how to recognize them, and what to do. For a filed return that is usually Form 1040-X. Keep the notice up for at least three years, the usual time to correct a return.

## Afterwards

Write down why the tests and the review missed it, and change the process, not only the code.

## Who answers

- Owner of the published page: not named yet
- Backup: not named yet
