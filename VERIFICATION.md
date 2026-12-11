# Au vol release verification

## Local verification

- 71 Node tests passed using the built-in runner and in-memory spreadsheet adapters, including UTF-8 journal chunk boundaries and complete recovery.
- Independent source review completed. Material findings were fixed and regression tested: stale refreshes, pending-merge aliases, delayed Undo, manual Sheet changes, deliberately separate meanings, missing-row recovery and backup ownership.
- JavaScript syntax and all HTML/service-worker asset references passed.
- Secret scan passed: no app token, OpenAI key or GitHub credential in the project.
- CUA in-app browser checked a synthetic local backend at 375×812 and 1280×900. Capture, uncertain alternatives, accent-insensitive search, detail editing, adding a category, flashcard reveal/completion and Settings worked. Relevant browser console errors: none.
- A simulated connection failure retained a capture through reopening. Reconnecting synced the same capture ID once. Duplicate lookup kept the existing card, Save separately created another entry, and Undo removed only that new entry. These checks used synthetic data only.
- Visual direction: generated three-screen concept following the brief. Compared subtitle hierarchy, palette, typography, spacing, category color edges and responsive navigation. The brief overrides illustrative sample content in the concept.
- Concept and final phone/desktop screenshots were inspected with the image viewer. No horizontal overflow at 375px. Intentional differences: valid register labels from the brief, compact labels instead of repeated field headings, and top navigation on desktop.

## Production verification

Apps Script deployment: `AKfycbx2EZoIEDDoxp6CpDNzwsXu9Ssy6tijy9Gxdf8WNWH36-AucMohfj8dm-O0U5arOTrl9Q`, version 4 (journal performance improvement).

GitHub Pages built commit `f6e4e50e16afc60f3438d58ea32035b2d0002053` successfully. The live site returned HTTP 200. Google deployment metadata confirms WEB_APP, ANYONE_ANONYMOUS and USER_DEPLOYING. All 23 published shell assets matched the local files; manifest paths, content types and icon dimensions passed.

Owner authorization and setup completed on December 10, 2026. The migration preserved all 148 rows and the original four-column checksum. Authenticated production ping returned HTTP 200 and server version 1.0.0.

From the published GitHub Pages origin, connected successfully, viewed all 148 Library entries, captured `au vol test`, confirmed its pending row, and deleted it. This intentionally exercised missing-API-key recovery. A subsequent authenticated verification returned 148 rows and matching original/current checksum `Ly_q5mfGrnSvG9OnQwmDB2-xNQGHp2FkTOCOHEc3IxE`. The temporary row was cleaned up.

Live Library at 375px had no horizontal overflow. Live Study revealed a real card correctly, and Settings reported zero waiting operations, no error, and matching app/server versions. Original rows were not edited or graded in these checks.

The user's private OpenAI-key entry, monthly spend limit and successful live translation are still pending. Missing-key captures were safely retained, but this does not establish successful OpenAI translation. Initial live ping took about 3.8–4.7 seconds; the pre-optimization pending capture took about 10.5 seconds. Translation/save latency must be measured again with the key configured.
