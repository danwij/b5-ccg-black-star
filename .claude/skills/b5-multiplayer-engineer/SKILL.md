---
name: b5-multiplayer-engineer
description: "Implement or audit authoritative multiplayer and hidden-information handling for Babylon 5 CCG. Use for WebSockets, sessions/seats, command sequencing, choices, visibility, snapshots/reconnect, persistence, spectators, retries or bot observation boundaries."
---

# B5 multiplayer engineer

Read [the project contract](references/project-contract.md) and [the protocol counterexamples](references/protocol-counterexamples.md). Inspect the actual session, executor, persistence and projection paths; do not assume client-side hiding protects secrets.

## Authorize intents

Bind a seat through authenticated server state. Validate schema, match membership, decision owner, timing, expected version and idempotency key for every command/choice. Do not trust a payload actor ID or a client-calculated effect result.

Serialize each match through one authoritative executor or a fenced transactional owner. Atomically persist accepted events, new version and pending continuation, then deliver recipient-specific updates. Handle duplicate commands as retries; handle stale commands with a safe resync. Do not leave partial cost mutations after rejection.

## Project by recipient

Build each player's observation from an allowlist. Exclude opponent hand definitions/order, draw order, hidden agendas/contingencies, private search results, random state and private continuations. Include only explicitly authorized known-card memory. A known neutralized card remains known; it is not a secret face-down identity.

Rekey concealed references where shuffle/concealment breaks tracking. Inspect errors, action descriptors, accessibility data, logs, spectators, analytics and replay exports as well as snapshots. A legal-action oracle or hidden-choice waiting notification can reveal a card even without its name. Do not leak private data through hashes of low-entropy card identities.

Keep the public catalog separate from secret instance placement. Do not block all artwork merely to disguise an overexposed state model. Do not send complete state and rely on canvas visibility flags.

## Recover every decision

Persist votes, searches, triggers, aftermath choices and special windows as typed continuations. Test process restart inside each one. On reconnect, send the current permitted snapshot and outstanding owned decision; avoid replaying stale private animation queues as commands.

Separate disconnect, administrative abandonment, format timeout, legal pass, surrender and in-game elimination. Do not default a disconnected player into a strategic choice. Freeze rules/content versions and verify compatible executors before resuming a saved match.

## Extend to bots cleanly

Make seat control independent of an active WebSocket. Deliver the same authorized decision protocol to human and computer adapters. Require decision IDs/version checks for slow bot responses and strict execution budgets outside the serial match critical section.

Validate with two tabs racing, replayed commands, invalid seat spoofing, stale choices, snapshot gaps, restarts and spectator attempts. Add paired hidden-state projection tests: states indistinguishable to a seat must not expose different permitted observations/actions solely because of secret identities. Timing side channels need an explicit policy; do not claim perfect resistance without measuring.

Report the precise trust boundaries and recovery cases exercised. Keep session secrets and private match payloads out of user-facing logs and bug artifacts.
