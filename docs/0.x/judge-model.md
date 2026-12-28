---
description: Choose the model that checks commands before they run, and see what it gets and costs.
---

# The judge model

The judge is a small model that checks a command before it runs. It decides whether to [ask you](./questions). To see or change it:

```bash
/ settings judge-model
```

## Which one to choose

slash recommends jev, a model made for this check. With jev, your command also goes to TypeSafe, whose model it is, directly or through OpenRouter.

At the first start, slash asks. With a chat model of OpenRouter, it looks like this:

```text
Who checks commands before they run?

› jev 1.16               OpenRouter · recommended · made for this
  Claude Haiku 5.5       OpenRouter · tested
  GPT-6 Luna             OpenRouter
  Always ask me          no model checks
  Another model…
```

Press Enter to take the first row, or type to filter. Esc takes the first row too. `tested` marks the models that were measured as a judge.

The list can offer:

| Choice                                | What it means                                                     |
| ------------------------------------- | ----------------------------------------------------------------- |
| a model of your chat provider         | your commands go to that company. With jev, also to TypeSafe      |
| a model of another connected provider | your commands go to that company too                              |
| TypeSafe, OpenRouter, Anthropic       | shown when not connected. slash asks for the key or the login     |
| `Always ask me`                       | no model. slash asks about every command but the obvious reads    |
| `Another model…`                      | all other models                                                  |

Your chat model stays as it is. With a local model, `Always ask me` is first, so that nothing leaves your computer. When TypeSafe or OpenRouter is connected, jev is first there too: pick another row to keep your commands local.

If you never chose, the setting is `automatic`: slash takes a small model of your chat provider. When there is none, it asks you.

## What it checks

The judge checks the commands that the agent runs on this computer. In a [terminal](./terminals) and on a [machine](./machines), only the [fixed rules](./asked-rules) ask.

## What it gets and costs

The judge gets the command, the folder and a few facts, not your conversation. See [what is sent](./privacy#the-judge).

Each command that the judge checks costs a little, and counts for your [cost limit](./costs#the-limit). The same command is checked once in a session, until it or its script changes.

When the judge fails, is not sure or takes more than 20 seconds, slash asks you. A model is right most of the time, not always. To decide each command yourself, choose `Always ask me`.
