# Au vol change rules

Read README.md and preserve the approved build brief. This is a standalone app: do not connect it to Daylight or reuse Daylight code.

- The Google Sheet is the single source of vocabulary truth. Spreadsheet ID: `1Uwq66DBWfeerlmUnZ9WYnPnYgzZvwJRv49L93DChtog`. Vocabulary sheet ID: `1878315182`. Locate by sheet ID, never name or position.
- Resolve columns by header name at runtime and rows by UUID. Hand-added rows receive IDs under the script lock. Never rewrite the whole sheet. Update only changed cells or append one row. Preserve custom columns, formatting, widths and unrelated tabs.
- Do not alter the original four columns during migration. Preserve the hidden migration backup. Verify original count and checksum. Backups are deleted only if their IDs were recorded as created by this app.
- Escape formula-leading user text. Store real date values with America/New_York timezone and `yyyy-mm-dd hh:mm` display.
- OpenAI and spreadsheet access belong only in Apps Script. Credentials belong in Script Properties or device IndexedDB, never source, Git history, frontend config, logs, screenshots or test fixtures. Do not echo OpenAI keys.
- Use the approved minimal feasible scopes: spreadsheets, script.external_request, script.scriptapp. The owner approved spreadsheets because currentonly cannot open the bound sheet from a web app.
- Preserve strict JSON translation output, current category choices, exact heard input, pending saves on failure, daily call count and the 15-minute sweep. No model calls while holding the sheet write lock.
- Translate the complete main input as one entry, including expressions, sentences and passages. Preserve sentence person, tense and clauses; do not extract a lemma from longer input. Dictionary formatting applies only to standalone vocabulary. Keep 2,000-character French/input/context/example and 4,000-character translation/literal limits aligned across capture, edit, retry, retranslation and recovery. No schema change is required for sentences.
- Preserve durable idempotency, write-ahead recovery and pending-merge aliases. Never clear the hidden sync history or receipts to resolve an error. A retry must never add another row or count the same lookup twice.
- Every local change must persist atomically in cache and outbox before rendering. Send operations in order. Do not drop failed operations silently. A stale list must not erase newer acknowledged or queued changes.
- Plain HTML/CSS/vanilla JavaScript ES modules, no framework, build step, runtime npm dependencies or CDN. Self-host fonts and icons. Never use innerHTML with data.
- Keep Catch, Library and Study as the only main tabs, bottom on phones and top on desktops. Preserve the specified palette, Atkinson font, safe areas, 44px targets, focus rings and reduced motion.
- Script ID: `1Mta9eCmQjug14dhcvADYrj5yZ-YPcpH_3ugMIREPDiBi2rdf5i8eaydO`.
- Permanent deployment ID: `AKfycbx2EZoIEDDoxp6CpDNzwsXu9Ssy6tijy9Gxdf8WNWH36-AucMohfj8dm-O0U5arOTrl9Q`. Always use `clasp deploy --deploymentId ...` with this ID. Never change the web app URL.
- GitHub repository: `livlisko/au-vol`; Pages publishes root of `main`. Every completed change must be published live and checked. A local-only fix is not done.
- Increment JS/CSS filename versions and service-worker cache on frontend releases. Update all imports and shell assets. Keep index network-first.
- Run meaningful Node tests, inspect phone and desktop UI, and verify production behavior. Use synthetic data outside production for general QA. Live smoke data is temporary and must be cleaned up. Never claim a live check passed without observing it.
