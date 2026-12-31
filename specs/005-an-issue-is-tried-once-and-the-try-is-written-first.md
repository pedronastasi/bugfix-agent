---
status: implemented
implemented: 2026-12-31
pr: 20
constitution: [C2]
---

# 005 — An Issue Is Tried Once, and the Try Is Written First

Defines the `pick` of `specs/001`: the settings file and how it is read, which
issues are taken, how a try is recorded and what the other jobs get. It leaves
out the investigation and the workflow's job that calls this, which are still
`specs/001`.

What this says of GitHub was read in its documentation on 2026-12-31.

## The settings are read whole, or nothing starts

The settings are one JSON file, `.github/bugfix-agent.json`, on the default
branch of the caller's repository:

```json
{
  "repositories": [
    {
      "name": "example/shop",
      "install": "npm ci",
      "test": "npm test",
      "testFiles": ["test/**"],
      "reads": [{ "name": "example/prices", "version": "v2.1.0" }],
      "publicPullRequests": false
    }
  ],
  "issues": {
    "label": "production-error",
    "authors": ["example-collector[bot]"],
    "contains": "Stack trace",
    "skipLine": "Ignore:"
  },
  "model": { "provider": "openai", "name": "example-model" },
  "limits": { "agentMinutes": 20, "stepMinutes": 10 },
  "mask": ["customer-\\d+"],
  "paths": ["db/migrations/**"],
  "titlePrefix": "fix: "
}
```

These may be left out: `reads`, `publicPullRequests` (which is then `false`),
`contains`, `skipLine`, `mask`, `paths`, `titlePrefix`, and in `limits` the ones
with a default: `issues` in a run, 1; `requests` to the model, 200
(`specs/002`); `files`, 10, and `lines`, 400 (`specs/004`). The rest must be
there.

An empty text stops the run wherever it is, since an empty filter would match
everything. Only `titlePrefix` may be empty, which is the same as leaving it out.
Of the lists, `reads`, `mask` and `paths` may be empty.

**The reflexive reader ignores what it does not know**, so a misspelt `"author"`
would be a filter that filters nothing. Here an unknown name, a missing one, a
value of another type, a pattern that is not valid, a provider that is not in
`specs/002` or a model it refuses stops the run. The message names the setting,
and nothing has been written yet (C2).

**The authors have no default.** Without them, anyone who can open an issue
could start an investigation.

All the repositories have the same owner, since a GitHub App's token reaches one
account. A run for another owner is another caller. One repository listed twice
stops the run too, since its issues would be taken twice, and so does a comma in
the label, which GitHub reads as two labels. The patterns of `mask` are
JavaScript's, with the flag `u`, and whoever uses them must use it too.

Rejected: **YAML**, which people expect here. Node does not read it, and this
would be the only package the program needs to run, installed in a job that can
write on issues.

## Private code never moves to where more people can read

Two leaks are possible before anyone reads a proposal, so `pick` asks GitHub how
visible each repository is and stops the whole run when:

- **a repository in `reads` is less visible than the one with the issue**, since
  a proposal could carry its code there;
- **a repository with issues, or in `reads`, is less visible than the caller's
  own.** The run belongs to the caller, and the jobs pass each other the patch
  and the agent's words in files that whoever can read the caller's repository
  can download.

Public is the most visible, then internal, then private. Between two private
ones it is allowed, and whoever reads the first may come to see parts of the
second. A visibility that cannot be read, or is none of the three, stops the
run.

## Which issues are taken

An issue is eligible if all of this holds:

- it is open, is not a pull request, and has the label;
- its author is one of `authors`. The label and the text do not replace this:
  others may be able to write them;
- its text holds `contains`, and no line of it starts with `skipLine`;
- no pull request of this workflow for it is open, or was closed without being
  merged;
- no try of it is still going, which is one with no result that began less than
  24 hours ago (§ The try is written before the agent starts), even if the issue
  has been reopened since;
- it was never tried, or it was tried once and has been reopened since the try
  began. After a second try it is a person's.

The oldest go first, over all the repositories together, up to the limit of
`issues`.

**By hand**, a person names one issue. The number of tries and a pull request
closed without being merged do not count then, since a person is asking.
Everything else does, the author and an open pull request included, and so does
a try that is still going.

**While a secret is unset, `pick` does nothing and does not fail**, even if the
settings are wrong. Unsetting one is how a caller turns the project off. The
workflow tells `pick` only whether each secret is set, never its value.

## Only the App's own marks count

A try is recorded in a comment on the issue. The first line of each comment of
ours is a mark that GitHub does not show:

| Comment                          | Written by | First line                             |
| -------------------------------- | ---------- | -------------------------------------- |
| A try begins                     | `pick`     | `<!-- bugfix-agent: try 1 started -->` |
| It died, in the same comment     | `pick`     | `<!-- bugfix-agent: try 1 dead -->`    |
| Its result, if that is a comment | `publish`  | `<!-- bugfix-agent: try 1 result -->`  |

