# rekvizitai-agent

A Claude Code skill that finds Lithuanian companies on [rekvizitai.vz.lt](https://rekvizitai.vz.lt) and saves them to a CSV (opens in Excel or Numbers). Claude can also read about the companies and keep only the ones that fit what you're looking for.

## Setup

You need [Claude Code](https://code.claude.com), Chrome, Python 3 and a claude.ai account.

1. In Claude Code, say: `Install the company-research skill from https://github.com/soverya/rekvizitai-agent`
2. Add the [Claude in Chrome](https://claude.com/claude-in-chrome) extension and sign in with the same account.
3. Start Claude with `claude --chrome`, then run `/chrome` to check it's connected.

Allow the extension to use `rekvizitai.vz.lt` when it asks.

## Usage

```
/company-research 20 companies in "Logistikos paslaugos"
/company-research 30 companies in "Akumuliatoriai", Vilnius
```

Categories are broad, so the useful part is describing who you actually want. Claude reads each company's Rekvizitai profile and website, then tells you who fits and why:

```
/company-research 40 companies in "Logistikos paslaugos", then which also offer cold-chain transport?

Which of these run their own warehouse and do e-commerce fulfilment, not just transport?

Which own their trucks, and which only broker cargo for others?

Who has their own tracking software? Ignore anyone using only third-party tools.

Klaipėda companies with container haulage and customs clearance, 50+ employees.
```

You get matches with the evidence, an "unclear" list (never guessed) and companies with no working website. Say "save the matches to `out/shortlist.csv`" to keep them.

Tips: say what counts as a yes, narrow first (city, size, small batches of 10–20), and treat the result as a shortlist. It only knows what a company published.

## How it works

1. Claude finds the exact category and collects companies in a Chrome tab (about 1.5 s each, no clicking).
2. It shows what it found and any it rejected, and **asks before saving**.
3. It appends new companies to `out/<category>.csv`. Companies already there are skipped, so re-running only adds new ones.

Each row has name, company code, address, website, employees, revenue, categories and profile link. A company is rejected, with the reason, if its code is missing or invalid (VAT number, postal code, duplicate) or it isn't really in your category. Nothing is guessed.

## Big runs

By default Claude copies results out of the tab through its own context, about 55k tokens per 100 companies. Fine up to ~50. For more, let Chrome save the file itself (about 200 tokens at any size):

> Chrome → Settings → Privacy and security → Site settings → Additional permissions → Automatic downloads → allow `https://rekvizitai.vz.lt`

Then add "use download mode" to your request.

## Troubleshooting

| Problem | Fix |
|---|---|
| `/chrome` not connected | Open Chrome, restart with `claude --chrome`, reconnect. |
| "Just a moment…" | Cloudflare check. Wait, or let it pass in that tab, then run again. |
| "Category not found" | Pick a suggestion, or see `.claude/skills/company-research/veiklos_sritys.json`. |
| Many "HTTP 403" | Reload the Rekvizitai page in Chrome and run again. Finished companies are skipped. |
| "Checksum mismatch" | Nothing was saved. Ask Claude to read it again. |
| Broken accents in Excel | Use *Data → From Text/CSV* and choose UTF-8. |

Only use data you're allowed to use, and keep the default request delay.
