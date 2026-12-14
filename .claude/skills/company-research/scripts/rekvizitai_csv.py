#!/usr/bin/env python3
"""Deterministic half of the company-research skill (stdlib only).

  lookup --name "<Veiklos sritis>"        resolve a category to its slug/url
  known  --slug <slug>                    print {"urls": [...], "codes": [...]} already in the CSV
  merge  --input FILE [--sha H] [--dry-run]
                                          validate extractor JSON and append new rows to the CSV

The CSV for a category lives at <out-dir>/<slug>.csv (default out-dir: ./out).
"""
import argparse
import csv
import difflib
import hashlib
import json
import os
import re
import sys
import unicodedata

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATEGORIES_FILE = os.path.join(SKILL_DIR, "veiklos_sritys.json")
DOWNLOADS = os.path.expanduser("~/Downloads")

HEADER = ["Company Name", "Company Code", "Address", "Website", "Employees", "Revenue",
          "Veiklos sritis", "Profile URL", "Scraped At"]
CODE_RE = re.compile(r"^\d{7,9}$")
VAT_RE = re.compile(r"^LT\d{9,12}$", re.I)
POSTAL_RE = re.compile(r"LT-?\d{5}", re.I)


def load_categories():
    with open(CATEGORIES_FILE, encoding="utf-8") as f:
        return json.load(f)


def fold(s):
    s = unicodedata.normalize("NFKD", s.casefold())
    return "".join(c for c in s if not unicodedata.combining(c)).strip()


def csv_path(out_dir, slug):
    return os.path.join(out_dir, f"{slug}.csv")


