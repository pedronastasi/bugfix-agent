# ADR-0001 — Pi runs the agent, so any model can

**Status:** accepted · **Date:** 2026-12-30

## Context

A caller should be able to choose the model that looks for the cause of an
error, from whichever company makes it. The fence was built around Claude Code,
and Anthropic's documentation says it does not support Claude Code with models
that are not Claude.

The reflexive choice is to keep Claude Code and put a gateway that translates
behind it. Its case is good: the fence already works with it, and it is the only
way to use a Claude subscription. But each release of Claude Code could break
the translation, and nobody would owe us a fix.

The other reflexive choice is LangChain, which gives one interface to many
models. That covers the calls, not the work around them: we would write and keep
an agent that reads, edits and runs commands, or add its Deep Agents package and
still write the program that runs it. GitHub Actions already coordinates the
jobs. OpenCode is a ready agent too, and larger than Pi.

[Pi](https://pi.dev/) is an open source coding agent run as a command, under the
MIT licence. On 2026-12-30 its version 1.12.0 ran in a Linux network namespace
with only a loopback interface, against a fake API. It read a file, edited it,
ran a command and finished, in Anthropic's Messages format and in OpenAI's Chat
Completions and Responses formats. LangChain and OpenCode were compared by their
documentation, not run.

## Decision

The agent is Pi, and nothing else, with the provider and model the caller sets
and an API key from that provider.

## Consequences

- The model becomes a setting. A provider whose format the fence knows is a
  small change; a new format needs rules of its own.
- With API keys only, no credential ever enters the box. A subscription's token
  had to, and the question to Anthropic about offering one is gone.
- A Claude subscription cannot be used, so every caller pays for each use.
- The fence must know three formats instead of one: three lists to keep right,
  and more to read when Pi's version moves.
- Pi has no limit on turns, so the gatekeeper's limit on requests does that
  work.
- "Any model" is not "any result". Weaker models will prove fewer fixes, and the
  demonstration's results hold only for the models it ran.

Revisit if Pi stops being maintained, if it cannot run without a network, or if
the investigation needs steps that a command with a prompt cannot express.
OpenCode is the first to try then, and LangChain if we need our own agent. The
fence serves either.
