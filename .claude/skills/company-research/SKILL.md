---
name: company-research
description: Scrape companies from Rekvizitai (rekvizitai.vz.lt) by Veiklos sritis into a deduplicated CSV, using a fixed in-page extractor run through Claude in Chrome plus a Python validator/writer.
---

# Company Research → CSV

Scrapes Lithuanian companies from rekvizitai.vz.lt for one Veiklos sritis (category) and
appends them to `out/<slug>.csv`. Extraction is done by **fixed code**, not by reading
pages yourself:

| Piece | Role |
|---|---|
| `scripts/extract.js` | Runs inside a rekvizitai.vz.lt tab. Walks the category listing + pagination, `fetch()`es each profile same-origin (the browser's Cloudflare clearance applies), parses the "Įmonės kontaktai" table by label, keeps a compact result + SHA-256 in the tab for hand-off to disk. |
| `scripts/rekvizitai_csv.py` | Stdlib-only. `lookup` category → slug, `known` codes/URLs already in the CSV, `merge` = verify checksum + validate + dedup + append. |
| `veiklos_sritys.json` | All 291 categories with exact `name`/`code`/`slug`/`url`. |

Rekvizitai is behind Cloudflare: `curl`/requests/WebFetch get a 403 challenge page.
Only the user's real Chrome (Claude in Chrome) gets through — never try raw HTTP.

All commands below run from the repo root; `S=.claude/skills/company-research/scripts`.

**Hand-off modes.** The result has to get from the tab to disk, two ways:

* **Chunk mode (default, no setup).** You read the result out of the tab in ~900-character
  pieces and write them to a file; a checksum proves the copy is byte-exact. It costs
  tokens: every row passes through your context twice (≈ 190 tokens/row each way, plus
  ≈ 1 call per 2 rows). Fine for ≤ ~50 companies; for more, prefer download mode.
* **Download mode (cheap, one-time user setup).** If the user has allowed *Automatic
  downloads* for `rekvizitai.vz.lt` in Chrome, set `download: true` and the extractor
  saves the file itself — ~0 tokens at any size. Never change browser settings yourself;
  for a big batch, tell the user about the setting (see README) and let them decide.

## Workflow

1. **Resolve the category** — `python3 $S/rekvizitai_csv.py lookup --name "<category>"`.
   Exact match → JSON with `slug`/`url`. No match → `candidates` list: show it to the user
   and ask; never guess. Slugs are not a transliteration of the name (e.g. "Apranga,
   drabužiai" → `drabuziai`), and `?industry=<code>` query params do not filter — only
   the slug path does. If the category is genuinely missing from the file, tell the user
   `veiklos_sritys.json` needs regenerating and stop.

2. **Get the skip set** — `python3 $S/rekvizitai_csv.py known --slug <slug>` →
   `{"urls": [...], "codes": [...]}` already in the CSV (empty on first run).

3. **Open a tab** (Claude in Chrome): `tabs_context_mcp`, then navigate a tab to the
   category `url`. If the title is "Just a moment..." (Cloudflare), wait a few seconds and
   re-check; if it doesn't clear, ask the user to solve it in that tab.

4. **Run the extractor** — one `javascript_tool` call whose text is:
   ```js
   window.__REKV = {slug: '<slug>', limit: <N new companies>, skipUrls: <urls>, skipCodes: <codes>};
   <entire contents of scripts/extract.js, unchanged>
   ```
   Read `extract.js` and paste it verbatim — never rewrite or "simplify" its logic in the
   call. Optional keys: `city` (e.g. `'Vilnius'` — keeps only profiles whose address
   contains it; non-matching ones don't count toward `limit`), `download: true` (download
   mode), `delayMs` (default 1500, keep ≥ 800), `maxPages` (default 50). Any other filter
   the user asks for that these keys can't express: say so and ask — never silently drop
   or approximate it. It returns `started` immediately and runs in the background.

5. **Poll** with `javascript_tool`:
   `await new Promise(r => setTimeout(r, 15000)); JSON.stringify(window.__REKV_STATE.summary())`
   until `status` is `done` or `error`. Expect ~`limit × delayMs`. Don't navigate the tab
   while it runs. The final summary has `chars`, `chunks` (of 900 chars) and `sha`; in
   download mode it has `file` instead.

6. **Get the result onto disk.**
   * **Chunk mode:** read `window.__REKV_chunk(i, 900)` for `i = 0..chunks-1` — use
     `browser_batch` with one `javascript_tool` item per chunk to do it in few round trips
     (the tool cuts any single result at ~1000 characters, so never raise the size). The
     batch output labels each result with `[javascript_tool:javascript_exec] `; drop those
     labels and concatenate the chunks in order, character for character — chunk edges
     fall mid-string, so a chunk may start or end with a `"` or a partial word. Write the
     result with the Write tool (no trailing newline) to
     `<scratchpad>/rekvizitai_<slug>.json`. Never retype, summarize, "fix" or reformat
     any value. `merge --sha` below proves the copy is exact; on a mismatch, re-read the
     chunks and write the file again (don't try to patch it by hand).
   * **Download mode:** `ls ~/Downloads/<file>`. If it's missing, Chrome blocked it:
     ask the user to allow automatic downloads, then run `window.__REKV_download()` in
     the tab and re-check — or fall back to chunk mode.

7. **Dry run** — `python3 $S/rekvizitai_csv.py merge --input <file> --sha <sha> --slug <slug> --dry-run`
   (`<file>` = the exact path from step 6; in download mode omit `--sha`; never "the
   newest file" — a stale file would be merged instead). `merge` refuses on a checksum
   mismatch and writes nothing. Prints the CSV rows that would be appended (stdout) and
   a JSON summary with failures (stderr). Show the user the rows (all of them for small
   batches; for large ones, the count plus a sample) and the failures.

8. **Write** — after the user confirms (or if they asked up front to write directly):
   the same command without `--dry-run`.

9. Close the tab you created and give the FINAL RESPONSE.

## What `merge` guarantees

* Company Code is the profile's own "Įmonės kodas" cell, 7–9 digits. VAT codes
  (`LT` + digits, "PVM mokėtojo kodas") and postal codes (`LT-#####`) are rejected.
* The profile must actually list the requested category (`veiklos_slugs`) — sponsored or
  off-category listings are rejected, not written.
* A code appearing twice in one batch rejects every copy (something was misread).
* Codes already in the CSV are skipped; existing rows are never modified.
* With `--sha`, the input file must be byte-identical to what the extractor produced.
* Rows are written whole or not at all. Values are the site's text (revenue like
  `1 031 576 € (2025 m.)`, employees like `8 darbuotojai - apdraustieji`) — nothing is
  inferred or reformatted into numbers.
* CSV is UTF-8 with BOM (opens correctly in Excel), header:
  `Company Name,Company Code,Address,Website,Employees,Revenue,Veiklos sritis,Profile URL,Scraped At`.

## If the extractor breaks

Symptoms: many rows rejected for missing code/name, all failures `HTTP 403`/`cloudflare
challenge`, or `rows: 0` on a category the site shows as non-empty.

* `cloudflare challenge` / 403: reload the category page in the tab so the user's browser
  re-passes the check, then re-run (the skip set prevents duplicates).
* Fields missing: the site's markup changed. Inspect ONE profile with a small scoped
  `javascript_tool` query (the `.name` → `.value` pairs, `.activities-list`), fix the
  selector/label in `extract.js`, verify on 3 companies, and tell the user the extractor
  was changed. Don't fall back to reading pages by hand, screenshots, or full-page text
  dumps to fill in a batch.
* Never fabricate or guess a value, a profile URL, or a slug to get past a failure —
  report it.

## FINAL RESPONSE

Concise summary only:

```
Veiklos sritis: <name> (<slug>)
CSV: out/<slug>.csv
New: X   Skipped existing: X   Failed: X
```

List failures (profile URL + reason) only when there are any.
