---
name: verify
description: Prove that a change to Docket is safe to release. Use after any edit to index.html, sw.js, the manifest or apps-script/Code.gs, before a commit, and whenever asked whether Docket still works.
---

# Verify a change to Docket

1. After any edit to the script in `index.html`, run `node test/policy.js`. The security policy names the script by its hash, and the app does not start while they differ.
2. While working, run the quick tests: `node test/run.js`, about 20 seconds. Before a commit that will be released, run `node test/run.js all`, about 5 minutes more. They need Node, Playwright, Chrome (or `CHROME_PATH`) and openssl, and never contact a real sheet.
3. The run must end with `ALL TESTS PASS`. A failure is a fault in the app until shown otherwise: find the cause before touching a test. A check that passes on a second try is a fault too, in the app or in the test. Never loosen a check to get past it.
4. If the change adds or alters behaviour, add a check: `test/backend.test.js` for `Code.gs`, `test/app.test.js` for saving, syncing, offline and safety, `test/e2e.js` for screens. Then break the new behaviour on purpose, run `node test/policy.js`, see that check fail, restore it and run it again. A check never seen to fail proves nothing.
5. If the change can be seen, take a screenshot of the screens it touches on a phone (390 px) and a desktop (1280 px), in light and dark, and look at them.
6. If `Code.gs` changed, tell the owner that he has to paste it into the sheet's script and publish a new version; the app and the script are released apart.
7. Report what ran, how many checks passed, anything that failed, and what was not covered.

One area alone, by part of its name: `node test/app.test.js offline`. One part alone: `node test/run.js backend`.

## What these tests cannot see

- Google itself. `Code.gs` is the real file, but Sheets, Calendar and the web app address are stand-ins; after a change to it, sync a real device once.
- Safari and a real iPhone: the home-screen app, the on-screen keyboard, haptics.

Test data is made up and uses names such as "Task A". Never put a real name, place, address or key in a test.
