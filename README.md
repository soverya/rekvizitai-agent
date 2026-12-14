# rekvizitai-agent

A Claude Code skill that collects Lithuanian companies from [rekvizitai.vz.lt](https://rekvizitai.vz.lt) by business category (*Veiklos sritis*) and saves them to a CSV file you can open in Excel or Numbers.

For each company you get: name, company code, address, website, employees, revenue, categories, profile link.

## 1. One-time setup

You need [Claude Code](https://code.claude.com), Google Chrome, Python 3 and a claude.ai account.

1. **Install the skill.** Open Claude Code and say:
   ```
   Install the company-research skill from https://github.com/soverya/rekvizitai-agent
   ```
2. **Install Claude in Chrome.** Add the extension from https://claude.com/claude-in-chrome and sign in with the same claude.ai account you use for Claude Code.
3. **Start Claude Code with Chrome connected:**
   ```bash
   claude --chrome
   ```
4. **Check the connection.** Inside Claude, run `/chrome`. It should say the browser is connected.

The first time, the extension may ask whether Claude may use `rekvizitai.vz.lt`. Allow it.

## 2. Scrape companies

Type the command and say what you want:

```
/company-research 20 companies in "Logistikos paslaugos"
```

Add a city if you only want companies from one place:

```
/company-research 30 companies in "Akumuliatoriai", Vilnius
```

What happens:

1. Claude finds the exact category on Rekvizitai. If your wording is ambiguous, it shows close matches and asks you to pick. The full list of categories is in `veiklos_sritys.csv`.
2. It opens Rekvizitai in a Chrome tab and collects the companies. This takes roughly 1.5 seconds per company, so 20 companies is about 30 seconds. You don't need to click anything.
3. It shows you the companies it found and any it had to reject, and **asks before saving**. Reply "yes" to save.
4. It adds them to `out/<category>.csv` and closes the tab.

Your CSV is in the `out/` folder of the directory where you ran Claude Code, for example `out/akumuliatoriai.csv`.

### Running it again

Run the same command again whenever you like. Companies already in the CSV are skipped automatically, so each run only adds **new** ones. To grow a list from 20 to 50 companies, run it again and ask for 30 more.

### What gets rejected (on purpose)

Claude won't save a company if its company code is missing, isn't 7–9 digits, looks like a VAT number (`LT…`) or a postal code, appears twice in one batch, or the company doesn't actually belong to the category you asked for (Rekvizitai shows some promoted listings). Rejected companies are listed with the reason; nothing is guessed or filled in.

## 3. Large runs: how tokens work

The scraping itself runs inside your Chrome tab and costs nothing. But the results have to get from the tab to a file, and by default Claude does that by reading them out of the page in small pieces and writing them to disk. **So every company passes through Claude's context twice.** A checksum proves the copy is exact, and nothing is saved if it isn't.

Rough cost (a company is about 480 characters; token counts are estimates):

| Companies | Approx. tokens |
|---|---|
| 25 | ~15k |
| 100 | ~55k |
| 500 | ~250k+ (not practical) |

Those tokens stay in the conversation, so later messages re-read them too.

**For more than ~50 companies, let Chrome save the file itself.** That costs about 200 tokens whatever the size. Allow it once:

> Chrome → Settings → Privacy and security → Site settings → Additional permissions → Automatic downloads → under "Allowed to automatically download multiple files", add `https://rekvizitai.vz.lt`

Then ask for it:

```
/company-research 300 companies in "Logistikos paslaugos", use download mode
```

Without that permission Chrome silently blocks the download, and Claude falls back to the slower method. Claude never changes your Chrome settings itself.

Other ways to keep cost down: run several smaller batches (finished companies are skipped), and use the city filter so you don't scrape companies you'll throw away.

## Troubleshooting

| Problem | What to do |
|---|---|
| `/chrome` says not connected | Make sure Chrome is open with the extension installed, restart with `claude --chrome`, and use `/chrome` to reconnect. |
| Page says "Just a moment…" | That's Cloudflare's check. Wait a few seconds; if it stays, open the page in that Chrome tab yourself and let it pass, then run the command again. |
| "Category not found" | Pick one of the suggestions Claude shows, or look up the exact name in `veiklos_sritys.csv`. |
| "Checksum mismatch" | The copy from the tab got corrupted. Nothing was saved. Ask Claude to read it again. |
| Only 0–few new companies found | The category may be small, or you've already collected most of it. Check the existing CSV. |
| Many companies fail with "HTTP 403" | Cloudflare is challenging the tab. Reload the Rekvizitai page in Chrome and run the command again; finished companies are skipped. |
| Names or accents look broken in Excel | Open the file via Excel's *Data → From Text/CSV* and choose UTF-8. Numbers opens it fine. |

Use this only for data you're allowed to use, and keep the delay between requests polite (the default is fine).
