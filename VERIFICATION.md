# Au vol release verification

## Local verification

- 70 Node tests passed using the built-in runner and in-memory spreadsheet adapters.
- Independent source review completed. Material findings were fixed and regression tested: stale refreshes, pending-merge aliases, delayed Undo, manual Sheet changes, deliberately separate meanings, missing-row recovery and backup ownership.
- JavaScript syntax and all HTML/service-worker asset references passed.
- Secret scan passed: no app token, OpenAI key or GitHub credential in the project.
- CUA in-app browser checked a synthetic local backend at 375×812 and 1280×900. Capture, uncertain alternatives, accent-insensitive search, detail editing, adding a category, flashcard reveal/completion and Settings worked. Relevant browser console errors: none.
- Visual direction: generated three-screen concept following the brief. Compared subtitle hierarchy, palette, typography, spacing, category color edges and responsive navigation. The brief overrides illustrative sample content in the concept.

## Production verification

Apps Script deployment: `AKfycbx2EZoIEDDoxp6CpDNzwsXu9Ssy6tijy9Gxdf8WNWH36-AucMohfj8dm-O0U5arOTrl9Q`, version 3.

Google owner authorization, Script Properties setup and live migration/smoke verification are pending. This file is updated after observing production results; local test success does not establish production success.
