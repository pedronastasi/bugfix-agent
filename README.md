# bugfix-agent

An agent that takes a production error from a GitHub issue, looks for its cause
and proposes a fix with proof: a test that failed without the fix and passed
with it. It never merges.

**It cannot be used yet.** The design is in
[spec 001](specs/001-an-agent-proposes-fixes-it-can-prove.md). The first part is
built: the closed box the agent runs in, in
[spec 002](specs/002-the-fence-passes-on-only-calls-to-the-model.md).
`pnpm test:fence` starts it with Docker, against a fake API.

## Licence

[MIT](LICENSE)
