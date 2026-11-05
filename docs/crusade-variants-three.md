# Crusade theme setup

Status: COMPLETE. Exact target: 3. The blocked owner printings are owner:6 Legacy (`...for a legacy`), owner:7 Explorer (`...for knowledge`), and owner:8 Corporate (`...for profit`). Hidden pile selection, one-per-faction admission, and cannot-target protection are shared engine changes, so the 3–5 range applies. These are the only three blocked printings with this text. owner:5 (`...for a cure`) stays overlay-linked to `published.a-crusade` and is not part of the enablement count. No deck lists were changed.

## Behavior

Each printing is an irrevocable faction enhancement. While its text is live it cannot be targeted by events, conflicts, aftermaths, enhancements, or contingencies. The rotate-to-draw action is the card's own action, not a target. Suppression or another effect that blanks the text removes both Irrevocable and the targeting protection. The card is played only with the starting ambassador, does not consume one of the three opening-hand cards, and cannot be sponsored later.

The controller privately chooses any number of submitted cards whose boldface matches that printing only: Legacy, Explorer, or Corporate. A Techno-mage without the matching keyword stays in the deck. The chosen cards are shuffled face down under the enhancement. Opponent and spectator views show the pile size and not the identities or order. Unchosen cards remain in the hidden main deck.

After that choice, fewer than 20 pile cards or fewer than 70 cards left in the draw deck is rejected. The count is taken after the chosen extraction. The opening hand, the ambassador, and the setup card are outside the 70. A legal subset can exist even when taking every eligible card would leave fewer than 70.

One A Crusade of any theme is allowed per faction, including the already-enabled cure printing. Raw `identityKey` values stay `owner:6`, `owner:7`, and `owner:8`. The shared limit is enforced in deck validation and again at opening.

The action rotates the ready, unblanked, current-generation host and takes the top pile card into hand. Corporate's "take the topmost card into your hand" is that same action. An empty pile rotates the host and does not forfeit for deck exhaustion. Blanking, departure, neutralization, and a stale generation fail before any card is drawn.

## Sources

Printed "any number" plus the 20/70 minima. Spec §9.7: four themes, one setup enhancement per faction, and generic deck effects do not touch the pile (R2 9 Nov 2000, 4 Dec 2000, and 7 Mar 2001). D04 counts the pile and the remaining deck after extraction. C39 and C45: a main-deck search and shuffle do not touch the pile, and an empty pile is not deck exhaustion.

## Implementation

`enhancement.a-crusade-legacy`, `enhancement.a-crusade-explorer`, and `enhancement.a-crusade-corporate` share `CrusadeBehavior.pileTrait`. Opening either commits an explicit `pileIds` subset or opens a chooser-only pending choice with a minimum of 20 and a maximum that still leaves 70 cards in the deck. `crusadeProtected` excludes a live host from event, conflict, aftermath, enhancement, and contingency target sets. `cardIrrevocable` treats an unsuppressed host as irrevocable, so non-targeted discard of non-irrevocable enhancements also skips it. `crusadeDraw` rechecks play, text, controller, and entry generation before moving the top card. Public faction views expose `crusadePile` as a count only.

## Validation

Focused batch for `owner:6`, `owner:7`, and `owner:8` passed 130 tests in 7.74s, including all five matrix layers, the updated CRU04 subset, and the client subset and draw choice. Report: `.test-results/2026-11-05T16-54-04-769Z-batch-2676/summary.json`.

The unfiltered gate typechecked, passed 4 deck-library tests, and ran 33,656 Vitest tests. 33,654 passed. Two failed. One was the Crusade draw ledger calling a non-Crusade host; that host check was too strict and is corrected, and `phase4-draw-policy-foundation.test.ts` now passes. The other is `heuristic-replacement-development.test.ts`: the engine quote moves the military margin from -1 to 5, and the uncommitted computer-player scorer still rates that lead action at -3 and passes. That scorer was not changed. Report: `.test-results/2026-11-05T16-56-38-204Z-full-6248/summary.json`.

Owner pool after triage: 1225 enabled, 491 blocked, 13 overlay-linked. Exactly owner:6, owner:7, and owner:8 moved from blocked to enabled. Their identity keys remain `owner:6`, `owner:7`, and `owner:8`. owner:5 stays normalized.

## Preserved work

Concurrent replay, server, and computer-player edits were left in place. No commit, push, or second batch.
