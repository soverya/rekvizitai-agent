---
name: company-research
description: Research companies on Rekvizitai and create Airtable table.
---

# Company Research

Research Lithuanian companies using Rekvizitai (rekvizitai.vz.lt) and the existing Airtable MCP server available in Hermes.

## SETUP

Before any Rekvizitai browsing, connect Hermes's browser tools to a live Chrome instance:

```
/browser connect
```

This attaches via Chrome DevTools Protocol (CDP) and auto-launches Chrome with a persistent Hermes profile. It is a CLI-only slash command — if this skill is invoked through a gateway (WebUI, Telegram, Discord), `/browser connect` cannot be dispatched there; run it in the interactive Hermes CLI first, then invoke the skill.

**Never run `/browser connect` (or any other slash command) through the `terminal` tool.** `terminal` executes bash, not Hermes commands — `terminal(command="/browser connect")` will fail with `exit_code 127: /browser: No such file or directory`. That error means the command was sent to the wrong tool, not that something is broken; the fix is to run it in the Hermes CLI itself, never to retry it as a shell command.

**The same rule applies to every MCP tool, not just `/browser connect` — including Airtable.** Call MCP tools (e.g. `mcp__airtable__create_table`, `create_records_for_table`) through the tool-calling interface directly. Never hand-craft a `curl`/`terminal` HTTP request to an internal API endpoint (e.g. `hermes-api.../api/mcp/tools/...`) as a substitute — it isn't a documented integration path, it reliably fails with a DNS/connection error (`Could not resolve host`), and it wastes a full turn for zero benefit over just calling the tool. If a tool call errors, fix the arguments or check `tool_search`/`tool_describe` for the right tool — don't route around it with raw HTTP.

## VEIKLOS SRITIS LOOKUP — local file, not a live Airtable fetch

Rekvizitai has exactly 291 Veiklos sritis categories, each with a fixed numeric code and
URL slug. This is static reference data that essentially never changes mid-run, so it's
shipped as a file alongside this skill instead of being fetched from Airtable every run
(a live fetch costs a full MCP round trip and ~30KB of tokens just to look up one row):

1. `read_file` the skill's own `veiklos_sritys.json` (same directory as this SKILL.md —
   291 rows, columns `name`/`code`/`slug`/`url`). Load it once per run, build a
   `name → {code, slug, url}` map, reuse for the rest of the run.
2. Match the user's requested category against `name` exactly. If ambiguous or no exact
   match, list close candidates and ask — never guess.
3. `goto_url(<matched url>)`, `wait_for_load()`. A URL like
   `https://rekvizitai.vz.lt/imones/logistikos_paslaugos/` alone is sufficient — no query
   parameters, dropdown interaction, or form submit needed. Confirm the page's
   breadcrumb/title names the category and the result count is a real filtered number
   (not the unfiltered ~236k total, not zero) before proceeding.
4. **Never guess a slug or code from the category name.** Slugs are not a predictable
   transliteration of the Lithuanian label (e.g. "Apranga, drabužiai" → slug `drabuziai`,
   not `apranga_drabuziai`) — a guessed slug reliably 404s. Only use a `url`/`slug` value
   that came from `veiklos_sritys.json` (or, in the fallback path below, from the live
   dropdown DOM itself).
5. Plain `?industry=<code>` query params on their own do **not** filter results (they
   silently return the unfiltered catalog even though the UI may show the category as a
   selected chip) — the `slug` in the URL path is what actually does the filtering, not
   the `industry=` query param. Always use the full `url` from the file, not a hand-built
   query string. The homepage/search form (`#formSearchMini`) is a POST form, not a
   GET-query page — navigating a URL with query params tacked onto it silently returns
   the full unfiltered catalog too.
6. **If a category is missing from `veiklos_sritys.json`** (e.g. the site added a new
   category after the file was built): use the live-DOM fallback below for this run only,
   then tell the user the file needs regenerating — don't silently patch it yourself.

**Fallback — only if a Veiklos sritis is missing from the file:**

```python
new_tab('https://rekvizitai.vz.lt/')
wait_for_load()
js('''(() => {
  const wrapper = document.getElementById('industry').closest('.choices');
  const items = Array.from(wrapper.querySelectorAll('.choices__item--choice'))
    .filter(i => i.getAttribute('data-value'));
  return JSON.stringify(items.map(i => ({code: i.getAttribute('data-value'), name: i.textContent.trim()})));
})()''')
```

