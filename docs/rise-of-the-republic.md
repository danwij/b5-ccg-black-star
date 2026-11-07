# Rise of the Republic and Centauri deck readiness

Scope: owner:1253, published-original-v1. The supplied text and artwork are unchanged. Also correct the already-enabled owner:826 Lord Refa metadata, guarded by its exact Home Faction starting-ambassador trait. Supporting Lord Refa 827, Prime Minister Refa 1134 and Emperor Refa 450 remain non-starting cards with their existing behaviors. The two saved Centauri lists are unchanged.

## Sources and interpretation

R1 Psi Corps v1.3b (10 March 2000), actions/ready cards, current abilities, tensions and agenda sections governs the existing rotation, ability and directed-tension machinery. Local Engine changes do not supply the missing original-profile ability-payment definition. R2's Rise references concern pictured marks, not this payment. The owner's clarification in this chat (31 October 2026) supplies the interpretation: exhaust characters totaling at least fifteen Diplomacy. This is recorded as an owner clarification, not a newly discovered published ruling. Implementation uses ready controlled characters, current Diplomacy sampled before payment, and a single action whose chosen rotations commit together. The agenda itself need not rotate. All printed clauses are implemented; no speculative card text is substituted.

## Behavior

- A live agenda grants its controller's fleets +1 Military through current-ability calculation, respecting increase restrictions and source suppression/departure.
- Its highest outgoing tension contributes power through the native power pipeline. Incoming and other factions' tensions do not count. Racial and same-race faction tension keys remain distinct.
- Once per turn, choose an outgoing tension destination and select eligible characters until current Diplomacy totals at least fifteen. Choices preserve entry generations and revalidate source, control, readiness, current abilities and affordability. Character rotations and any attached rotation taxes are committed only after the complete payment validates. The native tension operation retains bounds and reversal accounting.
- Single mandatory choices may auto-resolve through the existing engine behavior. Partial selections are serializable and do not rotate cards. The affordability check excludes choices that cannot be completed within the remaining influence budget.

The computer's agenda scorer now includes the visible highest outgoing tension and the owned-fleet bonus. Heuristic 0.10.0 now weighs the paid tension action using complete payment groups, quoted rotation taxes, readiness opportunity and marginal power gain; it also selects the destination and staged contributors. See `computer-player-foundation.md` for limitations. This does not claim strong Centauri play.

## Validation

Focused fixtures cover real sponsorship and action choices, 14/15/16 thresholds, illegal payers, combined rotation taxes, stale entries, changed abilities/blanking, once-per-turn use, snapshot replay, source removal, directed power, fleet ownership, and same-race tension. Matrix hooks exercise core/mechanism/property and stratified character/fleet interactions, with ordinary spot coverage. Both saved Centauri decks pass normal setup; explicit tests confirm owner:826 is the ambassador in both seat orders and 827/1134/450 are not starting ambassadors. Full-suite and match results are recorded after completion below.

Typecheck and both deck-library tests passed. The focused Rise, Refa setup, court and succession run passed 122 tests. Both new Centauri decks completed fresh paired computer matches with zero rejected commands: Home Intrigue seed 83 ended on turn 25 (299 decisions each), Shadows seed 89 on turn 27 (326 each). Human Diplomacy won all four by standard victory. Recorded sources match within each pair. Match completion does not demonstrate strong Centauri strategy.

Full-suite limitation: the unfiltered `npm test` run was interrupted after roughly fifteen minutes without a final summary; its last output was the passing diagnostics file, and no card-matrix file result was emitted. No assertion failure was reported before interruption, but this is not a full-suite pass. The earlier targeted matrix run passed 94 selected tests. Log: `tools/import/out/rise-republic-full-tests.log`.

Follow-up strategic validation: heuristic 0.10.0 adds weighted complete-payment planning and destination selection. The broad suite excluding the expensive all-card matrix passed 10,218 tests across 395 files; all 31 selected Rise/Refa matrix cases passed. Nine focused payment-strategy tests now pass, including an exhaustive small-group cost oracle and preserved activation opportunity during nested choices. Final typecheck passed. The all-card matrix was observed progressing through distinct cards, but no full matrix completion is claimed.

Final frozen-source reruns: Home Intrigue seed 97 completed both orders on turn 31 (377 accepted commands each), and Shadows seed 101 completed both on turn 33 (376 each). All four had zero rejected commands and Human standard victories. Both pairs have matching recorded source hashes. Home Intrigue used Rise five times per game; Shadows did not use it, so that pair checks continued match completion rather than payment execution. These are legality/completion regressions, not a strength comparison. Final evidence: `tools/import/out/computer-diagnostics/centauri-home-payment-97-final.json` and `tools/import/out/computer-diagnostics/centauri-shadows-payment-101-final.json`.
