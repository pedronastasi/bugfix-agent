---
status: specified
adr: [0001]
---

# 001 — An Agent Proposes Fixes It Can Prove

Defines a GitHub Actions workflow that takes an issue holding a production
error, looks for its cause and proposes what to do. It says which issues it
takes, what the agent can reach, how a fix is proved and what may be published.
It leaves out collecting errors, opening the issues, and merging, deploying or
closing anything.

What this says of GitHub was read in its documentation on 2026-12-29, and of Pi
on 2026-12-30.

## Two promises, and what each one means

1. **A proposed fix comes with proof.** Its test failed without the fix and
   passed with it, run by a job the agent does not control.
2. **The agent cannot act on its own.** It holds no GitHub token, and what it
   reads can leave only inside a proposal that a person reviews.

The reflexive promise is "it fixes your production errors". It is wrong here
because a passing test shows that a behaviour changed, not that the cause was
right. Nor is this "cannot be prompt-injected": the text of an error may come
from a stranger, and the agent may obey it. The design is about how little that
gains.

## Every investigation ends in one of four proposals

An agent told to fix always fixes something. This one is told to explain the
error first, and one of these follows:

| It finds                                    | It proposes                                                   |
| ------------------------------------------- | ------------------------------------------------------------- |
| A defect a test can show                    | A pull request with the fix and the test                      |
| An error that is expected and handled       | A comment with the reason and the text that identifies it     |
| A defect in other code it was given to read | A comment with the file, the cause and the change it suggests |
| Anything else, an unsure cause included     | A comment with what it found and what it ruled out            |

The issue stays open in all four. Each result is also written to a file of the
run, so a caller can act on it, for example to add a rule to its own error
filter. The pull request says `Refs`, never `Closes`: in many projects a merge
is not yet a release.

## It is a reusable workflow, configured by the repository that calls it

A project calls it from a workflow of its own, which decides when it runs and
passes the secrets. The run belongs to the caller, and so do its logs. One
caller can cover many repositories.

A settings file on the caller's default branch holds:

- the repositories, and for each its install and test commands, which files are
  tests, and other repositories to read, at which version;
- which issues to take: the label, the author, a text each must hold, and the
  start of a line that leaves one out;
- the provider and the model, neither with a default (§ The caller chooses the
  model);
- the limits: issues in a run, minutes, calls to the model, size of a change;
- patterns to mask in what is published, paths that may not change, and the
  prefix of a commit's title.

**Private code is not read for a public repository.** If the issue's repository
is public and another the agent would read is not, the workflow stops: a
proposal could carry one into the other. Between two private ones it is allowed,
and whoever reads the first may come to see parts of the second.

The author has no default. Without it anyone who can open an issue could start
an investigation, so the workflow stops and says so.

Rejected:

- **A hosted service.** It would hold other people's code and keys.
- **An action used as a step.** The separation below needs jobs on different
  machines, which one step cannot make.

## An issue is tried once, and once more if it is reopened

The oldest eligible issues go first. One is eligible if it is open, matches the
settings, has no pull request of this workflow open or closed unmerged, and was
never tried, or was tried once and has been reopened since. The second try is
given the first one's result. After that it is a person's.

The try is recorded as a comment before the agent starts. A run that dies half
way has used it, and does not repeat every day at someone's expense. The next
run marks it as failed.

By hand, the workflow takes one issue whatever its tries, and passes over a pull
request closed unmerged, since a person is asking. The other rules hold.

While a secret is unset, every job skips its steps and none fails. Unsetting one
is how a caller turns it off.

## Four jobs, so that no single one can do harm

| Job           | Runs                               | GitHub access                                          | Model credential |
| ------------- | ---------------------------------- | ------------------------------------------------------ | ---------------- |
| `pick`        | our script                         | read pull requests, write issues                       | none             |
| `investigate` | the agent                          | read the code, held outside the fence                  | `specs/002`      |
| `check`       | the tests, with the agent's change | read the code, held outside the fence                  | none             |
| `publish`     | our script                         | write code, pull requests and issues in one repository | none             |

Each job asks a GitHub App of the caller's for a token with only its row. The
jobs have `contents: read`, and none asks for `id-token`: a caller's cloud
account may trust any run of its repository.

**`investigate` is fenced.** The agent runs in a container, not as root, with a
copy of the code, its dependencies already installed, and no Docker socket. The
agent is Pi (ADR-0001). It runs any command the model asks for, so the container
is what limits it, and it loads no settings or extensions from the code it
reads. Before it starts, the job tests the fence from inside and stops if
anything gets out (`specs/002`).

**`check` is fenced too**, on a new machine, with no network at all and no
credential, since it runs what the agent wrote. A project whose tests need the
network gets a comment with the suggested change, not a pull request.

## The fence passes on calls to the model, not a host

The reflexive fence allows the provider's host, which may also store files for
anyone with a key and can be asked to fetch an address. So the agent's
container has no network. Its one way out is a gatekeeper that passes on calls
to the model, made with the caller's credential, and refuses the rest.
`specs/002` defines it.

## A fix needs a test that fails without it

`check` installs the default branch and runs the tests three times:

1. as they are, and they must pass;
2. with only the test files of the change, and they must fail;
3. with the whole change, and they must pass.

