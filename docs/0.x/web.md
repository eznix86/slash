---
description: Let the agent search the web and read public pages, and see what is sent and to whom.
---

# Web

The agent and both kinds of subagent can search the web with `web_search` and read a page with `web_read`. No key or account is needed. Five search services share the work.

```text
› search the web for the latest Bun release notes
```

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

Each search goes to the next service that is on. When one refuses or does not answer in 8 seconds, the next one gets the same words. So one search can reach more than one service. The tool line names the service while it searches, then the one that answered. In a narrow window the search words are cut first. Ctrl+O also shows which services were tried before it, and why each was left.

```text
● Searched the web · Bun 1.5 release notes · Keenable
```

### Choose services

In `/ settings`, open `Web search`. Space turns a service on or off. At least one stays on.

```bash
/ settings web-search              # one line per service
/ settings web-search exa off
/ settings web-search exa on
```

To use only one, turn the others off.

### Add a key

A key is optional. In `/ settings`, open `Web search`, press Enter on the service and choose `Add a key`. The same place replaces and removes it. A key is typed only there, so it does not land in your shell history. It is kept in `~/.slash/search-keys.json`, goes only to its own service, and the agent is asked about before it reads that file. If that file is damaged, a search stops and names it: fix it, or delete it and add the keys again.

### Pauses

A service that is at its limit or not reachable is left out for a while, so later searches do not wait for it. The pause is as long as the service says, else 10 minutes for a limit and 1 minute for an outage. It doubles with each failure in a row, up to 6 hours and 30 minutes. A refused key pauses the service until you change or remove the key. When another service answers in its place, slash says so once. Turning the service on ends a pause. `/ settings web-search` shows the pauses.

## What it reads

`web_read` reads only `http` and `https` pages on public addresses. It refuses this machine, your local network and reserved addresses, also behind a name or a redirect, and the addresses and networks of this machine's network interfaces. It connects straight to the address that it checked and does not use `HTTP_PROXY`.

| Limit                | Value                                                 |
| -------------------- | ----------------------------------------------------- |
| PDF files and images | not read                                              |
| Size                 | stops at 5 MB                                         |
| Time                 | stops at 30 seconds                                   |
| Slow text conversion | the page is refused                                   |
| Long page            | read in parts, up to 32 KB or 1,500 lines in one call |
| HTML page            | its text is cut after 2,000,000 characters            |

After an answer has used the web, the agent cannot add, change or remove a [memory](./memory) note until your next message. A search that failed counts too.