def read_csv(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


# --- commands ---------------------------------------------------------------------------

def cmd_lookup(args):
    cats = load_categories()
    q = fold(args.name)
    exact = [c for c in cats if fold(c["name"]) == q or c["slug"] == args.name.strip()]
    if len(exact) == 1:
        print(json.dumps(exact[0], ensure_ascii=False))
        return 0
    names = [c["name"] for c in cats]
    folded = {fold(n): n for n in names}
    close = difflib.get_close_matches(q, list(folded), n=8, cutoff=0.5)
    sub = [fold(n) for n in names if q and q in fold(n)]
    cands = list(dict.fromkeys([folded[k] for k in sub + close]))
    print(json.dumps({"match": None, "candidates": cands}, ensure_ascii=False))
    return 1


def cmd_known(args):
    rows = read_csv(csv_path(args.out_dir, args.slug))
    print(json.dumps({
        "urls": [r["Profile URL"] for r in rows if r.get("Profile URL")],
        "codes": [r["Company Code"] for r in rows if r.get("Company Code")],
    }))
    return 0


def validate(row, slug):
    """Return a failure reason, or None if the row is writable."""
    code = (row.get("company_code") or "").strip()
    if not code:
        return "missing company code"
    if VAT_RE.match(code):
        return f"company code looks like a VAT code (PVM mokėtojo kodas): {code}"
    if POSTAL_RE.search(code):
        return f"company code looks like a postal code: {code}"
    if not CODE_RE.match(code):
        return f"company code not 7-9 digits: {code}"
    if not (row.get("company_name") or "").strip():
        return "missing company name"
    if slug not in (row.get("veiklos_slugs") or []):
        return f"profile not in category '{slug}'"
    if not (row.get("profile_url") or "").startswith("https://rekvizitai.vz.lt/imone/"):
        return "profile URL not from rekvizitai.vz.lt"
    return None


def load_result(raw):
    """Expand the extractor's compact v2 payload into the row-dict shape merge works with."""
    data = json.loads(raw)
    if data.get("v") != 2:
        return data
    pre = "https://rekvizitai.vz.lt/imone/"
    rows = []
    for r in data["rows"]:
        d = dict(zip(data["cols"], r))
        rows.append({
            "company_name": d["name"], "company_code": d["code"], "address": d["address"],
            "website": d["website"], "employees": d["employees"], "revenue": d["revenue"],
            "veiklos_sritis": d["sritis"], "veiklos_slugs": [x for x in (d["slugs"] or "").split(",") if x],
            "profile_url": pre + d["path"],
        })
    return {
        "category_slug": data["slug"], "scraped_at": data["at"], "status": data["status"],
        "error": data["error"], "skipped": data["skipped"], "rows": rows,
        "failures": [{"profile_url": pre + u, "reason": why} for u, why in data["failures"]],
    }


def cmd_merge(args):
    # Explicit file only: picking "the newest download" silently merged a stale file when a
    # new download was blocked by Chrome. Bare names are resolved against ~/Downloads.
    path = os.path.expanduser(args.input)
    if not os.path.exists(path) and os.sep not in args.input:
        path = os.path.join(DOWNLOADS, args.input)
    if not os.path.exists(path):
        sys.exit(f"input not found: {path} (was the download blocked? see SKILL.md fallback)")
    with open(path, "rb") as f:
        raw = f.read()
    if args.sha:
        got = hashlib.sha256(raw).hexdigest()[:16]
        if got != args.sha.lower():
            sys.exit(f"checksum mismatch: file {got} != extractor {args.sha} — the file was corrupted "
                     "in transfer; re-read the chunks and write it again. Nothing was merged.")
    data = load_result(raw.decode("utf-8"))
    slug = data["category_slug"]
    if args.slug and args.slug != slug:
        sys.exit(f"input is for '{slug}', not '{args.slug}'")
    out = csv_path(args.out_dir, slug)
    existing = {r["Company Code"] for r in read_csv(out)}
    scraped_at = data.get("scraped_at", "")

    failures = [{"profile_url": f.get("profile_url"), "reason": f.get("reason")}
                for f in data.get("failures", [])]
    valid = []
    for row in data.get("rows", []):
        reason = validate(row, slug)
        if reason:
            failures.append({"profile_url": row.get("profile_url"), "reason": reason})
        else:
            valid.append(row)

    # A code appearing twice in one batch means something was misread: reject all copies.
    counts = {}
    for row in valid:
        counts[row["company_code"].strip()] = counts.get(row["company_code"].strip(), 0) + 1
    new, skipped = [], 0
    for row in valid:
        code = row["company_code"].strip()
        if counts[code] > 1:
            failures.append({"profile_url": row["profile_url"], "reason": f"duplicate code in batch: {code}"})
        elif code in existing:
            skipped += 1
        else:
            new.append([
                row["company_name"].strip(), code, row.get("address") or "", row.get("website") or "",
                row.get("employees") or "", row.get("revenue") or "", row.get("veiklos_sritis") or "",
                row["profile_url"], scraped_at,
            ])

    if args.dry_run:
        w = csv.writer(sys.stdout)
        w.writerow(HEADER)
        w.writerows(new)
    elif new:
        os.makedirs(args.out_dir, exist_ok=True)
        fresh = not os.path.exists(out)
        with open(out, "a", encoding="utf-8-sig" if fresh else "utf-8", newline="") as f:
            w = csv.writer(f)
            if fresh:
                w.writerow(HEADER)
            w.writerows(new)

    print(json.dumps({
        "input": path, "csv": out, "dry_run": args.dry_run, "new": len(new),
        "skipped_existing": skipped + data.get("skipped", 0), "failed": len(failures),
        "failures": failures, "extractor_status": data.get("status"), "extractor_error": data.get("error"),
    }, ensure_ascii=False, indent=2), file=sys.stderr if args.dry_run else sys.stdout)
    return 0


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out-dir", default="out")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("lookup")
    s.add_argument("--name", required=True)
    s.set_defaults(fn=cmd_lookup)

    s = sub.add_parser("known")
    s.add_argument("--slug", required=True)
    s.set_defaults(fn=cmd_known)

    s = sub.add_parser("merge")
    s.add_argument("--input", required=True,
                   help="extractor JSON: a path, or the bare file name reported by the extractor (looked up in ~/Downloads)")
    s.add_argument("--sha", help="checksum from the extractor summary; verifies the file byte-exact (chunk mode)")
    s.add_argument("--slug", help="expected category slug (sanity check)")
    s.add_argument("--dry-run", action="store_true")
    s.set_defaults(fn=cmd_merge)

    args = p.parse_args()
    sys.exit(args.fn(args))


if __name__ == "__main__":
    main()
