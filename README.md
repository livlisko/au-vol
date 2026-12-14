# Au vol

Catch French words, expressions and complete sentences while watching TV, then browse and study them on iPhone and Mac.

- App: https://livlisko.github.io/au-vol/
- Source: https://github.com/livlisko/au-vol
- Data: [vocabulary spreadsheet](https://docs.google.com/spreadsheets/d/1Uwq66DBWfeerlmUnZ9WYnPnYgzZvwJRv49L93DChtog/edit?gid=1878315182), tab ID `1878315182`
- Apps Script: https://script.google.com/d/1Mta9eCmQjug14dhcvADYrj5yZ-YPcpH_3ugMIREPDiBi2rdf5i8eaydO/edit
- Permanent deployment ID: `AKfycbx2EZoIEDDoxp6CpDNzwsXu9Ssy6tijy9Gxdf8WNWH36-AucMohfj8dm-O0U5arOTrl9Q`
- Local project: `~/Documents/ChatGPT/Au Vol`

## How it works

Plain HTML, self-hosted Atkinson Hyperlegible fonts, CSS, and JavaScript ES modules are served by GitHub Pages. There is no build step, framework, CDN, or runtime npm dependency. The repository is public because the account's GitHub plan does not support private-repository Pages. It contains no credentials or personal vocabulary.

IndexedDB stores the device's cache, settings and ordered outbox. Every change is committed locally before sending. POST requests use `text/plain;charset=utf-8` to avoid CORS preflight. The Apps Script backend authenticates the app access token, translates using OpenAI, and changes only the appropriate spreadsheet cells. The spreadsheet is the source of truth. Manual spreadsheet edits are picked up on refresh; unsent local changes remain protected.

Offline and temporarily failed operations retry after 2, 5, 15 and 60 seconds, then on the next open/foreground/reconnection. Validation errors stay in Settings for review. Failed translations are saved as pending and retried by a 15-minute trigger. A durable operation history makes retries safe even after the six-hour result cache expires, including a lost response after a duplicate lookup.

## Capture words and sentences

Paste the text you want to learn in the main Catch field: a word, an expression, a sentence or a short passage, up to 2,000 characters. Au vol keeps and translates the complete input as one entry. For full sentences it preserves pronouns, tense and all clauses; it does not extract a dictionary word from the passage. Standalone vocabulary still gets normal dictionary forms and noun articles.

Use Add the line only for extra context around a smaller target. On a keyboard, Enter translates and Shift+Enter adds a line break. Longer entries wrap in Catch, Library, the editor and Study. They use the same Sheet columns and sync flow as individual words; no migration is needed.

## Spreadsheet safeguards

The vocabulary tab is always found by numeric sheet ID. Columns are resolved by header name and rows by UUID. Manual rows without an ID receive one on the next read under a lock. User text starting with `=`, `+`, `-`, or `@` is escaped before writing. Dates are real date values displayed as `yyyy-mm-dd hh:mm`, with the spreadsheet and script set to America/New_York.

Setup first duplicates the original tab as hidden `Backup before Au vol`, then adds the new headers and metadata. It verifies the original 148-row count and SHA-256 checksum of the first four columns, including formulas. Failure restores the original contents cell by cell and stops. Existing word, translation, example and category values are never rewritten during migration.

The hidden `Au vol sync history` tab stores operation receipts and merge aliases. Its numeric sheet ID is kept in Script Properties. This is technical retry history, not a second vocabulary database. Keep it intact: it protects against duplicate rows and double-counted lookups. A small write-ahead journal in Script Properties recovers interrupted writes. Neither history nor logs contains API keys or app tokens.

Weekly backups copy only the vocabulary tab to hidden `Backup yyyy-mm-dd` tabs. The script retains the newest four backups it created, identified by stored IDs. It never deletes the migration backup or unrelated tabs.

## Initial setup

Install the deployment CLI (`npm install -g @google/clasp`), sign in with `clasp login`, and enable the [Apps Script API](https://script.google.com/home/usersettings) for the spreadsheet owner's Google account. GitHub CLI sign-in is `gh auth login`.

In the Apps Script editor, open Project Settings → Script Properties and add:

| Property | Value |
| --- | --- |
| `OPENAI_API_KEY` | Paste the OpenAI key directly here, never in chat or source code |
| `APP_TOKEN` | A private random value of at least 32 characters; setup generates one if absent |
| `OPENAI_MODEL` | Defaults to `gpt-6-luna` |
| `DAILY_LIMIT` | Defaults to `400`, counting actual API attempts, including retries |

Select `setupAuVol` in the editor's function dropdown and click Run. Approve the Google permissions. This performs the verified migration and installs the pending sweep and weekly backup triggers. Re-running completed setup is safe and does not repeat migration.

The owner approved replacing `spreadsheets.currentonly` with `spreadsheets`: Google's web-app runtime cannot use a bound spreadsheet's active-container shortcut, and `openById` requires the full Sheets scope. The code fixes the spreadsheet ID and vocabulary tab ID. The other scopes are only `script.external_request` and `script.scriptapp`.

In OpenAI Platform, set a monthly hard spend limit on the Au vol API key, or a project monthly spend limit under Settings → Limits with hard-limit enforcement. Budget exhaustion leaves captures pending instead of losing them. Give the key an expiration date and replace it in Script Properties before it expires. See [OpenAI project and key limits](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform).

## Install and connect

Open the app and paste the private app access key, then tap Connect. Browser links can also use `#key=YOUR_PRIVATE_APP_TOKEN`; the app stores the key and immediately removes it from the address bar. Do not share such links.

- **iPhone:** open the app in Safari, tap Share, then Add to Home Screen. Open the installed Au vol icon and paste the access key there.
- **Mac:** in Safari, open the app, then choose File → Add to Dock. Open Au vol from the Dock and paste the access key there.

Installed apps can have storage separate from Safari. Both devices use the same app access key and spreadsheet. Clearing storage removes the local cache and key; reconnect to rebuild the cache from the sheet. Unsent offline changes must sync before clearing storage.

## Redeploy

Always test first:

```sh
node --test tests/*.test.*
```

For backend changes, from `apps-script/`:

```sh
clasp push --force
clasp deploy --deploymentId AKfycbx2EZoIEDDoxp6CpDNzwsXu9Ssy6tijy9Gxdf8WNWH36-AucMohfj8dm-O0U5arOTrl9Q --description 'Describe this release'
```

Never create a replacement deployment: updating the recorded ID keeps the endpoint stable. `--force` updates the reviewed manifest; it is not a permission to overwrite unrelated projects.

For frontend changes, increment the JavaScript/CSS filename version suffixes, update every import, `index.html`, the shell list and cache version in `sw.js`. Keep `index.html` network-first. Then commit and push to `main`; GitHub Pages publishes from the root of that branch. Check the Pages build and live URL. A local-only change is not complete.

The production endpoint is the public deployment URL in `js/config-v2.js`. That file contains no credential. Local browser testing may use an external temporary mock server, but mock endpoints, synthetic fixtures, test keys, screenshots and private files must never replace production configuration.

## Rotate the access key

Generate a fresh cryptographically random token of at least 32 characters. Set `APP_TOKEN` in Script Properties. No deployment is needed. Open Settings → Change access key on every device and connect with the new value. Old tokens stop working immediately, while queued changes remain on the device until it reconnects.

Rotate `OPENAI_API_KEY` directly in Script Properties and revoke the old API key in OpenAI Platform. Never put either secret in Git, logs, issue comments or screenshots.

If translations remain pending, run `checkAuVolTranslation` from the owner's Apps Script editor. It uses synthetic input and reports only safe HTTP/error metadata and validation booleans, with no key, raw response or vocabulary. It is not a public web-app action. Check API credits, key permissions and the configured model against that result.

## Change the model or daily limit

Edit `OPENAI_MODEL` or `DAILY_LIMIT` in Script Properties. No code edit or deployment is needed. Choose a Responses API model supporting strict JSON schema output and low temperature. The current default uses reasoning effort `none` for fast French corrections. `DAILY_LIMIT=0` saves captures as pending without calling OpenAI.

## Add a category

Type it in the Category column, or choose New category while editing a word in Library. Non-empty categories present in the sheet become the allowed model categories automatically. Existing subtitle colors stay fixed; additional categories cycle through the color palette.

## Verification

Tests use Node's built-in runner and an in-memory sheet adapter. They cover migration and rollback, reordered columns/sorted rows, capture, dedupe, retries across cache expiration, crash recovery, pending sweeps, formula escaping, daily limits, manual edits, backup ownership, local-first storage, ordered retries and refresh races.

The release smoke procedure runs from the published app origin: ping, capture `au vol test`, confirm it in list, delete it, verify the starting row count and original four-column data are restored. Actual release results are recorded in `VERIFICATION.md`.