A try that comes after others has the number after the highest one recorded.

A result can also be a pull request, from a branch of the same repository named
exactly `bugfix-agent/issue-<issue>-try-<try>`, such as
`bugfix-agent/issue-12-try-1`.

Anyone can write that line in a comment, or give a fork's branch that name, and
so use up the tries of an issue or block it. So a mark counts only in a comment
by the App's own account, on its first line, and a pull request only if the App
opened it from the repository itself.

## The try is written before the agent starts

The reflexive order is to record a try when it ends. Then a run that dies leaves
no trace, and the same issue is tried again every day at someone's expense.

So everything is read first, for all the repositories, and if any of it fails
nothing is written. Then, for each issue taken, `pick` writes the comment, and
passes the issue on only if GitHub confirms it. A write is sent once: without an
answer the issue is not passed on, and the job fails.

**Two runs can take the same issue.** So after writing, `pick` reads the
comments again. If another one of the App records the same try with a lower id,
that run has it, and this one changes its own comment to say so, without a mark,
and leaves the issue. Ids decide and not times, since GitHub gives times in
whole seconds and two can be equal. If the comments cannot be read again, nobody
knows who has it: the issue is not passed on, and the job fails.

The same holds for a change to a comment: if GitHub does not confirm it, the job
fails. A job that fails passes on no issue at all, and the tries it recorded are
used.

**A try with no result after 24 hours is dead.** Until then its issue is left
alone. After that, the next run that finds the issue open and matching the
settings changes the try's comment to say that it did not finish, and its mark
from `started` to `dead`, so it is done once. It was a try
all the same. If a result comes later, the result counts. The time is chosen,
not measured: longer than a run should take, and shorter than the wait of a
person who asks why nothing came.

## A later try knows what the last one said, and what the team answered

A try after the first gets the last result: the comment, or the text of the pull
request and whether it was merged. If the try died, it gets that.

It also gets the comments written on the issue since that result was written or
its pull request opened, or since a dead try began, by people whom GitHub calls
the repository's owner, members or collaborators. That is how "wrong, look at
the rounding" reaches the agent. Those of anyone else are left out, and so are
those of bots: in a public repository, any stranger could be giving the orders.

A first try gets no comments, only the issue's title and text.

## What the other jobs get

- **What may be trusted**: for each issue taken, its repository, its number, the
  try's and whether a person asked; and the settings as they were checked, so
  that no job reads them again and finds something else.
- **What may not**: for each issue, a file with its title, its text, the last
  result and the team's comments.

They are apart so that no job takes a stranger's text for a setting. The log and
the summary say how many issues were looked at, which were taken and why each
other one was not, by its number. They hold no text from an issue.

## Verification

1. A test gives settings and fails unless the example above is read with its
   defaults, and each of these stops the run before any request that writes,
   with the setting's name: each required one missing, an unknown name at every
   level, a value of another type, a pattern that is not valid, no authors, an
   unknown provider, a model that `specs/002` refuses, and repositories of two
   owners.
2. A test fails unless every pair of visibilities, for the caller's repository,
   the issue's and one it reads, is allowed or stopped as § Private code says,
   and one that cannot be read stops the run.
3. A test gives a fake GitHub with invented issues, one for each thing that
   makes one not eligible, and more than one page of them. It fails unless only
   the eligible are taken, oldest first over two repositories, up to the limit.
4. A test takes the same issues by hand, and fails unless only the number of
   tries and a pull request closed without being merged are passed over.
5. A test fails if any request is made while a secret is unset, or if that fails
   the job.
6. A test forges each mark: in a stranger's comment, below the first line of one
   of the App's, and in a pull request from a fork and in one by another
   account. It fails if any counts.
7. A test fails unless the try is recorded before the issue is passed on; if
   anything is written when a read fails, at each read in turn; if an issue is
   passed on when its comment, the reading after it or a change to a comment
   gets an error or no answer; or if a write is sent twice.
8. A test runs two at once on one issue, in each order and with comments of the
   same second, and fails unless exactly one, that of the lower id, passes it
   on.
9. A test moves the clock, and fails unless a try with no result blocks its
   issue for 24 hours, reopened or not and by hand too, and is marked as dead
   after, once, and counts as a try.
10. A test fails unless a later try gets the last result, for a comment, a pull
    request merged and one closed, and a dead try; and the comments since then
    by an owner, a member and a collaborator, and by no one else, no bot, and
    none from before.
11. A test puts a text that can be recognised in every part of an issue and its
    comments, and fails if it is found outside the file that is not trusted, or
    in the log or the summary.
12. By hand before the first release: GitHub's real answers for a comment by the
    App, by a member and by a stranger are the ones the tests invent.

What this misses: an account in `authors` that copies a stranger's words into an
issue passes them to the agent, which is what an error collector does. The fence
is for that. A person with write access can edit the App's comments, and so its
marks. GitHub may not show the App that someone is a member when their
membership is private, and then their comments are left out.
