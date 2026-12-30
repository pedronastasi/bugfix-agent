# bugfix-agent

An agent that takes a production error from a GitHub issue, looks for its cause
and proposes a fix with proof: a test that failed without the fix and passed
with it. It never merges.

**Nothing is built yet.** The design is in
[spec 001](specs/001-an-agent-proposes-fixes-it-can-prove.md). The first part to
build is the closed box the agent runs in, in
[spec 002](specs/002-the-fence-passes-on-only-calls-to-the-model.md).

## Licence

[MIT](LICENSE)
