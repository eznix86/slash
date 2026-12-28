---
description: Let the agent search the web and read public pages, and see what is sent and to whom.
---

# Web

The agent and both kinds of subagent can search the web with `web_search` and read a page with `web_read`. No key or account is needed.

```text
› search the web for the latest Bun release notes
```

## What is sent

| What the agent does | What is sent                                      | To whom                                              |
| ------------------- | ------------------------------------------------- | ---------------------------------------------------- |
| searches            | the search words and the number of results wanted | [Exa](https://exa.ai), at `mcp.exa.ai`               |
| reads a page        | the address of the page                           | the server of the page, and each one it redirects to |

Both send `slash` as the user agent. No cookies, logins or environment values are sent. What comes back goes to your model with the rest of the conversation.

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

After an answer has used the web, the agent cannot add, change or remove a [memory](./memory) note until your next message.