That gives the code and exact name for every category, but not the slug. To get the slug
for one specific missing category, find its real link on the homepage instead of
guessing:

```python
js('''(() => {
  const a = Array.from(document.querySelectorAll('a[href*="/imones/"]'))
    .find(a => a.textContent.trim() === 'EXACT_CATEGORY_NAME');
  return a ? a.href : null;
})()''')
```

If found, that `href` is the direct, safe-to-navigate URL — use it the same way as a
file entry, and flag to the user that `veiklos_sritys.json` should be regenerated with
this new row. Only fall back to real dropdown clicking (open with a genuine mouse click,
never `.click()` or typing to filter, verify `select.value` before relying on it) if
neither the file nor a homepage link resolves the category — this should be rare.

## BROWSER EXECUTION MODEL (`browser_exec`)

**Common mistakes seen in real runs — check these FIRST whenever `browser_exec` errors,
before inventing any other explanation:**

* `browser_exec(code=...)` takes **Python only**. Never pass raw JavaScript as the
  `code` value. JS only ever appears as a *string literal* passed into `js("...")` from
  within Python. Never put a JS-style `//` comment inside the Python code — Python has no
  `//` comment syntax; use `#`.
* If `browser_exec` throws `SyntaxError`, the near-certain cause is JS-in-Python or a
  stray `//` comment — check that first. Do not retry variations of the same broken
  pattern and do not conclude the `js` helper itself is broken or restricted — it isn't.
* Every multi-statement `js(...)` snippet must be wrapped in an IIFE:
  `js("(() => { ... })()")`. Chrome evaluates each `js()` call in the *same shared
  page-global scope*, so a bare top-level `const`/`let` will throw
  `SyntaxError: Identifier '...' has already been declared` the second time similar code
  runs on the same page.
* Never hardcode `click_at_xy` coordinates as guessed literals. Coordinates must always
  come from a `js()` bounding-rect query run immediately beforehand. If that query
  returns `{x: 0, y: 0}` or another degenerate value, the target element is not
  open/rendered on the page right now — stop and re-check state instead of clicking there
  anyway.
* **Before re-issuing a `browser_exec` call, check whether you already have its result in
  context.** Real runs have repeated an identical `browser_exec` call back-to-back — that's
  pure wasted tokens and turns. If the last call against the current page already
  answered the question, reuse that result instead of re-running it.
* Helpers are sync, pre-imported — no `await`, no `import asyncio`/`browser_use`.

`browser_exec(code=...)` runs Python through the `browser-harness` CLI:

```python
# First navigation for the task — use new_tab(), not goto_url()
new_tab('https://rekvizitai.vz.lt/')
wait_for_load()
info = page_info()
print(info)
```

Subsequent navigation on the same task/site reuses the attached tab:

```python
goto_url('https://rekvizitai.vz.lt/imone/kauno_logistikos_agentura/')
wait_for_load()
print(page_info())
```

Other real helpers available the same way (all sync, no `await`): `ensure_real_tab()`,
`current_tab()`, `list_tabs()`, `switch_tab(target)`, `click_at_xy(x, y)`,
`fill_input(selector, text)`, `js(expression)` (DOM/JS extraction),
`wait_for_element(selector)`, `cdp(method, **params)`, `capture_screenshot(path=None,
full=False, max_dim=None)` (pass `max_dim=1800` so the file stays under vision-model
size limits).

**Never dump the whole page as a default move.** `document.body.innerText` on a
Rekvizitai profile is typically 4–12KB and on a category listing page can exceed 25KB —
most of it nav/footer/unrelated listings/premium-upsell boilerplate. Pulling that into
context on every profile is the single biggest cost driver of this skill (a real run hit
1.4M+ input tokens over 24 tool calls almost entirely from repeated full-page dumps).
Scope every extraction to the smallest DOM region that answers the current question — see
the "Extraction method" in step 6 below and the "Scanning many profiles" note in COST
OPTIMIZATION.

**If a `browser_exec` call errors:**

* `SyntaxError: 'await' outside function` or an `ImportError` from `browser_use` means
  the code used the wrong API — switch to the plain sync pattern above. Do not retry by
  wrapping the same wrong calls in `asyncio.run()`.
