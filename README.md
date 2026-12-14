# rekvizitai-agent

Claude Code skill that pulls Lithuanian companies from [rekvizitai.vz.lt](https://rekvizitai.vz.lt) by Veiklos sritis and saves them to Airtable.

## Setup

You need: [Claude Code](https://code.claude.com), Chrome, an Airtable MCP connection, and a claude.ai login.

**1. Install the skill**

Open Claude Code and tell it:

```
Install the company-research skill from https://github.com/soverya/rekvizitai-agent
```

**2. Install Claude in Chrome**

Add the extension from https://claude.com/claude-in-chrome and sign in with the same claude.ai account you use for Claude Code.

**3. Launch with Chrome**

```bash
claude --chrome
```

**4. Check the browser is connected**

Inside Claude, run:

```
/chrome
```

It should show the browser as connected. If it doesn't, reconnect from there.

## Usage

```
/company-research 20 companies in "Logistikos paslaugos", Vilnius
```

Before anything is written to Airtable, Claude shows you every record and waits for a "yes".
