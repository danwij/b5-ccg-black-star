# Elder mark pressure — exact four

Ruleset: `published-original-v1`.

Enabled printings:

- `owner:256` Competing Interests — `event.competing-interests`
- `owner:261` Conflicting Desires — `event.conflicting-desires`
- `owner:108` Attack the Shadows — `conflict.attack-the-shadows`
- `owner:1242` Resist the Vorlons — `conflict.resist-the-vorlons`

## Sources

R1 marks: a faction's marks are the marks on all of its characters, including neutralized characters. If a purge asks for marks that are not there, there is no extra penalty. Local RE has no published-card errata that changes these four texts. `clarifications.ts` and `decisions.ts` do not add a gate.

- R2:p20:e7 (1999-02-10): Growth in Chaos cannot play Conflicting Desires, because that event does not require Shadow Marks. Competing Interests and Conflicting Desires do not set a mark requirement on themselves.
- R2:p108:e1 and R2:p64:e9: a mandatory purge paid to play a card is a mark requirement. The seat ban uses that test, the same one Their Own Destiny uses for its global ban.

No subject ruling was found for Competing Interests, Attack the Shadows, or Resist the Vorlons.

## Readings

"Marks you have" is the acting faction's mark total, counted after the rotation and before any purge. Rotation does not change marks. The required purge is half that total, rounded up. Zero marks still lets the event be played, and every faction then purges zero.

Every active faction purges up to that number. A faction with fewer marks purges every mark it has. A faction with none purges none. The shortfall does not make the play illegal and does not add another penalty. Apocalypse Box's "or as many as possible" is a different card. This reading is what lets the published sentence function when another player has fewer marks.

"Rotate all of your characters with [mark]" rotates every ready, unneutralized character the actor controls who has at least one of that mark, including the ambassador. Characters already rotated stay rotated. Neutralized characters are not rotated, and their marks still count. Fleets and locations are not rotated. A ready character that cannot pay a rotate cost rolls the event back. The player does not choose one character.

"You cannot play any other cards requiring [mark] this turn" applies to the acting seat only, for the rest of the turn, on play, sponsorship, conflict declaration, and aftermath entry. It uses the same requirement test as Their Own Destiny and does not ban the rest of the table. It does not block an ability that merely purges a mark.

Attack the Shadows and Resist the Vorlons cannot be initiated while the actor's faction has any of that mark. The target is another faction with at least one of that mark. "Any ability may be used" offers Diplomacy, Intrigue, Psi, Leadership, and Military. A character with two positive abilities is prompted. Location support stays closed. Race and faction participation restrictions remain.

On a win, the target transfers 1 influence, purges 2 of that mark or 1 if that is all that remains, and the conflict returns to hand. A target who has lost the marks before resolution purges zero and the win still completes. On a loss, including a tie, the initiator loses 1 power and 1 influence, and the Shadows or the Vorlons gain 1 influence. A canceled conflict does not apply the loss.

## Tests

`packages/rules-fixtures/src/phase4-elder-mark-pressure.test.ts` covers the legal event, the seat ban, shortfall purge, neutralized marks, snapshot restore, Not Meant to Be reversal, the illegal self-marked conflict, a win that returns the card, a one-mark purge, a loss that discards it, and the Leadership prompt. `apps/client/src/elder-mark-choice.test.ts` submits that Leadership choice through the match session. The five-layer matrix uses `probeElderMarkPressure`. Events sample characters, fleets, and locations. The conflicts sample characters and fleets.

Focused batch: 94 tests passed, 14.0s, `.test-results/2026-11-07T20-49-08-869Z-batch-41996/summary.json`. Full gate: typecheck 38.4s passed, 5 deck-library tests passed, 34887 Vitest tests passed and 3 failed outside this batch (the same coordinated-fire scores and the Non-Aligned sponsor choice). Wall 821s, `.test-results/2026-11-07T20-50-56-752Z-full-37944/summary.json`. Pool 1254 enabled / 462 blocked / 13 overlay-linked.
