# Diplomatic states — exact three

Ruleset: `published-original-v1`.

Enabled printings:

- `owner:986` Neutrality Treaty — `conflict.neutrality-treaty`
- `owner:1008` Non-Aggression Pact — `conflict.non-aggression-pact`
- `owner:1034` Officer Exchange — `conflict.officer-exchange`

## Sources

R1 diplomatic states, attacks, and leadership. These use the same relation record as Alliance and Free Trade. Local RE has no published-card errata that changes these three texts. `clarifications.ts` and `decisions.ts` do not add a gate.

- R2:p84:e10 (1999-09-17): Officer Exchange may target a faction that is already in that state. A second success grants influence again and does not stack another state.
- R2:p84:e11 (1999-03-24): a fleet led by another player's character cannot participate in a conflict that limits character participation. Both players must be able to participate.
- The Non-Aggression sentence near the Shadow Cloud and Vorlon Planet Killer rulings says a pact does not stop a conflict that does not specifically target the other race. Those conflicts are not given a broader ban.

No Neutrality Treaty subject ruling changes the printed text.

## Behavior

Neutrality Treaty targets another race with no current Neutrality. There is no tension gate. Characters of the two races apply double Diplomacy during resolution. Success creates Neutrality between every faction pair of those races. Characters and fleets of those card races cannot attack each other. A Neutral card is not one of those races and can still attack. Either race cancels the whole treaty from its draw-round discard choice. Entering war cancels it under R1 States / War.

Non-Aggression Pact targets two races, not necessarily including the initiator, whose mutual tensions are 2 or less and who are not already in Non-Aggression. Success gives Babylon 5 one influence and creates the state across the factions of those races. A military conflict that specifically targets the other race's faction, or a card that faction controls, is illegal. A Diplomacy conflict and a character attack stay legal. Only fleets of the two races cannot attack each other. Either directed tension of 4 or more, or entering war, ends the state.

Officer Exchange targets another faction, including one of the same race, at mutual tension 2 or less. An existing Officer Exchange does not make the target illegal. Success gives the initiator one influence. Characters of the two factions may lead the other faction's fleets only after that fleet's controller permits it. Refusal leaves the character ready and not leading. Tension of 5 on either side or entering war ends the state and removes the foreign leader.

## Tests

`packages/rules-fixtures/src/phase4-diplomatic-states.test.ts` covers the legal command, the nearest illegal tension or existing state, doubled Diplomacy, attack filters, Babylon influence, same-race Officer Exchange, permission refusal, limited participation, tension expiry, draw-round cancellation, and snapshot restore. `apps/client/src/diplomatic-state-choice.test.ts` submits the fleet controller's refusal through the match session. The five-layer matrix uses `probeDiplomaticState`.

Focused batch: 65 tests passed, 13.5s, `.test-results/2026-11-07T18-46-52-328Z-batch-60360/summary.json`. Full gate: typecheck 51.7s, 5 deck-library tests, 34743 Vitest tests passed and 7 failed in other uncommitted discard and computer-player work, wall 934s, `.test-results/2026-11-07T18-52-32-620Z-full-68484/summary.json`. Pool 1250 enabled / 466 blocked / 13 overlay-linked.