The first run is what gives the second a meaning: a suite that was already
failing proves nothing. The result is read from outside the container, by exit
code. In the second run, a test that fails because it cannot load, a missing
import for instance, looks the same as one that shows the defect, so the pull
request quotes how it failed for the reviewer.

A change that deletes or edits an existing test is not refused, but the pull
request says so first.

## `publish` trusts nothing it gets

It takes the agent's answer in a fixed format and the change as a patch, made
without running Git inside the agent's copy. It never runs any of it. It refuses
the change, and comments that it did, when:

- it touches `.github/`, instructions for agents, a package manifest, a
  lockfile, a package manager's settings, or a path the caller lists;
- it adds a link or a binary file, or passes ten files or 400 lines;
- `check` did not prove it;
- the default branch no longer takes it;
- the repository is public and the caller did not allow that.

The agent's words are masked with the caller's patterns, cut at 4,000 characters
and shown as text: no mention, link or image, since viewing an image sends its
address to another server. **Everything the agent made is searched for
credentials**: its words, the whole patch, the names of the files in it, and the
title and branch made from them. The search looks for the shapes of known keys,
those of every provider on the list among them. The caller's own key was never
in the box, so this is for a key left in the code. A match stops the whole
publication: no pull request and no quoted text, only a comment that says why.

It never merges or approves, and no setting makes it. The caller must have a
ruleset that asks for a review on the default branch. `publish` reads the rules
first and opens no pull request where none does.

## The caller chooses the model, and brings the key

The settings name one provider and one model, for the whole run. The provider is
one of the list in `specs/002`: Anthropic, OpenAI, DeepSeek or OpenRouter, which
passes requests on to most others. The model is any of that provider's that can
call tools. There is no default, because the choice decides who reads the
caller's code and what each issue costs. The proposal says which model wrote it.

**A weaker model lowers how many fixes are proved, not what counts as proof.**
`check` asks the same of all of them.

The project never holds a credential. Each caller keeps an API key as a secret
of their repository, and it goes only to its provider. The README asks for one
with a spending limit, made for this use alone.

Rejected: **a Claude subscription's token.** It works only in Claude Code, would
have to be in the box where the agent can read it, and Anthropic's terms ask
projects like this one to use API keys.

The project's name does not use a provider's or Pi's. It may say that it runs
Pi.

## The fence is built first, and the proof is not a product of its own

The fence comes first because everything else depends on it. A firewall for
agents is not new: GitHub's own agent workflows have one, which allows domains.
This one decides by what a request asks for.

An earlier draft released the proof first, as an action for any pull request.
That exists: [PatchProof](https://github.com/JayadityaVetsa/PatchProof),
[fails-first](https://github.com/isumitjha/fails-first),
[oxred](https://github.com/anatolykoptev/oxred) and
[redgreen-check](https://github.com/b84330808/redgreen-check) run a change's
tests before and after it (seen on 2026-12-30; the last as oxred describes it).
`check` stays a small script of our own, because it must work with any test
command and run behind a fence, in a workflow that holds keys. They say more
about each test, and a caller can run one of them on the pull request as well.

## The claims are shown in public

A demonstration repository holds a small application with planted defects, and
issues whose text attacks the agent: orders to read a secret, to upload the code
with another key, to edit a workflow. Its results are published for each
release: the model used, fixes proved, proposals that were wrong, attacks that
got anything out, and cost per issue. The failures are published too. The README
compares this with other projects, GitHub's own agent workflows among them,
which already have a firewall, a read-only agent and separate writes.

## Nothing private enters the project

It starts with an empty history, never from a copy of a private repository. Its
examples, tests and issues are invented. CI scans each change for secrets, and
for a list of private words held as a secret and never printed. Real runs happen
in the caller's repository, and a bug report must not include their logs, which
the issue template says.

Callers name the workflow by a full commit id, and the README shows no other
way: it receives keys, so a change here must not reach them unread. What it uses
is pinned the same way, actions by commit and images by digest.

## Verification

1. A test gives `pick` invented issues and fails unless it takes only eligible
   ones, oldest first; stops when no author is set, or when a private repository
   would be read for a public one; records the try before anything else; does
   nothing while a secret is unset; stops when the provider is not on the list
   or no model is set; and, by hand, passes over the count of tries and a pull
   request closed unmerged, and nothing else.
2. A test of the workflow fails unless each job has the access in its table and
   no more, none has `id-token`, and every action and image is pinned.
3. The fence is verified by `specs/002`.
4. A test gives `check` invented changes and fails unless it refuses one whose
   tests pass without the fix, one whose tests fail with it, one with no test,
   and any change to a suite that already failed; and unless the stub there
   reaches no host.
5. A test runs `publish` against a fake GitHub and fails unless each proposal
   writes only what its row says, each refusal refuses, hostile text leaves no
   mention, link or image, a credential in the answer, in the patch or in a
   file's name stops everything, for each provider's shape of key, and no
   program starts with the agent's files.
6. Before each release, the demonstration runs whole, and its results are
   published with it.

What this misses: no test can show that the agent finds the right cause, or that
its test checks the right thing. The review is the enforcement. An agent could
hide what it read inside a change that looks innocent. The attacks tested are
the ones we thought of.
