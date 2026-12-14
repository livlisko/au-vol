# Au vol release verification

## Sentence support — December 14, 2026

- Released app/server 1.1.0. Apps Script deployment version 7 uses the same permanent URL. GitHub Pages successfully built implementation commit `52d264049bd0a69add3031b1371cf7d12ca47bb6`.
- All 96 Node tests passed: 60 backend and 36 client. Independent review, syntax/asset checks, whitespace checks and a credential scan passed. Tests cover full-target translation, collapse protection before dedupe, punctuation-only repeated-context differences, long edits/recovery, and safe alternative selection on a duplicate result.
- Synthetic browser QA verified multiline capture, Enter versus Shift+Enter, whole-entry Library editing and flashcard reveal. Longer text wrapped without horizontal overflow at phone and desktop widths. The v1 assets remain unchanged, and IndexedDB schema/storage are unchanged.
- Live testing verified a three-sentence, 280-character capture from the published origin. All French clauses and the complete English translation persisted in one row, with no repeated Example. A separate short conjugated sentence retained its person and mood. Both temporary entries were removed.
- Repaired the reported full-passage capture in its existing row. Its ID, original Heard as, Added, lookup count and study history were preserved. A before/after comparison confirmed the other 149 entries were unchanged and the final vocabulary count remained 150, with no extra test entries.
- The repaired entry appeared correctly in live Library and Study. Screenshots were inspected at 375×812 and 1280×900; no horizontal overflow. Settings showed app/server 1.1.0, zero waiting operations and no error. Browser console warnings/errors: none.
- Reloading an existing v1 browser page loaded the v2 frontend successfully. An already-open installed page needs a reload or complete close/reopen to receive the new multiline field; merely foregrounding a retained page may keep the old frontend. Physical-device installation was not retested.

The earlier release verification below is retained as historical evidence.

## Local verification

- 78 Node tests passed using the built-in runner and in-memory spreadsheet adapters, including UTF-8 journal chunk boundaries, complete recovery, safe owner diagnostics and spreadsheet-call optimizations.
- Independent source review completed. Material findings were fixed and regression tested: stale refreshes, pending-merge aliases, delayed Undo, manual Sheet changes, deliberately separate meanings, missing-row recovery and backup ownership.
- JavaScript syntax and all HTML/service-worker asset references passed.
- Secret scan passed: no app token, OpenAI key or GitHub credential in the project.
- CUA in-app browser checked a synthetic local backend at 375×812 and 1280×900. Capture, uncertain alternatives, accent-insensitive search, detail editing, adding a category, flashcard reveal/completion and Settings worked. Relevant browser console errors: none.
- A simulated connection failure retained a capture through reopening. Reconnecting synced the same capture ID once. Duplicate lookup kept the existing card, Save separately created another entry, and Undo removed only that new entry. These checks used synthetic data only.
- Visual direction: generated three-screen concept following the brief. Compared subtitle hierarchy, palette, typography, spacing, category color edges and responsive navigation. The brief overrides illustrative sample content in the concept.
- Concept and final phone/desktop screenshots were inspected with the image viewer. No horizontal overflow at 375px. Intentional differences: valid register labels from the brief, compact labels instead of repeated field headings, and top navigation on desktop.

## Production verification

Apps Script deployment: `AKfycbx2EZoIEDDoxp6CpDNzwsXu9Ssy6tijy9Gxdf8WNWH36-AucMohfj8dm-O0U5arOTrl9Q`, version 6. The original deployment URL is unchanged.

GitHub Pages built commit `f6e4e50e16afc60f3438d58ea32035b2d0002053` successfully. The live site returned HTTP 200. Google deployment metadata confirms WEB_APP, ANYONE_ANONYMOUS and USER_DEPLOYING. All 23 published shell assets matched the local files; manifest paths, content types and icon dimensions passed.

Owner authorization and setup completed on December 10, 2026. The migration preserved all 148 rows and the original four-column checksum. Authenticated production ping returned HTTP 200 and server version 1.0.0.

From the published GitHub Pages origin, connected successfully, viewed all 148 Library entries, captured `au vol test`, confirmed its pending row, and deleted it. This intentionally exercised missing-API-key recovery. A subsequent authenticated verification returned 148 rows and matching original/current checksum `Ly_q5mfGrnSvG9OnQwmDB2-xNQGHp2FkTOCOHEc3IxE`. The temporary row was cleaned up.

Live Library at 375px had no horizontal overflow. Live Study revealed a real card correctly, and Settings reported zero waiting operations, no error, and matching app/server versions. Original rows were not edited or graded in these checks.

OpenAI configuration, available API credits, key expiration and monthly hard spend limit were verified privately. The owner diagnostic returned HTTP 200 with every structured field valid. Credentials and account billing details are not included in this repository.

The complete successful smoke flow ran from the published GitHub Pages origin:

1. Captured `au vol test`; the response corrected it to `au vol` with translation, literal meaning, register, allowed category and example. An authenticated list read confirmed the saved row and metadata.
2. Edited that temporary entry's example in the app and marked it Known in Study. Readback confirmed both writes and Last studied.
3. Changed only the temporary row's Example cell directly through the Sheets connector; verified it appeared in the app after refresh. The original 148 rows were not edited or graded.
4. Captured the same phrase again in deployment version 6. It reused the existing row and displayed Looked up 2 times, preserving the manual edit.
5. Replayed the original capture ID twice against the live endpoint. Both replies preserved the same row, lookup count and manual example.
6. Deleted the temporary entry in the app. The Library returned to 148 words, zero waiting operations and Synced. Final authenticated verification returned 148 rows and the identical original/current checksum recorded above.

Live Catch, Library, Study and Settings were checked at phone and laptop widths. Both installed time triggers were visible, and the pending sweep had executed successfully. Native installation on the user's physical iPhone and Mac Dock has not been performed; the manifest, self-hosted assets and responsive browser behavior were verified.

Performance limitation: Google execution logs measured the successful capture at 7.878 seconds and the subsequent optimized duplicate capture at 7.939 seconds, plus browser/network overhead. List reads took about 2.3–2.7 seconds end to end. Optimistic local saves render immediately, but translated results do not yet meet the brief's two-second target. Workbook reuse, adjacent-cell batching and linear UTF-8 journal chunking reduce avoidable service work while preserving durable retries and fresh header/row lookups.
