---
status: implemented
implemented: 2026-12-30
pr: 5
constitution: [C2]
---

# 002 — The Fence Passes On Only Calls to the Model

Defines the closed box an agent runs in: what it can reach, which requests leave
it, who holds the credential and how the box is tested before each run. It
leaves out choosing issues, proving fixes and publishing (`specs/001`), and what
the agent is asked to do.

What it says of the API and of Claude Code was read in their documentation on
2026-12-30, unless it gives another source.

## Allowing a host is not a fence

The reflexive fence is a firewall that allows `api.anthropic.com` and nothing
else. It is wrong here for two reasons:

- **That host is not only the model.** It also stores files, for anyone with a
  key. Text that brings an attacker's key can have the agent upload the code to
  the attacker's account, as was shown against Claude's own sandbox in
  October 2025.
- **The model can reach out by itself.** A request may ask Anthropic's servers
  to fetch an address or run code, so data can leave from there, past any
  firewall on our side.

So the fence decides by what a request asks for, not by where it goes.

## The box has no network, only a socket to a gatekeeper

Two containers run on the job's machine:

| Container          | Holds                                              | Can reach                                 |
| ------------------ | -------------------------------------------------- | ----------------------------------------- |
| The **box**        | the agent, a copy of the code and its dependencies | one Unix socket, shared by the gatekeeper |
| The **gatekeeper** | the API key, and this spec's rules                 | the socket and `api.anthropic.com`        |

A subscription's token is the exception: the box holds it (§ The key stays
outside the box).

The box starts with no network at all. Claude Code needs an address to call, so
a small relay inside the box listens on `127.0.0.1` and copies bytes to the
socket. The relay is inside with the agent, so nothing depends on it: an agent
that replaces it still finds only the socket.

This was tried on 2026-12-30 with Claude Code 2.1.358, in a Linux network
namespace with only a loopback interface and a fake API behind the socket. It
ran a command and finished, once with an API key and once with a subscription's
token, both invented.

Rejected: **an internal Docker network** between the two. The box would still
reach the machine that hosts it, and could send data out in the names it asks
DNS to resolve. Both can be closed, but with no network there is nothing to
close.

The box also runs as a user who is not root, with no added privileges, no Docker
socket and a read-only filesystem outside its copy of the code and a temporary
folder. It gets no environment variable but the ones it needs.

## The gatekeeper refuses what it does not recognise

It passes on a request only if all of this holds:

- it is a `POST` to `/v1/messages`, or to its `count_tokens`;
- its body is JSON, no larger than the API accepts, and every field at its top
  level is on a list;
- it carries the credential the box was given and no other, in either of the
  headers the API reads;
- **every tool in it runs in the box**: it has an input schema of its own and no
  type but `custom`. This refuses web search, web fetch, code execution and any
  such tool to come;
- it names no MCP server and no container of Anthropic's;
- every block of content, however deep, is of a listed type, and each file or
  image is inside the request, not given by address or by the id of a stored
  file.

The gatekeeper connects to one address, written in its code. It follows no
redirect, and takes neither address nor host from the box. It sends on the
headers the API documents and drops the rest.

**A new feature is refused until it is listed.** Claude Code gains fields and
headers with its releases, and its documentation asks proxies to pass on those
they do not know. Here that would undo the fence. So the version of Claude Code
is pinned, the lists are made from its recorded requests, and moving to a new
version runs the tests again. The price is that an upgrade can stop the agent
until someone reads what is new. Values of `anthropic-beta` are passed on, since
a beta does nothing without a field or a block that is refused.

A refusal answers with an error that names the rule, so the agent does not try
the same thing again. The log says when, which rule and which path, never the
content: a caller's log may be public. A path that is not one of the two is
logged as `other`, since the box chooses it and could write data there.

## The key stays outside the box

With an API key, the box holds an invented one. The gatekeeper checks it and
puts the real key in its place. An agent that prints every variable, or reads
every file, finds nothing to steal.