* After one confirmed working call in a session, the connection is fine — any later
  failure is a code/syntax issue, not a connectivity issue.
* Never fall back to `curl`/`terminal` against rekvizitai.vz.lt (JS-rendered — raw HTTP
  returns shell HTML, not data) **or against any internal Hermes/MCP API endpoint** (see
  SETUP above). If `browser_exec` genuinely cannot proceed after fixing the syntax, stop
  and report the blocker per FINAL RESPONSE instead of switching tools.
* **Never guess a company profile URL.** Always get the profile link from the actual
  `href` attribute on the search-result element and navigate with `goto_url()` to that
  exact URL. Company profile URLs look like `https://rekvizitai.vz.lt/imone/<slug>/`.
* **Same tool-call error twice → stop and change approach**, don't retry the identical
  shape a third time. `"Local tools require one entry per tool_call"` means the tool
  doesn't accept multi-record batches inside one call — use a plural/batch variant (e.g.
  `create_records_for_table`, which takes a `records` array in a single call) instead of
  calling the singular create/update tool once per record.
* If a tool name you try doesn't exist, don't retry the same wrong name — check the
  actual available tool list (`tool_search`) before calling again.

## REQUIRED WORKFLOW

1. Parse the user's request:

   * Veiklos sritis
   * location/region
   * other filters
   * requested number of companies
   * what's actually being asked for — a structured field extraction (steps 6–8 below),
     or an open-ended question across profiles (e.g. "which of these mention an in-house
     app/system?"). The two need different extraction strategies — see the "Scanning many
     profiles for a qualitative question" note under COST OPTIMIZATION before diving into
     browser calls for the second kind.

2. Determine the exact Rekvizitai Veiklos sritis via the local-file lookup above.

3. Check whether a matching Airtable table already exists for this Veiklos sritis (a
   company data table, separate from the `Veiklos Sritys` reference).

   * If it exists: fetch existing Company Codes from it before opening any individual
     Rekvizitai profile. Keep them in memory as a skip/dedup set.
   * If it does not exist: **do not create it yet.** Tell the user no matching table
     exists and confirm the fields you'll use, but defer the actual `create_table` call
     until step 8, right before the first write. Creating the table is itself a write —
     bundling it with the write step means a run that finds zero qualifying companies (a
     bad category match, a site change, an aborted run) never leaves behind an empty
     table nobody asked for, and the human confirmation gate in step 7.5 covers the
     table's existence and fields the same way it covers the records going into it.

4. Search rekvizitai.vz.lt using its search/filter functionality.

   * Set Veiklos sritis via the file lookup + direct `goto_url()` described above — never
     via `search_word`/`name` free text, and never via dropdown-clicking unless the
     fallback path is genuinely needed. Confirm the landed page's real filtered result
     count/breadcrumb before proceeding.
   * Apply location/other user-specified filters the same way (their own dropdowns), and
     only use `search_word`/`name` to narrow further within the category if the user
     asked for a keyword filter on top of it.
   * Process search results and pagination as needed.
   * Stop once the requested number of NEW qualifying companies has been collected.

5. For each search result:

   * Get the company code from the result whenever possible.
   * If the company code is already in Airtable, SKIP it immediately.
   * Do not open its profile unless necessary to verify a requested update.
   * Do not process the same company code twice during the run.

6. For NEW companies, open the rekvizitai.vz.lt profile and extract only:

   * Company Name
   * Company Code
   * Address
   * Website
   * Employees
   * Revenue
   * Veiklos sritis

   This step is MANDATORY for every new company, with no exceptions — search-result
   snippets are for filtering/dedup only and are never a substitute for opening the
   profile. **Company Code must come from the profile's actual "Įmonės kodas" /
   "Company code" field, never from anything embedded in the address, and never from a
   look-alike field like "PVM mokėtojo kodas" (that's a VAT number, sits in the same
   panel, and has been mixed up with the company code before).** A Lithuanian company
   code is a plain numeric string (typically 7–9 digits). A token shaped like `LT-#####`
   inside an address is a **postal code**, not a company code — never use it as one, even
   as a fallback. If the profile page doesn't clearly expose a company code (this happens
   for some regulated professions, e.g. antstoliai/notarai pages), treat the company as
   FAILED (see step 10) rather than substituting a look-alike value — say which field(s)
   *were* visible so the user can decide.

   **Extraction method — scoped DOM read first, not a full-page dump:**

   1. `goto_url(<profile href from step 5>)` then `wait_for_load()`.
   2. Read only the contact panel's text, not the whole page:
      ```python
      js('''(() => {
        const panel = document.querySelector('.company-contacts, .imones-kontaktai, [class*="kontakt"]');
        return panel ? panel.innerText : document.body.innerText;
      })()''')
      ```
      The "Įmonės kontaktai" panel (Įmonės kodas, Adresas, Tinklalapis, Darbuotojai,
      Pardavimo pajamos, Veiklos sritys, etc.) is a plain visible table near the top of
      the page — no login or interaction needed. Fall back to full-body text only if no
      contact-panel-like element is found. If all required fields are present, skip to
      validation (step 7).
   3. If the scoped text is missing fields, `path = capture_screenshot(max_dim=1800)` — a
      plain viewport screenshot is normally enough since the panel sits above the fold;
      use `full=True` only if the fields you still need are further down.
   4. Call `vision_analyze` with that `path` and an explicit, field-by-field prompt, e.g.:
      "Read the 'Įmonės kontaktai' table in this screenshot. Return JSON with exactly
      these keys: company_name, company_code (Įmonės kodas — digits only), address
      (Adresas), website (Tinklalapis), employees (Darbuotojai), revenue (Pardavimo
      pajamos). For any field not clearly visible in the image, use null — do not guess."
   5. For **numeric fields** (Company Code, Revenue, Employees), prefer the
      text-extracted value over the vision reading when both are available — OCR from a
      screenshot can misread digits, page text is exact. If the two disagree, treat the
      field as unverified: don't silently pick one, re-check, and fail the field (step
      10) if you still can't confirm it.
   6. If a field is unclear/unreadable, or the screenshot is empty/blank (page not fully
      loaded), do not retry-and-guess — reload, re-check once, and if it's still
      unreadable treat that field as missing.

