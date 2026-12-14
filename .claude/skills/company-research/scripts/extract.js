// Rekvizitai category extractor — injected UNCHANGED into a rekvizitai.vz.lt tab via the
// Claude in Chrome javascript tool. Do not edit per run; pass parameters via window.__REKV,
// set in the same javascript call right before this file's contents:
//
//   window.__REKV = {slug: 'akumuliatoriai', limit: 20, skipUrls: [...], skipCodes: [...]};
//   <contents of this file>
//
// It starts a background job and returns immediately (long runs would otherwise time out
// the tool call). Poll progress with:  JSON.stringify(window.__REKV_STATE.summary())
// When done, the summary carries {chars, chunks, sha}. Hand-off to disk (see SKILL.md):
//   * default — read window.__REKV_chunk(i) for i = 0..chunks-1 and write the concatenated
//     text verbatim to a file; `rekvizitai_csv.py merge --sha <sha>` verifies it byte-exact.
//   * if the user allowed automatic downloads — set download:true, or call
//     window.__REKV_download() — the same payload is saved to ~/Downloads.
// All pages (listing + profiles) are read with same-origin fetch() so the browser's
// Cloudflare clearance applies; the tab itself never navigates.
(() => {
  const cfg = Object.assign(
    {limit: 20, maxPages: 50, delayMs: 1500, skipUrls: [], skipCodes: [], city: null, download: false, chunkSize: 900},
    window.__REKV || {}
  );
  if (!cfg.slug) return 'ERROR: window.__REKV.slug is required';
  if (location.hostname !== 'rekvizitai.vz.lt') return 'ERROR: run this in a rekvizitai.vz.lt tab';
  if (window.__REKV_STATE && window.__REKV_STATE.status === 'running') {
    return 'ERROR: a job is already running — poll window.__REKV_STATE.summary()';
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const fold = s => clean(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const skipUrls = new Set(cfg.skipUrls);
  const skipCodes = new Set(cfg.skipCodes.map(String));

  const state = {
    status: 'running', slug: cfg.slug, page: 0, seen: 0, rows: [], failures: [],
    skipped: 0, filtered: 0, error: null, file: null, payload: null, sha: null,
    summary() {
      return {status: this.status, page: this.page, seen: this.seen, rows: this.rows.length,
        skipped: this.skipped, filtered: this.filtered, failures: this.failures.length, error: this.error,
        file: this.file, chars: this.payload ? this.payload.length : null,
        chunks: this.payload ? Math.ceil(this.payload.length / cfg.chunkSize) : null, sha: this.sha || null};
    },
  };
  window.__REKV_STATE = state;

  async function getDoc(url) {
    const r = await fetch(url, {credentials: 'include'});
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    const d = new DOMParser().parseFromString(await r.text(), 'text/html');
    if (/just a moment/i.test(d.title)) throw new Error('cloudflare challenge');
    return d;
  }

  // Value cell for a label: `.name` element whose text starts with the label → its next
  // sibling (`td.value` in the contacts table, `div.value` in info items like revenue).
  function valueEl(d, label) {
    for (const el of d.querySelectorAll('.name')) {
      if (clean(el.textContent).startsWith(label)) return el.nextElementSibling;
    }
    return null;
  }

  // Text of a value cell minus UI noise ("Plačiau ›", "Darbuotojų pokytis ›", "Uždaryti").
  function valueText(el) {
    if (!el) return null;
    const c = el.cloneNode(true);
    c.querySelectorAll('a, span, button, div').forEach(n => {
      const t = clean(n.textContent);
      if (/›$/.test(t) || t === 'Uždaryti') n.remove();
    });
    return clean(c.textContent) || null;
  }

  // Parse a company profile Document. Exposed so the skill can reuse it on `document`
  // if a profile ever needs to be opened directly in the tab.
  function parseProfile(d, url) {
    const codeEl = valueEl(d, 'Įmonės kodas');
    const webEl = valueEl(d, 'Tinklalapis');
    const webA = webEl && [...webEl.querySelectorAll('a')]
      .find(a => !/rekvizitai\.vz\.lt/.test(a.href) && clean(a.textContent));
    const acts = [...d.querySelectorAll('.activities-list .activities a')];
    return {
      company_name: clean(d.querySelector('h1')?.textContent) || null,
      company_code: codeEl ? clean(codeEl.textContent) : null,
      address: valueText(valueEl(d, 'Adresas')),
      website: webA ? clean(webA.textContent) : null,
      employees: valueText(valueEl(d, 'Darbuotojai')),
      revenue: valueText(valueEl(d, 'Pardavimo pajamos')),
      veiklos_sritis: acts.map(a => clean(a.textContent)).join('; ') || null,
      veiklos_slugs: acts.map(a => new URL(a.href, location.origin).pathname.split('/')[2]).filter(Boolean),
      profile_url: url,
    };
  }
  window.__REKV_parseProfile = parseProfile;

  function nextPageUrl(d) {
    const cur = d.querySelector('a.page-link.selected');
    const n = cur ? parseInt(clean(cur.textContent), 10) : 1;
    const re = new RegExp('/imones/' + cfg.slug + '/' + (n + 1) + '/?$');
    const a = [...d.querySelectorAll('a.page-link')].find(a => re.test(new URL(a.href, location.origin).pathname));
    return a ? a.href : null;
  }

  function download(text) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `rekvizitai_${cfg.slug}_${ts}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return name;
  }

  // Compact wire format (v2): column names once, rows as arrays, URL prefix stripped. This is
  // what crosses into the model's context in chunk mode, so every byte costs tokens.
  const PREFIX = 'https://rekvizitai.vz.lt/imone/';
  const COLS = ['name', 'code', 'address', 'website', 'employees', 'revenue', 'sritis', 'slugs', 'path'];
  function buildPayload() {
    return JSON.stringify({
      v: 2, slug: cfg.slug, at: new Date().toISOString(), status: state.status, error: state.error,
      pages: state.page, seen: state.seen, skipped: state.skipped, filtered: state.filtered, city: cfg.city,
      cols: COLS,
      rows: state.rows.map(r => [r.company_name, r.company_code, r.address, r.website, r.employees,
        r.revenue, r.veiklos_sritis, r.veiklos_slugs.join(','), r.profile_url.replace(PREFIX, '')]),
      failures: state.failures.map(f => [f.profile_url.replace(PREFIX, ''), f.reason]),
    });
  }
  async function sha16(text) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  }

  async function run() {
    let pageUrl = `https://rekvizitai.vz.lt/imones/${cfg.slug}/`;
    const queued = new Set();
    try {
      while (pageUrl && state.page < cfg.maxPages && state.rows.length < cfg.limit) {
        state.page++;
        const listing = await getDoc(pageUrl);
        const urls = [...new Set([...listing.querySelectorAll('a.company-title')].map(a => a.href))];
        for (const url of urls) {
          if (state.rows.length >= cfg.limit) break;
          if (queued.has(url)) continue;
          queued.add(url);
          state.seen++;
          if (skipUrls.has(url)) { state.skipped++; continue; }
          await sleep(cfg.delayMs);
          try {
            const row = parseProfile(await getDoc(url), url);
            if (row.company_code && skipCodes.has(row.company_code)) { state.skipped++; continue; }
            // Optional city filter: accent/case-insensitive substring of the profile address.
            // Pass the form used in addresses ('Vilnius'; 'Vilniaus r.' for the district).
            if (cfg.city && !fold(row.address).includes(fold(cfg.city))) { state.filtered++; continue; }
            state.rows.push(row);
          } catch (e) {
            state.failures.push({profile_url: url, reason: String(e.message || e)});
          }
        }
        pageUrl = nextPageUrl(listing);
        if (pageUrl) await sleep(cfg.delayMs);
      }
      state.status = 'done';
    } catch (e) {
      state.status = 'error';
      state.error = String(e.message || e);
    }
    const payload = buildPayload();
    state.sha = await sha16(payload);
    state.payload = payload;
    try { sessionStorage.setItem('__REKV_PAYLOAD', JSON.stringify({sha: state.sha, payload, size: cfg.chunkSize})); } catch (e) {}
    if (cfg.download) state.file = download(payload);
  }

  const saved = () => {
    if (window.__REKV_STATE?.payload) return {payload: window.__REKV_STATE.payload, sha: window.__REKV_STATE.sha};
    try { return JSON.parse(sessionStorage.getItem('__REKV_PAYLOAD') || 'null'); } catch (e) { return null; }
  };
  // Raw text slice i of the payload (not JSON-wrapped, so no escaping overhead).
  window.__REKV_chunk = (i, size = cfg.chunkSize) => {
    const p = saved()?.payload;
    return p == null ? 'ERROR: no result in this tab' : p.slice(i * size, (i + 1) * size);
  };
  // Save the payload to ~/Downloads (needs Chrome's automatic-downloads permission for the site).
  window.__REKV_download = () => {
    const p = saved()?.payload;
    if (p == null) return 'ERROR: no result in this tab';
    cfg.slug = JSON.parse(p).slug;
    return download(p);
  };

  run();
  return 'started: poll JSON.stringify(window.__REKV_STATE.summary())';
})();
