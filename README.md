# bugfix-agent

An agent that takes a production error from a GitHub issue, looks for its cause
and proposes a fix with proof: a test that failed without the fix and passed
with it. It never merges.

**It cannot be used yet.** The design is in
[spec 001](specs/001-an-agent-proposes-fixes-it-can-prove.md). Three parts
are built: the choice of issues, the closed box the agent runs in, and the check
that proves a fix.

The agent is [Pi](https://pi.dev/), with
the model each caller chooses, and the box lets out nothing but calls to that
model, as [spec 002](specs/002-the-fence-passes-on-only-calls-to-the-model.md)
says. `pnpm test:fence` starts it with Docker, against a fake API.

The check runs the project's tests three times: as they are, with only the tests
of the change, and with the whole change. They must pass, fail and pass, in
containers with no network, as
[spec 003](specs/003-a-fix-is-proved-by-three-runs-of-the-tests.md) says.
`pnpm test:check` tries it with Docker, on invented projects.

The choice takes the oldest issues that match the caller's settings, and writes
each try on its issue before the agent starts, as
[spec 005](specs/005-an-issue-is-tried-once-and-the-try-is-written-first.md)
says, with an example of the settings.

## The provider and its key

| Provider   | Name in the settings | Its terms                                                                                                          |
| ---------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Anthropic  | `anthropic`          | [Commercial terms](https://www.anthropic.com/legal/commercial-terms)                                               |
| OpenAI     | `openai`             | [Services agreement](https://openai.com/policies/services-agreement/)                                              |
| DeepSeek   | `deepseek`           | [Open platform terms](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html)        |
| OpenRouter | `openrouter`         | [Terms](https://openrouter.ai/terms) and [what is kept](https://openrouter.ai/docs/guides/privacy/data-collection) |

- Use an API key made for this alone, with a spending limit. It stays outside the
  box.
- The model reads all the code in the box, so the code goes to the provider, and
  through OpenRouter to whichever company runs the model. Read their terms first.
- At OpenRouter, use an account with no
  [default plugins](https://openrouter.ai/settings/plugins). One of them searches
  the web on every request, and an account can forbid a request to turn it off.

## Licence

[MIT](LICENSE)