7. Validate before writing:

   * Company identity matches.
   * Company Code is verified (numeric, taken from the profile page itself, not inferred
     from an address, URL, or search snippet).
   * No two companies in this batch share the same Company Code — a collision means at
     least one code was misread or fabricated; stop and re-verify both before proceeding,
     never write either.
   * Veiklos sritis matches.
   * Data comes from rekvizitai.vz.lt.
   * Never guess or fabricate missing data.

7.5. HUMAN CONFIRMATION GATE (required before any write, including a table creation from
     step 3):

   * Before calling any Airtable write tool (including `create_table`), stop and present
     the full list of candidate records to the user for review — every field, for every
     company, exactly as it will be written (not a summary or count) — plus the table
     name/fields if it doesn't exist yet.
   * Explicitly ask the user to confirm. Proceed to step 8 only after an explicit,
     unambiguous approval in the same conversation (e.g. "yes", "confirmed", "go ahead").
     Silence, an unrelated reply, or moving on to another topic is not approval.
   * This applies every time this skill runs, including re-runs, small batches, and "just
     testing" requests — there is no size or context exception.
   * If no user is available to confirm (fully autonomous/scheduled invocation), do not
     create the table or write. Output the candidate records (and proposed table/fields)
     as the FINAL RESPONSE and stop — a human can review and re-run with approval later.

8. Write to Airtable (only after step 7.5 approval):

   * If the table didn't exist, create it now (see step 3), then write in the same pass.
   * Use ONLY the matching Veiklos sritis table.
   * Company Code is the unique identifier.
   * Prefer the batch-capable create tool (e.g. `create_records_for_table` with a
     `records` array) to write all approved companies in one call instead of one call per
     company.
   * Map to existing fields:
     Company Name, Company Code, Address, Website, Employees, Revenue, Veiklos sritis.
   * Do not create new fields.
   * Do not overwrite existing non-empty data with blanks.

9. If the Airtable base doesn't have the right table and the user declines to create one:

   * Do not substitute another table.
   * Do not create a table without authorization.
   * Report the problem.

10. If a company fails:

    * Do not create a partial/unverified record.
    * Record the failure reason.
    * Continue with the next company when possible.

## COST / TOKEN OPTIMIZATION

* Load `veiklos_sritys.json` once per run (local file, not an MCP fetch) — it's ~291
  static rows, never changes mid-run, and needs zero Airtable round trips.
