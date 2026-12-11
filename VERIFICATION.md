# Au vol release verification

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
