---
status: implemented
implemented: 2026-12-30
pr: 10
constitution: [C2]
---

# 003 — A Fix Is Proved by Three Runs of the Tests

Defines the `check` of `specs/001`: how a change is proved to fix something, how
the code it runs is held, how the result is read and what it tells `publish`. It
leaves out making the change, publishing it, and the workflow's job that calls
this, which are still `specs/001`.

## A passing suite is not a proof

The reflexive check applies the change and runs the tests. It is wrong here
because it passes for a change that fixes nothing, with a test that would have
passed anyway. So the tests run three times:

1. on the default branch as it is, and they must pass;
2. with only the test files of the change, and they must fail;
3. with the whole change, and they must pass.

The first run gives the second a meaning: a suite that was already failing
proves nothing. All three use the caller's test command, unchanged.

A test file is one that matches the caller's patterns. A change is refused
before anything is installed when it adds or edits no test file, when it has
nothing else, since then the second and third runs are the same, or when it does
not apply to the default branch. It is refused too when it says that a file was
renamed or copied: such a file can be half a test and half not. Whoever makes
the patch writes a rename as a file deleted and one added.

## The installation has a network, and never sees the change

Dependencies come from the network, and the tests may not have one. So the
caller's install command runs once, first, in a container of its own, on the
default branch alone. It gets the network and no credential, so a project with
private packages cannot be proved yet. The change is not in that container.

Each run then starts from a new copy of what was installed, so nothing one run
leaves behind reaches the next. The dependencies are not installed again with
the change, because `publish` refuses one that touches them.

The copies hold no `.git`. It can hold a login, and settings that start
programs. A project whose tests need it fails the first run and is not proved.

## The change is code from a stranger, so only containers touch it

The change is applied and run in containers, never on the machine that starts
them. The machine passes on the patch as a file and does not open the files that
result. It copies the installed code only before the change is in it.

A container that applies the change runs Git and nothing from the change. The
tests run in another, with:

- no network at all;
- no credential, and no environment variable but a listed few;
- a user who is not root, no added privileges and no Docker socket;
- a read-only filesystem, outside its copy and a temporary folder.

Before anything of the change is opened, a probe in the same settings looks at
each of these, and everything stops unless all of them hold.

## The result is read from outside, and only an exit code counts

What the tests print is written by the code under test, so it decides nothing.
Docker is asked how the container ended:

| It ended                                          | Read as      |
| ------------------------------------------------- | ------------ |
| with code 0                                       | passed       |
| with a code from 1 to 124                         | failed       |
| with any other code, out of memory or out of time | not finished |

From 125 up the codes are used by Docker and the shell, for a command that could
not start or was killed. Reading one as a failure would let a run that never
tested anything prove the second step.

**A run that does not finish proves nothing**, whichever of the three it is
(C2). Each step has the caller's limit on minutes, which has no default. A
defect that makes a test hang is not proved unless the test has a time limit of
its own.

## The answer is not proved until everything else is known

The answer is a file, and it says "not proved" before the first container
starts. So if the job is killed, that is what it says. It holds:

- whether the fix is proved, and if not, the reason and the step;
- how the second run failed: its exit code and the last 4,000 characters it
  printed, without control characters. A test that fails because it cannot load,
  a missing import for instance, looks the same from outside as one that shows
  the defect, so a reviewer must see it;
- the same for the run that stopped the proof, if one did;
- which existing test files the change edits and which it deletes. They do not
  stop the proof, but the pull request says so first (`specs/001`).

The texts and the names in it come from the change, so `publish` treats them as
it does everything of the agent's. None of them is printed in the job's log or
its summary, where GitHub could read one as an order. The program ends with code
0 only if the fix is proved.

## Verification

Items 1 to 4 start the real containers, so they run in CI, or where there is
Docker, with `pnpm test:check`.

1. A test gives an invented project and changes to it, and fails unless a true
   fix is proved, with the failure of the second run quoted. It fails too if any
   of these is proved, or refused for another reason or at another step: a change whose tests pass
   without the fix, one whose tests fail with it, any change to a suite that was
   already failing, and one whose installation fails.
2. A test fails if the tests' container reaches a host or resolves a name, finds
   a variable of the job's, or can write outside its folders; if the
   installation can see the change; if a file left by one run is there in the
   next; or if `.git` is in a copy.
3. A test opens the container on purpose, one way at a time: a network, a
   credential in a variable, root, the Docker socket and a filesystem it can
   write. It fails unless the probe stops everything each time, and also when
   the probe crashes.
4. A test fails unless a run that passes its time, or ends with a code Docker or
   the shell uses, proves nothing.
5. A test of how an ending is read fails unless each row of the table holds, and
   an answer from Docker that cannot be read is "not finished".
6. A test gives patches and fails unless one with no test, one with only tests,
   one that does not apply, one with a rename and one that writes outside the
   project are refused; unless edited and deleted tests are named; and unless
   the second run gets exactly the test files, those with signs of a pattern in
   their names included.
7. A test runs the program where Docker does not work, and fails unless the
   answer says "not proved" and the exit code is not 0. It fails too if a
   setting is missing and anything starts.

What this misses: the code under test chooses its own exit code. A test can fail
on purpose when the fix is absent, and a fix can end the third run early with a
0, or change the test runner's settings to skip a test. The three runs stop an
honest mistake, not a change made to deceive; for that there is the person who
reads it. A test that fails now and then can prove a change by chance. A flaw in
Docker or in the kernel would let the code out onto the job's machine, which
holds nothing else and is thrown away.
