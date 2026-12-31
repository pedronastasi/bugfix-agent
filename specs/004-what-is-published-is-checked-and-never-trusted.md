---
status: specified
constitution: [C2, C3]
---

# 004 — What Is Published Is Checked and Never Trusted

Defines the `publish` of `specs/001`: what it takes from the other jobs, what
makes it refuse, what it writes on GitHub and in which form. It leaves out
choosing issues, the investigation, and the workflow's job that calls this,
which are still `specs/001`, and the proof, which is `specs/003`.

What this says of GitHub was read in its documentation on 2026-12-31.

## The job that can write is the one that must believe nothing

The reflexive last step pushes the agent's branch and opens a pull request with
its words. It is wrong here because this is the only job that can write code,
and all it is given may have been written by whoever wrote the error. So it
builds each thing it writes from parts it has checked, and a part it does not
recognise stops it (C2).

| It gets                               | From          | Trusted                         |
| ------------------------------------- | ------------- | ------------------------------- |
| The repository, the issue, the try    | `pick`        | yes                             |
| The settings as checked (`specs/005`) | `pick`        | yes                             |
| The agent's answer, and its patch     | `investigate` | no                              |
| Whether the fix is proved, and where  | `check`       | yes, but not the texts it holds |

`check` also says which commit it proved the change on, and the patch's SHA-256.
A patch with another one is refused, so what is published is what was proved.
`specs/003` has neither yet: the change that builds this spec adds them there.

## The agent answers in a fixed format

The answer is JSON, no larger than 64 KiB, with these fields and no others, all
of them texts:

| `outcome`   | Its other fields                                     |
| ----------- | ---------------------------------------------------- |
| `fix`       | `title`, `explanation`                               |
| `expected`  | `explanation`, `identifies`                          |
| `elsewhere` | `explanation`, `repository`, `file` and `suggestion` |
| `unsure`    | `explanation`, `ruledOut`                            |

They are the four proposals of `specs/001`. A missing, empty or unknown field
makes the whole answer unreadable, and the comment says that and quotes nothing.
`repository` must be one the caller let the agent read. A `fix` needs a patch,
and a patch that comes with any other outcome is not used: the comment says that
there was one.

## A credential stops everything

Before anything is masked, cut or written, everything the agent made is
searched: each field of the answer, the whole patch with the lines it removes
and those around them, the names of its files, and the texts from `check`.

The search looks for the shapes of the keys of every provider in `specs/002`, of
GitHub's tokens, of the keys of AWS, Google, Slack, Stripe and npm, and for the
header of a private key, besides the very token this job holds. On a match there
is no pull request and no quoted text, only a comment that says which part held
which kind of key, and never the key. The result file says the same and no more.

An invented key in a test matches too. That is a proposal lost and a person who
looks, which is the cheaper mistake.

## A change is refused for where it is, what it is or what it lacks

`publish` refuses the change, and comments that it did, when:

- **it touches a path that acts without being read**, at any depth and in any
  case: `.github/`; instructions and settings for agents, such as `AGENTS.md`;
  package manifests, lockfiles and package managers' settings; Git's own files
  and hooks, such as `.gitattributes`; editors' folders that can start commands,
  such as `.vscode/`; `.env` files; or a path the caller lists;
- **it holds something a reviewer cannot see**: a link, a submodule, a binary
  file, or a character that is invisible or changes the direction of the text,
  in a line it adds or in a file's name;
- **it is too large to review**: more than ten files, or more than 400 lines
  added and removed, unless the caller sets other limits. Both numbers are
  chosen, not measured;
- **it holds a text the caller masks.** A comment can be masked and a diff
  cannot;
- **`check` did not prove it**;
- **the default branch moved under it**: the commit it was proved on is no
  longer in the default branch, or one of its files has changed there since;
- **the repository is public** and the caller did not allow that;
- **nobody would have to review it**: no ruleset asks for at least one approval
  on the default branch, or the rules cannot be read. GitHub does not say here
  who may bypass them.

The comment gives every reason found, not only the first, and the agent's
explanation. If the only reasons are that the change was not proved or that the
branch moved, it also quotes the change, so a person can use it.

## The patch is applied in a box, and the commit is made through the API

The reflexive way is `git apply` and `git push` in a checkout. That would give a
stranger's patch to Git on the machine that holds the token.

So the patch is applied in a container with the settings of `specs/003`, with no
network and no token, on a copy of the commit that was proved. What comes out is
a list: each file's name, its mode, and its content. `publish` reads that list
as data, judges it by the rules above, and builds the commit through GitHub's
API. It never writes one of those files on its own disk, and runs none.

The commit's parent is the commit that was proved, not the newest one, so the
branch holds exactly what passed. The branch is named exactly
`bugfix-agent/issue-<issue>-try-<try>`, with the two numbers, since `pick` looks
for that name (`specs/005`). If it exists already, nothing is written and the
job fails. If the pull request was not opened, the branch just made is deleted,
and that is the only thing `publish` ever deletes. When GitHub did not answer,
it first looks whether the pull request is there, since deleting its branch
would close it. If it cannot tell, the branch stays.