* Airtable company-code lookup MUST happen before rekvizitai.vz.lt profile research;
  fetch existing codes in bulk, not per company.
* Search-result snippets may be used for the initial dedup/skip check (step 5) only. They
  are never sufficient for the Company Code that gets written to Airtable — that always
  requires opening the profile (step 6).
* Scope DOM reads to the contact panel (step 6) instead of dumping the whole page. Do not
  call `document.body.innerText` as a first move — try the scoped selector first and fall
  back only if it's genuinely empty.
* Don't re-issue a `browser_exec` call whose answer is already in context.
* Open a profile only for companies that are new and will be written.
* Extract only required fields; don't research fields that aren't needed.
* Maintain an in-run set of processed company codes; stop at the requested NEW count.
* **Scanning many profiles for a qualitative question** (e.g. "which companies mention
  building their own in-house software/system?") is a different shape of task from field
  extraction, and needs its own budget, not ad hoc full-page dumps per profile:
  * Extract only the free-text description/"about" section of each profile (scoped
    selector, same as step 6), not the whole page — the contact panel and nav/footer are
    irrelevant to this question and just add tokens.
  * Agree the keyword/phrase list with the user (or state the list you're using) before
    scanning — a single generic word like "IT", "sistema", or "paslaugos" matches most
    Lithuanian company descriptions and produces mostly false positives; prefer specific
    multi-word phrases (e.g. "savo sistemą", "vidinę programą") and treat single-keyword
    hits as weak signal requiring a second look, not a positive result.
  * Don't persist scraped page text to ad hoc local files across turns to work around
    context limits — that produces state the workflow (and the next run) can't see or
    audit. If a batch genuinely needs to span turns, keep the in-run company-code set and
    a short running list of confirmed hits in your own response text instead.
  * Cap how many profiles you open per turn and report interim progress at natural
    batch boundaries (e.g. every 10) rather than opening dozens of profiles unprompted in
    one uninterrupted chain.
* Use structured Airtable MCP operations instead of browser automation wherever possible.
* Use `/browser connect` + browser automation only for rekvizitai.vz.lt, or when MCP
  cannot perform the required operation.
* Keep intermediate reasoning/output concise: no step-by-step narration of what you're
  about to do, no restating the workflow back, no "Progress report" recaps unless the
  user asked for a status update or a turn boundary genuinely requires one (e.g. after a
  compaction, or before a gate that needs their input). A running total (found/skipped/
  failed so far) is enough context between batches — the FINAL RESPONSE format at the end
  already carries the full summary.

## IMPORTANT

Company Code = primary identifier.

Never:

* fabricate data
* guess missing values
* use `search_word`/`name` free text as a substitute for selecting Veiklos sritis —
  text search is a loose match and does not reflect the site's actual category
  assignment; use the file lookup (or, only as a last resort, real dropdown clicking)
  instead
* guess a Veiklos sritis slug or code from the category's Lithuanian name — slugs are
  not a predictable transliteration; only use a `url`/`slug` that came from
  `veiklos_sritys.json` or a real page element
* use a postal code, VAT number ("PVM mokėtojo kodas"), or any other look-alike field as
  the Company Code
* guess a Rekvizitai profile URL instead of reading its href from the page
* run Hermes CLI slash commands (e.g. `/browser connect`) through the `terminal`/bash
  tool, or hand-craft `curl` calls to internal Hermes/MCP API endpoints as a substitute
  for calling an MCP tool directly — both only work through their real interfaces
* pass raw JavaScript as the `browser_exec` `code=` argument, or use a bare
  (non-IIFE) top-level `const`/`let` in a `js(...)` snippet
* dump a full page (`document.body.innerText` or a full screenshot) as the default
  extraction move — scope to the relevant panel/section first
* create an Airtable table before the human confirmation gate (step 7.5) has approved
  it, even if no matching table exists yet — propose it, then create it together with
  the first write
* write to Airtable without explicit human confirmation of the exact records (step 7.5)
* duplicate Airtable records
* mix Veiklos sričių
* silently alter search criteria
* claim an Airtable write succeeded without tool confirmation

## FINAL RESPONSE

Return only a concise summary:

Veiklos sritis: X
Target: X
New: X
Skipped existing: X
Updated: X
Failed: X

List failures only when relevant.
