---
status: standing
---

# 000 — Constitution

Non-negotiable principles for this repository. Every spec, ADR and pull request
is checked against this document. Changing a principle requires an ADR that
supersedes the relevant clause.

## C1. No private data in version control

Names, code, errors, logs, issues, addresses and keys from any repository that
uses this project never enter git history, including as test fixtures, examples
or commit messages. Every example is invented.

_Enforced by:_ CI secret scanning (gitleaks). Review for anything a scanner
cannot recognise as a secret.
_Rationale:_ this repository is public, and scrubbing history later is
unreliable; never committing is the only guarantee that holds.

## C2. Fail closed

When a safety check cannot be completed — a fence that cannot be tested, a
request that is not recognised, a proof that did not finish — nothing is let
through or published, and the run says so.

_Enforced by:_ a test per failure path.

## C3. It never merges, approves or closes

The project proposes. No code path merges or approves a pull request, or closes
an issue, and no setting turns that on.

_Enforced by:_ a test of this repository's workflows: no command or call that
merges, approves or closes, and no write access but what it lists. It cannot see
inside the shared workflows they call, which are pinned to a commit, so a person
reads each new version.
_Rationale:_ the text the agent reads may come from a stranger. A person's
review is the last control, so nothing here may stand in for it.

## C4. Tests assert against specs, not implementation

A behavioural test cites the spec clause it enforces. A test that breaks
because a spec changed is a finding, not a test to update mechanically.

_Enforced by:_ the spec-index check in CI: an `implemented` spec with no citing
test fails the build.

## C5. English in the repository

Code, comments, tests, commit messages, specs and ADRs are in English.

_Enforced by:_ review, and the non-English check in `/sdlc:open-pr`.