## The caller's own CI waits until a person has read the change

A pull request opened by a GitHub App starts the project's workflows at once, on
a branch of the same repository, where they can have its secrets. They would run
the agent's code before anyone read it, and undo the fence.

So the commit's message holds `[skip ci]`, and workflows that start on `push`
and `pull_request` do not run. The pull request says how to start them once the
change is read: push a commit without it, which can be empty. Until then a check
that is required stays pending, so it cannot be merged by accident.

The price is that step on each pull request, and one trap: a squash merge can
carry `[skip ci]` into the default branch and skip its workflows too. The pull
request says that as well.

It does not hold a workflow that starts on `pull_request_target`, on the
creation of a branch, or outside GitHub Actions. The README says not to run a
branch's code from one.

Rejected: **letting it run, with a warning in the README.** The promise that the
agent cannot act alone would depend on each caller's setup. **Opening it with
the workflow's own `GITHUB_TOKEN`**, whose pull requests wait for an approval by
themselves: it reaches only the repository the workflow runs in, and a caller
can cover others.

## The agent's words are shown as text, in a frame it cannot close

The reflexive way is to escape Markdown. A list of what to escape is wrong the
first time it misses one: a mention sends mail, a link misleads, and an image
tells another server who looked.

So each of the agent's texts, each file's name and each quoted run goes in a
code block, whose fence is longer than any run of the same character inside.
There GitHub makes no mention, link or image. Before that each text loses its
control and invisible characters, is masked with the caller's patterns, and is
cut at 4,000 characters, in that order. A pattern that is not valid stops the
job.

**The title cannot be framed**, and a merge can copy it into a commit, where a
word such as "closes" before an issue's number would close it. So it keeps only
letters, digits, spaces and `. , ' ( ) _ -`, loses the `GH-` that also names an
issue, and is cut at 72 characters. The caller's prefix goes before it. If
nothing is left, the title is ours. The commit's message is that title, `Refs`
and the issue's number, and `[skip ci]`.

## Each proposal writes only what its row says

| Case                               | Written                                       |
| ---------------------------------- | --------------------------------------------- |
| A `fix` that nothing refuses       | one branch, one commit, one pull request      |
| A `fix` that is refused            | one comment on the issue                      |
| Any other outcome                  | one comment on the issue                      |
| An unreadable answer, a credential | one comment on the issue, with our words only |

Each comment starts with the mark of a result, by which `pick` knows that the
try ended (`specs/005`).

The pull request says, in this order: which existing tests it edits or deletes,
if any; that the fix is proved, and how the tests failed without it; the agent's
explanation; which model wrote it, by the caller's settings; how to start the
checks; and `Refs` with the issue's number, never `Closes`.

A request that writes is sent once. If GitHub does not answer, it may have been
done, and sending it again could comment twice, so the job fails instead.

Whatever happens is also in the result file: the outcome, what was written and
where, the reasons for a refusal, and the agent's fields, for a caller to act
on. It says "nothing published" from before the first request. The agent's texts
in it are as untrusted as they were. The job's log and summary hold our words
only.

## Verification

1. A test runs `publish` against a fake GitHub, once per row of the last table,
   and fails unless the writes it receives are exactly the row's, in every case
   with the issue left open; and if any request merges, approves or closes, or
   is not on a list of the calls the program may make.
2. A test gives unreadable answers, one for each way: not JSON, too large, a
   missing, empty, unknown or wrong field, a repository that was not given, a
   `fix` without a patch. It fails unless each gets the comment and no quote.
3. A test puts each shape of key, and the job's own token, in each place that is
   searched, and fails unless only our words are published, without the key, and
   the same in the result file, the log and the summary. One key is past the
   4,000th character, and one is on a line the patch removes.
4. A test gives one change for each reason to refuse, and one with several, and
   fails unless each is refused with its reasons. It includes a path in capitals
   and one in a subfolder; ten files and eleven, 400 lines and 401; a proof of
   another patch; and rules that cannot be read.
5. A test, with the real container, fails unless the files sent to GitHub are
   the base with the patch applied, deletions and executable files included, on
   the commit that was proved; and unless the container has no network and no
   token.
6. A test gives hostile texts to every field, name and quoted run: mentions,
   links, images, HTML, fences of every length, control characters, `Closes #1`,
   `GH-1` and `[skip ci]`. It fails unless each block closes where we close it,
   and the title and the commit's message hold only what is allowed.
7. A test fails unless the commit's message holds `[skip ci]`, and the pull
   request says how to start the checks and warns of a squash merge.
8. A test makes GitHub fail at each request in turn, by an error and by silence,
   and fails if a write is sent twice, if a branch is left when GitHub says that
   it has no pull request, if one is deleted when it has one or GitHub does not
   say, or if the result file claims what was not done.
9. By hand before the first release, in a repository made for it: GitHub's real
   page of a pull request with the texts of item 6 shows no mention, link or
   image, and no workflow starts until a commit is pushed.

What this misses: a credential that is split, encoded or of a shape not on the
list is not found. A change can be small, proved and visible, and still be
harmful; the person who reads it is the control for that, and a ruleset does not
prove that they read it.
