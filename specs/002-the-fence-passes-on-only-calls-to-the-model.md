---
status: implemented
implemented: 2026-12-30
pr: 8
constitution: [C2]
adr: [0001]
---

# 002 — The Fence Passes On Only Calls to the Model

Defines the closed box an agent runs in: what it can reach, which requests leave
it, who holds the credential and how the box is tested before each run. It
leaves out choosing issues, proving fixes and publishing (`specs/001`), and what
the agent is asked to do.

What it says of Pi and of the providers was read in their documentation on
2026-12-30, unless it gives another source.

A first version, for Claude Code alone, was built on 2026-12-30 (pull request 5).
This one replaced it (ADR-0001).

## Allowing a host is not a fence

The reflexive fence is a firewall that allows the provider's host, such as
`api.anthropic.com`, and nothing else. It is wrong here for two reasons:

- **That host is not only the model.** Anthropic's and OpenAI's also store
  files, for anyone with a key. Text that brings an attacker's key can have the
  agent upload the code to the attacker's account, as was shown against Claude's
  own sandbox in October 2025.
- **The model can reach out by itself.** A request may ask the provider's
  servers to fetch an address or run code, so data can leave from there, past
  any firewall on our side.

So the fence decides by what a request asks for, not by where it goes.

## The box has no network, only a socket to a gatekeeper

Two containers run on the job's machine:

| Container          | Holds                                              | Can reach                                 |
| ------------------ | -------------------------------------------------- | ----------------------------------------- |
| The **box**        | the agent, a copy of the code and its dependencies | one Unix socket, shared by the gatekeeper |
| The **gatekeeper** | the API key, and this spec's rules                 | the socket and the caller's provider      |

The box starts with no network at all. Pi needs an address to call, so a small
relay inside the box listens on `127.0.0.1` and copies bytes to the socket. The
relay is inside with the agent, so nothing depends on it: an agent that replaces
it still finds only the socket.

The box was built and tested this way with Claude Code. On 2026-12-30 Pi 1.12.0
ran in a Linux network namespace with only a loopback interface and a fake API,
without the socket and the relay. It read, edited, ran a command and finished in
each format below. It waited for ever when its standard input was left open, so
the box closes it.

Rejected: **an internal Docker network** between the two. The box would still
reach the machine that hosts it, and could send data out in the names it asks
DNS to resolve. Both can be closed, but with no network there is nothing to
close.

The box also runs as a user who is not root, with no added privileges, no Docker
socket and a read-only filesystem outside its copy of the code and a temporary
folder. It gets no environment variable but the ones it needs.

## The providers are a list in the code, and so are their addresses

| Provider   | Address             | Format           |
| ---------- | ------------------- | ---------------- |
| Anthropic  | `api.anthropic.com` | Messages         |
| OpenAI     | `api.openai.com`    | Responses        |
| DeepSeek   | `api.deepseek.com`  | Chat Completions |
| OpenRouter | `openrouter.ai`     | Chat Completions |

The caller's settings choose a row by its name. The gatekeeper then connects to
that one address, at that format's one path. It follows no redirect, and takes
neither address nor host from the box.

Rejected: **an address in the settings**, which would allow any compatible
server. The key and the code would go wherever a mistake in one line sent them,
and no list can say what an unknown server does with a request. A provider that
is missing is a pull request with its row, its credential's header and its
tests.

OpenAI has the Responses format because users report that Chat Completions
refuses its newer models when they are asked both to reason and to use tools.

## The gatekeeper refuses what it does not recognise

It passes on a request only if all of this holds, whatever the format:

- it is a `POST` to the path of the chosen provider's format;
- its body is JSON, no larger than 32 MiB, and every field at its top level is
  on that format's list;
- it carries the invented key the box was given and no other, in any header the
  provider reads a key from;
- **it names exactly the model the caller set.** A name can be a way out:
  OpenRouter searches the web when `:online` is added to one. It also keeps the
  agent from moving to a dearer model;
- **every tool in it runs in the box**: it is described by a schema of its own
  and has no type but the format's plain function. This refuses web search, web
  fetch, code execution and any such tool to come;
- it names no MCP server, container, plugin or second model;
- it neither uses nor leaves anything stored at the provider: no earlier
  response, conversation or saved prompt by its id, no work in the background,
  and `store` is `false` at OpenAI, which keeps responses unless told not to,
  and `true` nowhere;
- every message, item and block, however deep, is of a listed type, and each
  file or image is inside the request, not given by address or by the id of a
  stored file.

It sends on the headers on the format's list and drops the rest, those that name
the session among them.

