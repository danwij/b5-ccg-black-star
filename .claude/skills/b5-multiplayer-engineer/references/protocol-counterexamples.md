# Protocol counterexamples

Test through the actual transport/projector/persistence path, not only a pure state helper.

| Case | Required property |
| --- | --- |
| Two tabs act at one version | Exactly one legal command commits; stale intent cannot pay twice |
| Acknowledgment lost and retry sent | Same command ID returns recorded result |
| Bot answers an old choice | Decision/version check rejects it without mutation |
| Client supplies another actor ID | Session-bound seat remains authority |
| Renderer hides opponent hand | Payload still contains no private definitions/order |
| Reconnect mid-search | Only chooser sees permitted results and outstanding decision |
| Crash after event commit before send | Recovery reconstructs committed state; reconnect sees it once |
| Crash during nested triggered choice | Parent continuation and answered choices persist |
| Spectator requests player snapshot | Authorization rejects private projection |
| Hidden defense changes legal-action result | Avoid unauthorized identity/eligibility oracle |
| Known card shuffled into unknown deck | Opaque references/knowledge update do not reveal its new location |
| Neutralized public character | Retain public identity rather than treating all backs as secret |
| Snapshot/replay exported publicly | Private hand/deck/RNG/choice data remains absent |

## Observation noninterference

Construct two authoritative states with the same permitted visible facts for a seat but different secret card identities/order. Compare that seat's normalized observation, public events and safe legal decision descriptors. Differences require an explicit authorized-information justification. Avoid comparing raw internal IDs when a deliberately opaque mapping differs; compare what the recipient can actually infer.

Timing/waiting behavior can also disclose hidden responses. Define a consistent response-window policy and test explicit protocol leaks first. Do not claim constant-time gameplay from equal JSON shapes.

## Persistence boundaries

Freeze rule and content semantics, use event sequence numbers, and persist typed continuations rather than callbacks. Keep random outcomes private. Do not hold a database transaction/lock across a human or bot thinking interval.
