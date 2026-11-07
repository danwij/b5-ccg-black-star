# Computer controller contract

Use the same semantic command/decision boundary for humans, scripted players and later computer opponents. This is an interface shape, not a prescribed library dependency.

## Input

- Seat-authorized observation and legitimate remembered visible events.
- Frozen rules/card-semantics manifest and supported decision schema version.
- Current match version, decision ID, chooser identity and permitted legal action/choice schema.
- Deterministic node/step cap for tests, cancellation signal and runtime deadline for production.
- Agent version/configuration and a separate agent randomness source.

Exclude full MatchState, actual unrevealed defenses, opponent hands, deck order, private shuffle randomness and hidden continuation internals. Enforce this at the adapter boundary rather than asking the model to ignore fields it has already received.

## Output

Return one legal semantic action/choice, including all required subchoices or the supported staged choice sequence. Send it through the normal validator. Record accepted decision and manifest. Late/duplicate results are not commands for a newer decision.

## Complete coverage

Support each enabled decision kind: opening selection, conflict declaration/reveal detail, ordinary action, target, ability, payment, optional reveal/decline, vote, bid, aftermath, order, search and discard. Track capability per ruleset/schema; reject unsupported seating before start.

## Simulation

Build immutable speculative states from authorized information and sampled unknowns. Run the selected rules package. Keep mutable attachments/counters isolated. Update observations along each rollout; future actions cannot use information not yet observed. Retain the authoritative match and its RNG untouched.

## Failure policy

Execute outside the match critical section, honor cancellation and budgets, revalidate results, and use an explicit legal fallback. A mandatory choice cannot be skipped with a generic Pass. Persist only authorized memory for restart; replays use recorded decisions without recomputing search.
