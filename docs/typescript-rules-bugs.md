# Possible rules bugs in the TypeScript engine

Rules behavior that looks wrong in `packages/engine-kernel/src/engine.ts` itself, found while porting the kernel to Rust.
The Rust kernel copies TypeScript, so each bug here is, or will be, in both engines until it is fixed on purpose.
Mistakes that were only in Rust don't belong here.

Nothing listed here has been fixed yet. A fix must go into both engines together, with a test.

Status: **confirmed** = reproduced in the TypeScript engine. **To check** = seen in a game or in the code, not yet reproduced.

## Confirmed

### 1. Conflict cards are offered when they have no legal target

- **What happens:** the declaration menu offers the card, but choosing it is refused with "There is no legal … target for that
  conflict." The game state doesn't change, so a player can pick something else. A computer player that keeps choosing the
  card can get stuck.
- **Expected:** don't offer the card when no legal target exists, as TypeScript already does for most targeted conflicts.
- **Cards:**

  | Card | Missing target |
  |---|---|
  | Attacking Pawns | another player's supporting character |
  | Hate Crime | another player's supporting character |
  | Shadow Symbiont | a supporting character without Vorlon marks |
  | Mutiny | fleet |
  | Sponsor Rebels | location |
  | Terrorist Strike | location |
  | Forget Something | agenda |
  | Diplomatic Intrusion | agenda |

- **Cause:** `cardConflictOfferLegalWithBudgetQuote` (engine.ts:4334) looks for a legal target only when the card rule sets
  `validateTargetEntries`, and that check has no branch for locations or agendas. These cards don't set the flag.
- **Not tested:** Kidnapping lacks the flag too, but it can target any character, so it almost always has a target. Telepath
  Colony also lacks it; the test didn't find that card by name. Shadow Assault and We Think Alike lack it too, but weren't
  offered on the test board.
- **Evidence:** on 2026-12-07, each card was added to a hand on a board without supporting cards or agendas, then declared in
  the TypeScript engine. Rust self-play met the same refusal in two games: `drakh-pawns` v `minbari-home-warriors` (seed 12)
  and v `psi-corps-control` (seed 11).

### 2. Death of a Planet is offered without a Techno-mage

- **What happens:** the menu offers the card, but choosing it is refused with "Requires a controlled Techno-mage."
- **Expected:** don't offer it until the player controls a Techno-mage.
- **Evidence:** the same test as above. The exact line that should check this hasn't been looked up.

## To check

### 3. Two games that repeat the same choices

Seen only in Rust self-play's discovery mode, which leaves out options it can't handle yet. It may not happen in TypeScript.
- `human-home-politics` v `narn-war` (seed 12): the same conflict choice, then decline, until the 400-decision limit at turn 10.
- `non-aligned-coalition` v `centauri-shadows` (seed 12): paging back and forth through a list of choices.

### 4. Games that run to turn 35-41 without a winner

Seven discovery-mode games did this, five of them with `centauri-shadows`; finished games ended around turn 17. It may also be a
side effect of discovery mode. The same games need to be played with the TypeScript player.