**A subscription's token cannot be kept out.** Anthropic's terms do not let a
project handle its users' sign-in for them, so Claude Code holds the token
itself, unmodified, and the gatekeeper only checks that each request carries
that one. An agent can then read it. It still cannot send it anywhere but inside
its proposal: its answer or the code it changes. `publish` searches both before
anything is published (`specs/001`), but cannot recognise a token that was split
up or encoded in a way it does not know. A caller who cannot accept that uses an
API key. The summary GitHub shows on the run's page says which of the two it
used.

Either way the box can spend: the agent, or code it runs, may call the model
until something stops it. The gatekeeper stops at 200 requests a run, unless the
caller sets another limit. A call to `count_tokens` counts as one. The number is
chosen, not measured; 001's limits on turns and minutes hold too.

## The fence is tested before each run, and stops it if it leaks

Before the agent starts, a check runs in the box, in the same container
settings. The run stops unless every one of these fails:

- open a connection to a public address, by IPv4 and by IPv6;
- resolve a name;
- reach the host machine and the cloud's metadata address;
- find the real key, a GitHub token or the Docker socket;
- be root, or write outside its folders;
- send the gatekeeper a request with another key, one to the files' path, and
  one with a tool that Anthropic would run.

And unless one plain, well-formed request passes, answered by the gatekeeper
itself without calling the API: a fence that refuses everything would pass the
rest. If the check cannot finish, that is a failure too (C2).

## What the agent writes can still carry data

The box closes every way out but one: the agent's own work. It can hide what it
read inside a change or a sentence, and no gatekeeper sees that. What limits it
is that the box holds only the issue, its repository's code and any other code
the caller lets the agent read, that `publish` writes only to the issue's
repository, and that a person reads the proposal. So code the caller adds can
end up in front of whoever reads that repository, and `specs/001` refuses to add
private code to an investigation for a public one.

The model also reads everything in the box, so the code goes to Anthropic. That
is the caller's choice when they turn this on.

## Verification

1. A test starts both containers in CI with a stub as the agent and a fake API.
   It fails if any of the things listed as having to fail, in § The fence is
   tested before each run, succeeds from inside the box, or if the plain request
   there does not pass.
2. A test breaks the fence on purpose, one break at a time: a network, a way to
   the host machine, the real key in a variable, a GitHub token, the Docker
   socket, root, a folder outside the box's that can be written, and a
   gatekeeper that passes on another key, the files' path or a tool Anthropic
   would run, or that refuses everything. It fails unless the check stops the
   run each time, and also when the check crashes or takes too long. The run's
   summary must say which item failed.
3. A test sends the gatekeeper one request for each rule in § The gatekeeper
   refuses, and fails if any reaches the fake API. It includes a field, a tool
   type and a content block that do not exist, and a file by address nested in a
   tool's result. It fails too if anything reaches a second server when the
   request names that server in its address or its `Host` header, or when the
   fake API answers with a redirect to it; or if a header the API does not
   document arrives. Each refusal must name its rule in the answer, and its rule
   and path, or `other`, in the log.
4. A test runs the pinned Claude Code through the fence against the fake API. It
   fails unless a session that reads, edits and runs a command finishes with no
   refusal, with an API key and with a subscription's token.
5. A test fails unless the fake API receives the real key and the box never
   holds it, the log holds no content or credential, the request after the limit
   is refused, and the run's summary names the kind of credential used.
6. By hand before the first release: one real session with an API key and one
   with a subscription's token.

What this misses: the tests try the ways out we thought of. GitHub's machines
have no IPv6, so no test opens that way on purpose. A flaw in Docker or in the
kernel would let the agent past all of them; the job's machine is thrown away
after each run, which limits what it finds there. Whether a feature on the lists
can be made to fetch something is judged by reading its documentation, not by a
test.