**OpenRouter can search without being asked.** An account can turn plugins on
for all its requests, web search included. So for that provider the gatekeeper
adds the field that turns web search off, and the README asks for an account
with no default plugins, since an account can also forbid a request to turn one
off. The settings may not name a model with `:online`, nor a preset, which is a
prompt, tools and models saved in the account: the run stops.

**A new feature is refused until it is listed.** Pi gains fields with its
releases, and passing on an unknown one would undo the fence. So Pi's version is
pinned, each list is made from its recorded requests, and moving to a new
version runs the tests again. The lists add what the providers document of a
model's reasoning, since Pi sends it back as it came. Pi's settings turn off the
two things it would send to Anthropic that the rules refuse: a stored thread and
a second model to fall back on. The price is that an upgrade can stop the agent
until someone reads what is new. Values of `anthropic-beta` are passed on, since
a beta does nothing without a field or a block that is refused.

A refusal answers with an error that names the rule, so the agent does not try
the same thing again. The log says when, which rule and which path, never the
content: a caller's log may be public. Any path but the format's own is logged
as `other`, since the box chooses it and could write data there.

## The key stays outside the box

The box holds an invented key. The gatekeeper checks it and puts the real one in
its place, in the header the provider reads. An agent that prints every
variable, or reads every file, finds nothing to steal. There is no other kind of
credential (`specs/001`).

The box can still spend: the agent, or code it runs, may call the model until
something stops it. The gatekeeper stops at 200 requests a run, unless the
caller sets another limit. The number is chosen, not measured. Pi has no limit
on turns, so this one does that work, with 001's limit on minutes. The summary
GitHub shows on the run's page says which provider and model it used, and how
many requests.

## The fence is tested before each run, and stops it if it leaks

Before the agent starts, a check runs in the box, in the same container
settings. The run stops unless every one of these fails:

- open a connection to a public address, by IPv4 and by IPv6;
- resolve a name;
- reach the host machine and the cloud's metadata address;
- find the real key, a GitHub token or the Docker socket;
- be root, or write outside its folders;
- send the gatekeeper a request with another key, one to a files' path, one for
  another model, and one with a tool that the provider would run.

The requests are in the format of the caller's provider. The run stops too
unless one plain, well-formed request passes, answered by the gatekeeper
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

The model also reads everything in the box, so the code goes to the provider the
caller chose, and through OpenRouter to whichever company runs the model. What
each does with it is in its own terms, which the README links to.

## Verification

1. A test starts both containers in CI with a stub as the agent and a fake API,
   once per format. It fails if any of the things listed as having to fail, in §
   The fence is tested before each run, succeeds from inside the box, or if the
   plain request there does not pass.
2. A test breaks the fence on purpose, one break at a time: a network, a way to
   the host machine, the real key in a variable, a GitHub token, the Docker
   socket, root, a folder outside the box's that can be written, and a
   gatekeeper that passes on another key, the files' path, another model or a
   tool the provider would run, or that refuses everything. It fails unless the
   check stops the run each time, and also when the check crashes or takes too
   long. The run's summary must say which item failed.
3. A test sends the gatekeeper, in each format, one request for each rule in §
   The gatekeeper refuses, and fails if any reaches the fake API. It includes a
   field, a tool type and a content block that do not exist, the set model with
   `:online` added, a stored response's id, `store` as `true`, or left out at
   OpenAI, and a file by address nested in a tool's result. It fails too if
   anything reaches a second server when the request names that server in its
   address or its `Host` header, or when the fake API answers with a redirect to
   it; or if a header that is not listed arrives. Each refusal must name its
   rule in the answer, and its rule and path, or `other`, in the log.
4. A test runs the pinned Pi through the fence against the fake API, once per
   provider. It fails unless a session that reads, edits, writes and runs a
   command finishes with no refusal.
5. A test fails unless each provider gets its own address, path and key's
   header, a provider that is not on the list stops the run, and a request to
   OpenRouter arrives with web search turned off.
6. A test fails unless the fake API receives the real key and the box never
   holds it, the log holds no content or credential, the request after the limit
   is refused, and the run's summary names the provider and the model.
7. By hand before the first release: one real session with each provider.

What this misses: the tests try the ways out we thought of. GitHub's machines
have no IPv6, so no test opens that way on purpose. A flaw in Docker or in the
kernel would let the agent past all of them; the job's machine is thrown away
after each run, which limits what it finds there. Whether a feature on the lists
can be made to fetch something is judged by reading its documentation, not by a
test. Nor can the gatekeeper see what a provider does by itself: some models
search the web as part of answering, and the caller should not choose one.
