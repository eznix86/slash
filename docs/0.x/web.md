---
description: Let the agent search the web and read public pages, and see what is sent and to whom.
---

# Web

The agent and its subagents can search the web and read public pages. No key or account is needed.

```text
› search the web for the latest Bun release notes
● Searched the web · Bun 1.5 release notes · Keenable
```

The row names the search service that answered. Ctrl+O also shows the services that were tried before it, and why.

## What is sent

| What the agent does | What is sent                                      | To whom                                              |
| ------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| searches            | the search words and the number of results wanted | one [search service](#search-services)               |
| reads a page        | the address of the page                           | the server of the page, and each one it redirects to |

Both send `slash` as the user agent. No cookies, logins or environment values are sent. What comes back goes to your model with the rest of the conversation.

## Search services

| Name        | Service                                | Address              |
| ----------- | -------------------------------------- | -------------------- |
| `exa`       | [Exa](https://exa.ai)                  | `mcp.exa.ai`         |
| `parallel`  | [Parallel](https://parallel.ai)        | `search.parallel.ai` |
| `keenable`  | [Keenable](https://keenable.ai)        | `api.keenable.ai`    |
| `you`       | [You.com](https://you.com)             | `api.you.com`        |
| `firecrawl` | [Firecrawl](https://www.firecrawl.dev) | `mcp.firecrawl.dev`  |

A service can keep the search words and use them under its own privacy policy. [Turn off](#choose-services) the ones you do not want.

Each search goes to the next service that is on. When one refuses or does not answer in 8 seconds, the next one gets the same words, so one search can reach more than one service.

### Choose services

In `/ settings`, open `Web search`. Space turns a service on or off. At least one stays on. To use only one, turn the others off.

```bash
/ settings web-search              # one line per service
/ settings web-search exa off
/ settings web-search exa on
```

### Add a key

A key is optional. In `/ settings`, open `Web search`, press Enter on the service and choose `Add a key`. The same place replaces and removes it. A key is typed only there, so it does not land in your shell history.

The key is kept in `~/.slash/search-keys.json` and goes only to its own service. The agent is asked about before it reads that file. If the file is damaged, a search stops and names it. Fix it, or delete it and add the keys again.

### Pauses

A service that is at its limit or cannot be reached is left out for a while. A refused key pauses the service until you change or remove it. `/ settings web-search` shows the pauses, and turning a service on ends one.

## What it can read

Public `http` and `https` pages only. It refuses this computer, your local network and reserved addresses, also behind a name or a redirect. It does not use `HTTP_PROXY`. PDF files and images are not read, and a page stops at 5 MB or 30 seconds. A long page is read in parts.

After an answer has used the web, the agent cannot change a [memory](./memory) note until your next message.
