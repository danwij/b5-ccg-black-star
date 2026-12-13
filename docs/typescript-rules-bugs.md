# TypeScript rules bugs

Rules bugs in the TypeScript engine. The Rust kernel copies TypeScript, so expect each one there too. Mistakes that were only in Rust do not belong here.

**Fixed: 1-11, 13-33**, on branches `rules-fixes` and `rules-fixes-10-26`. **The review is paused** until the Rust port is done. **Bug 12 is open** and gets its own branch (its fix moves target choice to the reveal and reorders about 480 cases). Every bug fixed on `rules-fixes-10-26` has shared cases that fail on the engine before the fix (see below). A fix must go into TypeScript and Rust together, with shared cases (`packages/rules-fixtures/cases/rules-bugs.json`, test names start with the bug number) or matrix tables (`cases/matrix/rules-*.json`).

| # | Fixed in | Rust |
| --- | --- | --- |
| 1 | `e783f736` | Fixed |
| 2 | `ad9668be`, `a062a063`, `536f5724` | Fixed for a player who leaves during someone else's turn (Relaxation). Same change made for a player who leaves in their own turn, but no case proves it: Rust cannot yet play a surrender (`applyUnconditionalSurrender`) or a deck running out (`requiredDraw: deck-exhaustion forfeit`) |
| 3 | `279c0fa8` | Fixed |
| 4 | `9b6c0191`, `eebad877` (Rust war forecast) | Fixed |
| 5 | `6795d2c6` | Fixed |
| 6 | `08873b1d` | Fixed: 52 of the 62 rows pass. The other 10 (five experience cards) stop at `abilityAftermathPreview`, the computer player's preview. Hidden Agent and Public Outcry wait for question D |
| 7 | `8ca7c5b9` | Fixed. The rows Rust cannot play yet stop at `abilityAftermathPreview`, `finishAftermathPlay: a chosen mark or ability`, `finishAftermathPlay: a used ability boost`, `factionLostFleetInConflict` and `purgeAllMarksFromTarget` |
| 8 | `5c619a06` | Fixed: 36 of 43 rows pass. The others stop at parts Rust cannot play yet: `promptActionStartPayments` (2), `agendaDiscardProtected`, `chainOfCommandBlocksLead`, `applyOps: purging a card that is not a character`, `rotateCard: a rotation cost` and `finishAftermathPlay: a special lifetime` |
| 9 | `718feff2` | Fixed |
| 27 | `791220cb` | Fixed |
| 28 | `5c619a06` | Fixed |
| 10 | `f5b20353` | Fixed |
| 11 | `4d799512` | Fixed |
| 13 | `0d6c030a` | Fixed |
| 14 | `58e79925` | Fixed |
| 15 | `2bccdfd3` | Fixed |
| 16 | `58e79925` | Fixed |
| 17 | `58e79925` | Fixed |
| 18 | `ffe0fe87` | Fixed |
| 19 | `2bccdfd3` | Fixed |
| 20 | `2bccdfd3` | Fixed |
| 21 | `2bccdfd3` | Fixed |
| 22 | `ffe0fe87` | Fixed |
| 23 | `58e79925` | Fixed |
| 24 | `ffe0fe87` | Fixed |
| 25 | `0d6c030a` | Fixed |
| 26 | `0d6c030a` | Fixed |
| 29 | `7468b318` | Fixed |
| 30 | `7468b318` | Fixed |
| 31 | `7468b318` (Marked Out; Predestination cannot reach that path) | Fixed |
| 32 | `7468b318` | Fixed |
| 33 | `7468b318` | Fixed |

**Tests for the open bugs** (2026-12-12, branch `rules-fixes-10-26`)

- Cases: `rules-bugs.json` (test names start with the bug number) and the matrix tables `rules-conflict-targets.json` (13), `rules-enhancement-hosts.json` (24), `rules-conflict-offers.json` (25), `rules-aftermath-leaders.json` (30). Run on the engine before the fixes (`7768dc92`), each of bugs 10-26 and 29-33 has at least one failing case: 108 failures in all.
- Possible bugs 29-33 all reproduced. Bug 31 only for Marked Out: Predestination cannot reach the Media permission path (see bug 31).
- With the fixes, both engines pass every new case except the two bug 12 cases, which wait for its own branch. Debt of Gratitude is fixed in `7468b318`.
- Older cases that encoded the bugs are corrected in the fix commits, citing the rule: bug 11 (draw steps run for every seat: Londo Mollari, Right Contacts), bug 14 (folded rating: Popular Tariffs, Interstellar Alliance), 17 (Home Faction Ambassador), 18 (optional Chaos move), 24 (host choice for Changeling Net, Credit Chip and Concealed Weapon), 25-26 (refused cards are no longer offered) and 30 (five computer-player aftermath cases that excluded fleet leaders; R1 p. 19 counts them).

The sections below describe the engine before the fixes.

**Result so far:** 28 bugs, 4 possible bugs that have not been reproduced, 4 questions that need a ruling or a source check, 1 observation from games and 1 from the port.

- Bugs 1-24 and questions A-D come from a review against the rulebook on 7 December 2026, at commit `be20ab42`. The code for 1, 3, 4, 5, 9 and 16 was read again separately and matches the description.
- Bugs 25-26 and the observation come from the Rust port and its self-play games.
- Bug 27 was found while writing the cases for bug 6, and bug 28 while fixing bug 8.
- Possible bugs 31 and 32 were reported by the Rust port on 8 December 2026 and read again in the code at `3e0e0eac`. Possible bug 33 was reported by the port the same day and read again in the code.

## How to read this

- **R1** is `rule_books/1. B5r13.md` (Psi Corps v1.3b). **R2** is `packages/card-catalog/data/rulings-r2.json`, cited by entry id.
- Engine line numbers refer to `packages/engine-kernel/src/engine.ts` unless another file is named. Card bindings are in `packages/card-behaviors/src/card-rules.v1.json`.
- **Reproduced** means a test ran the engine and showed the wrong result. Several of those tests set up the board directly instead of playing a full game. The fixed bugs keep their tests as shared cases.
- **From code** means the conclusion comes from reading the code only.
- The Rust port is checked for parity with TypeScript, so expect the same bugs there. I confirmed two copies by search: the unsupported-war win (`crates/b5-kernel/src/engine/conflict_scoring.rs:945`) and the single highest mercenary bid (`crates/b5-kernel/src/engine/action_end.rs:153`). Fixes need to land in both engines.

## Summary

| # | Bug | Impact | Evidence |
| --- | --- | --- | --- |
| 1 | A card neutralized while rotated never readies, so it can never heal | High | Reproduced |
| 2 | The next player loses their Draw Round when someone surrenders or runs out of cards | High | Reproduced |
| 3 | The Shadow War blocks Major Victory by power margin | High | Reproduced |
| 4 | A war conflict with no support is won | High | Reproduced |
| 5 | Short Term Goals gives influence with no Destiny Mark, or by purging an opponent's | High | Reproduced |
| 6 | 23 aftermaths ignore or reverse their printed play conditions | High | Reproduced for 10, rest from bindings |
| 7 | 16 lasting aftermaths are discarded and can stack | High | Reproduced for 3, rest from bindings |
| 8 | 24 aftermaths can hit factions that did not initiate the conflict | High | Reproduced |
| 9 | A hidden agenda can be revealed without meeting its requirements | High | Reproduced |
| 10 | The winning mercenary bidder does not control the mercenary | High | Fixed |
| 11 | Draw Round steps run per player instead of per step | Medium | Fixed |
| 12 | Conflict targets are chosen and announced too early | Medium | Reproduced; open, own branch |
| 13 | Six Military conflicts with no printed target are forced to target a faction | Medium | Fixed |
| 14 | Some Influence Rating bonuses count for power only | Medium | Fixed |
| 15 | War against a race played by two factions affects only one of them | Medium | Fixed |
| 16 | Ipsha Battleglobe pays its controller 2 influence instead of costing 2 | Medium | Fixed |
| 17 | Bread and Circuses influence piles up every turn | Medium | Fixed |
| 18 | Drakh players never get their Chaos Token move | Medium | Fixed |
| 19 | Seeds of Anarchy does nothing on a tie | Medium | Fixed |
| 20 | "Lose 1 influence" costs are free at rating 3 | Medium | Fixed |
| 21 | A war is not contested when only the initiator attacked | Low | Fixed |
| 22 | Non-Aligned cannot open with two ambassadors of the same species | Low | Fixed |
| 23 | Pak'ma'ra Spacelanes works while its text is blanked | Low | Fixed |
| 24 | Ten enhancements can only be placed on your own cards | Low | Fixed |
| 25 | Eight conflict cards are offered without a legal target, then refused | Medium | Fixed |
| 26 | Death of a Planet is offered without a Techno-mage, then refused | Low | Fixed |
| 27 | When Duty Calls accepts characters that are not neutralized | Medium | Reproduced |
| 28 | 16 Won aftermaths can only be played by the initiator | Medium | Reproduced |
| 29 | Possible: four aftermaths ignore printed Shadow and Vorlon Marks | Not rated | Fixed |
| 30 | Possible: a character who only led a fleet cannot be targeted as a participant | Not rated | Fixed |
| 31 | Possible: Marked Out and Predestination fail after Media permission is given | Not rated | Fixed |
| 32 | Possible: an extra Council ballot is credited to a card instead of a player on a tie | Not rated | Fixed |
| 33 | Possible: Taking Credit is not offered after an extra conflict | Not rated | Fixed |

## Turn structure and victory

### 1. A card neutralized while rotated never readies

- **Rule:** In the Ready Round, any rotated cards are made ready (R1 p. 10). A neutralized Inner Circle card may then rotate to heal (R1 pp. 11, 22).
- **Where:** `finishReady`, line 11199, skips every card where `card.neutralized` is true. `canHeal`, line 27820, then refuses because the card is still rotated.
- **Result:** An ambassador attacked, was neutralized by the return damage, and was still rotated and unable to heal on turns 2, 3 and 4. Only an outside effect or collective healing can save it.
- **Fix:** Ready neutralized cards too. The existing neutralized checks already stop them from doing anything but heal.

### 2. An elimination skips the next player's Draw Round

- **Rule:** All players discard, draw a free card and may buy more (R1 p. 14).
- **Where:** `nextDrawSeat`, line 10696, adds 1 to the cursor. `turnOrder`, line 33232, has already dropped the eliminated player, so the cursor jumps over the next one.
- **Result:** In a three-player game the first player surrendered. The second player got no discard, free draw or purchase and stayed at 3 cards. Running out of cards gives the same skip.
- **Fix:** Do not advance the cursor when the current player was just removed, or track the seat instead of an index.

### 3. The Shadow War blocks Major Victory by margin

- **Rule:** During the Shadow War only Standard Victory is barred. At least 20 power and at least 10 more than each other player is a Major Victory (R1 p. 5; specification section 10).
- **Where:** `currentVictoryCandidates`, line 10749, skips the player when `shadowWar` is true, before the margin is checked.
- **Result:** 35 power against 4 wins in normal play. With the Shadow War on, there is no winner and the game continues.
- **Fix:** Check the Major margin first and apply the Shadow War bar only to the Standard result. Drakh factions must stay excluded.

### 11. Draw Round steps run per player

- **Rule:** All players must finish a step before play moves to the next step (R1 p. 10). The steps are discard, free draw, then purchases (R1 p. 14).
- **Where:** `finishDiscard` → `requiredDraw` → `offerBuy` → `nextDrawSeat`, lines 10468–10700.
- **Result:** The first player discarded, drew and bought three cards before the second player was asked to discard. Later players see more than they should. Influence gained from a later surrender also arrives after the recipient may have finished buying.
- **Fix:** Loop over all players once per step.

## Conflicts and war

### 4. A war conflict with no support is won

- **Rule:** A conflict is won only when support exceeds opposition (R1 pp. 13, 38). The war reward requires winning *and* being uncontested (R1 p. 24). "A lost conflict is not uncontested" (R2:p21:e3).
- **Where:** `scoreConflict`, line 8662, sets `won = true` for any uncontested war.
- **Result:** A war conflict with 0 support, 0 opposition and no participants was won. The initiator went from 4 to 5 influence and the target from 8 to 7. Locations can be captured the same way. Automatic opposition is also ignored.
- **Fix:** Use `support > opposition` for war as well, and keep `contested` only for the reward.
- **Test to change:** `packages/rules-fixtures/src/phase3-politics.test.ts:29` expects a location to be captured with no support. It misreads POL03, which starts from a war conflict that was already won.

### 12. Conflict targets are chosen and announced too early

- **Rule:** Targets are named in step 2, after everyone has declared (R1 p. 12). R2:p135:e10 says the same for war: the source is announced at declaration, the exact target at reveal.
- **Where:** `resolveDeclareWithBudgetQuote`, from line 5250, asks for the target during declaration. Public log lines are written at 6459 and 32633.
- **Result:** The second player's declaration prompt appeared with the first player's target already fixed. For face-down cards such as Border Raid, the public log said "Human targets Narn." before the card was revealed.
- **Fix:** Move target selection to `revealConflicts`, line 6535. As a smaller first step, stop logging the target publicly before the reveal.

### 13. Untargeted Military conflicts are forced to target a faction

- **Rule:** A conflict without target text has no target (clarification C49; specification section 5.2).
- **Where:** The fallback at the end of `resolveDeclareWithBudgetQuote` sends every Military conflict without `targetlessMilitary` to `promptWarTarget`.
- **Cards:** Crusade (`owner:297`), Destroy Babylon 5 (355), Dogfight (393), Reign of Terror (1222), Show the Colors (1358), With an Iron Fist (1699).
- **Result:** Each one received a faction target and logged "declares war conflict against Narn". This wrongly turns on "conflict targeting you" effects and home-defence fleets. The conflict also cannot be declared when no faction is a legal Military target.
- **Fix:** Set `targetlessMilitary` on these six bindings.

### 15. War against a shared race affects only one faction

- **Rule:** States apply to all factions of the races involved (R1 p. 29). Outside civil war, a Military conflict that costs the target influence costs every faction of that race (R1 p. 29). Targeting a race with a war conflict targets all its factions (R2:p12:e3).
- **Where:** `declareWar`, line 32349, creates a war between two seats only. `applyWarFactionReward`, line 32800, takes influence from one seat.
- **Result:** With two Narn factions, Declaration of War put the Human player at war with only one of them. An uncontested war win took 1 influence from the targeted Narn faction and nothing from the other.
- **Fix:** Apply both to every faction of the race unless it is in civil war. `civicWar`, line 6717, already loops this way.

### 21. Initiator-only attacks do not contest a war

- **Rule:** A war conflict is contested if any participant opposed or attacked (R1 p. 24). R2:p136:e7 says "any faction".
- **Where:** `conflictIsContested`, line 16980, ignores attackers from the initiator's own faction.
- **Result:** A war whose only participant was the initiator's attacker was treated as uncontested. This matters when the attacked card is no longer counted at resolution.

### 31. Possible: Marked Out and Predestination fail after Media permission is given

- **Seen in code:** `prepareParticipantTactic` (line 6301) asks the conflict's initiator for Media permission with the action `play:<event>` and the kind "participate". When the initiator allows it, `finishMediaPermission` (line 26617) calls `participate` with that action. `participate` expects `role:card:conflict`, so it cannot find the card or the conflict and should refuse.
- **When:** You play Marked Out or Predestination on a Media character, in a conflict started by a player whose Information Control gives them this permission.
- **Expected:** After "Allow participation", the event goes on and the character takes part.
- **To do:** Reproduce with a shared case first, with "Deny participation" as a control.
- **Predestination cannot reach this path.** It needs you to have initiated the conflict, and `requestMediaPermission` (line 26692) returns at once when the actor is the initiator. Only Marked Out is affected, so only Marked Out has cases.

### 32. Possible: an extra Council ballot is credited to a card on a tie

- **Seen in code:** Acknowledge Legitimacy gives its host an extra Council ballot, stored under the host's card id (`lateConflictExtraBallots`, line 4395). When a vote with a card effect is tied and no League ballot follows, line 25408 replaces the table that says which player owns each ballot. Line 25423 then looks up the "yes" voters again, no longer finds the host, and adds the card id to the list of players who voted yes.
- **When:** The vote has an effect, ends in a tie, and the Acknowledge Legitimacy host voted yes. Of the votes defined in the card rules, only Mutual Understanding rewards "yes" voters on a tie too, so it is the one to test: the engine would try to give influence to a card.
- **Expected:** Only players are in that list.
- **To do:** Reproduce with a shared case first.

### 33. Possible: Taking Credit is not offered after an extra conflict

- **Seen in code:** Taking Credit can be started as an additional conflict on your first action, unless you already declared an ordinary card conflict this turn (line 3947). Extra conflicts are marked `additionalDeclaration` so that they do not count. `addConflict` (line 32956) does not copy that mark, so extra conflicts created by callers that pass it, such as a Nanotech Plague repeat (line 5068), count as ordinary ones.
- **When:** The only card conflict you declared this turn was an extra one, you hold Taking Credit, and there is a legal target for it.
- **Expected:** Taking Credit is still offered on your first action.
- **To do:** Check the card text, then reproduce with a shared case first.

## Influence and costs

### 5. Short Term Goals does not need a Destiny Mark of yours

- **Card:** "Purge a Destiny Mark. Gain +1 influence."
- **Rule:** Purging a mark from a card you control is a requirement to play (R1 p. 38, Requirements).
- **Where:** Binding `event.purge-destiny-gain-1` targets any character and treats the purge as an effect.
- **Result:** With no marks in play, the player still went from 4 to 5 influence. In another run, the purge removed an opponent's mark and the player still gained influence. The card has no influence cost, so this is free influence.
- **Fix:** Use a mark cost, as Light Shines and Shadows Fall do with `purgeMarkCost`.

### 14. Some Influence Rating bonuses count for power only

- **Rule:** An ongoing change alters the Influence Rating itself and is available immediately (R1 p. 8). Initiative and the limit on building influence both use that rating (R1 pp. 11, 20).
- **Where:** `effectiveInfluenceRating` in `packages/engine-kernel/src/stats.ts:696` adds these bonuses, but initiative (line 11408), `canBuild` (line 27551) and `spendable` (`stats.ts:538`) use the raw rating.
- **Affected:** Interstellar Alliance membership, the Free Trade aftermath for ISA members, and Pak'ma'ra Spacelanes.
- **Result:** With real ISA membership, a player with an effective rating of 10 could apply only 9 influence and could still build. With Spacelanes, a player at 10 acted before a player at 9.
- **Fix:** Fold these bonuses into the stored rating, as `reconcileDiplomaticRatings` does for other treaty bonuses.

### 17. Bread and Circuses piles up

- **Card:** "Target a Home Faction Ambassador. The target's controller may apply +1 additional influence each turn for every location he controls that is loyal to his race."
- **Where:** Line 11293 adds to `temporaryInfluence` every Ready Round, and nothing removes it. Line 11275 has the same flaw, but no enabled card was found using it.
- **Result:** With one location, the extra influence was 1, 2, 3 and 4 on turns 2 to 5.
- **Also wrong:** The "Home Faction Ambassador" check only tests that the ambassador is loyal to their own race, so it accepts ordinary ambassadors. The effect also ignores blanked text.
- **Fix:** Use a one-turn influence grant that expires, and check `homeFaction`.

### 20. "Lose 1 influence" is free at rating 3

- **Rule:** Losing influence is a requirement to play (R1 p. 38), and a rating cannot drop below 3 (R1 p. 8).
- **Cards:** Long Term Investment (`owner:822`) and For the Common Good (`owner:533`).
- **Result:** At rating 3, Long Term Investment lost nothing and still gave +1 power. For the Common Good uses the same operation and was not run.
- **Fix:** Refuse the play when the loss cannot be paid.

## Agendas, mercenaries and factions

### 9. Hidden agendas skip their requirements when revealed

- **Rule:** If you could not sponsor the agenda at the time you reveal it, it is discarded (R1 p. 22; R2:p50:e3; clarification C27).
- **Where:** `revealAgenda`, line 23539, checks only `requireMark`, which is used by one test fixture.
- **Result:** Forced Evolution, which requires 5 Shadow Marks, was revealed and stayed in play with none.
- **Affected:** Every agenda with a sponsorship condition, including Order Above All, Force Majeure, Transcendence and Defend the Races.
- **Fix:** Call the existing `agendaSponsorQualified`, line 11301. Check that its "one agenda in play" logic does not count the agenda being revealed.

### 10. The winning bidder does not control the mercenary

- **Rule:** The mercenary's action is dictated by whoever bid most on it (R1 p. 22). With several mercenaries, each acts in initiative order (R2:p72:e7).
- **Where:** `endAction` (line 8210), `highestBid` (line 32839), `mercenaryOptions` (line 7802) and `bid` (line 23504).
- **Result:**
  - The Narn player won the bid on a Human-controlled Telepath for Hire. They were offered sponsoring, events and building with their own cards, and nothing that used the mercenary.
  - Equal bids on two *different* mercenaries counted as a tie, so neither acted.
  - Only one mercenary window is opened per turn.
  - Each bid action is fixed at 1 influence, although a bid may be any amount.
- **Not affected:** N'Grath and Lobbyists have their own code.
- **Fix:** Work out the winner per mercenary, then offer only that mercenary's actions to its winner.

### 18. Drakh players never get their Chaos Token move

- **Rule:** After each action, including a pass, a Drakh player *may* move *any number* of Chaos Tokens from one card to one Drakh card (R1 p. 34).
- **Where:** `queueChaos` and `finishChaos`, lines 25452–25481.
- **Result:** Destinations are found by a "Drakh" subtype or trait, but the Drakh fleets tested have neither; they carry Drakh as their printed race. With two real Drakh fleets and three tokens, no choice appeared. When a test card did match, the move was mandatory and moved exactly one token.
- **Fix:** Match on race, add a decline option and let the player choose the number.

### 22. Non-Aligned opening refuses matching species

- **Rule:** The second starting ambassador may share the first one's species (R2:p81:e4; specification section 4.2).
- **Where:** `selectOpening`, line 1669, rejects it with "must be a different species".

## Aftermaths

### 6. Printed play conditions are ignored or reversed

- **Rule:** An aftermath may be played only when its printed conditions (Won, Lost, conflict type, Participant) are met (R1 pp. 18–19; R2:p5:e2).
- **Where:** `aftermathLegalWithBudgetQuote`, line 29128, reads `needsWon` and `conflictTypes` from the binding and does not compare them with the printed conditions.
- **Rows marked \*** were confirmed by running the legality check.

| Card | Printed | Engine |
| --- | --- | --- |
| Assigning Blame (96) \* | Lost | Won only |
| Nightmares (997) \* | Lost | Won only |
| Hidden Agent (633) \* | Won Intrigue | Lost only, any type (see question D) |
| Combat Experience (247) \* | Military Participant | Must be won |
| Older but Wiser (1035) \* | Diplomacy Participant | Must be won, any type |
| Learning Experience (785) \* | Intrigue Participant | Must be won, any type |
| Heavy Losses (626) \* | Military Participant | Must be won, any type |
| Wear and Tear (1676) \* | Military Participant | Must be won, any type |
| Battle Hardened (122) | Military Participant | Must be won, any type |
| Exercises of the Mind (468) | Psi Participant | Must be won, any type |
| Into Their Own (709) | Diplomacy Participant | Must be won, any type |
| Glory (591) \* | Won Diplomacy or Military | Any type |
| United Front (1593) \* | Won Diplomacy | Won or lost, any type |
| Rivalry (1256) | Diplomacy Participant | Lost only, any type, initiator's faction only |
| Racial Hatred (1187) | Lost | Won or lost |
| Flashback (523) | Won | Won or lost |
| Shadow Retribution (1332) | Won | Won or lost |
| The Vorlons Respond (1515) | Won | Won or lost |
| In the Spotlight (686), Stolen Spoils (1404), To the Victor (1544) | Won Participant | Won or lost |
| Captured Fleet (201) | Military Participant | Any type |
| Wrong Place and Time (1707) | Military Participant | Any type |

Public Outcry (1165) also requires a win, but the catalog has no printed conditions for it. See question D.

United Front is also attached to the ambassador, while R2:p130:e3 says it targets the faction.

**Fix:** Correct the bindings and add a test that compares every binding with the catalog's printed conditions. That test would have caught all of these.

### 7. Lasting aftermaths are discarded and can stack

- **Rule:** Aftermaths stay with their target unless they say to discard them, and only one copy may affect a target (R1 p. 13). R2 says this directly for Glory (R2:p47:e8) and Nightmares (R2:p79:e9).
- **Where:** Bindings without `remainsInPlay`. The card goes to the discard pile after a permanent change is applied.
- **Result:** Two copies of Glory gave one ambassador 2 Destiny Marks. Two Nightmares gave 2 Doom Marks. Two Combat Experiences gave +2 Leadership. All copies went to the discard pile. Effects that remove aftermaths cannot undo them either.
- **Cards:** Assigning Blame, Battle Hardened, Combat Experience, Focus Your Efforts, Glory, Into Their Own, Learning Experience, News of Defeat, Nightmares, Older but Wiser, Secondary Experience, Skeletons in the Closet, The Long Night, Vorlons Ascendent, War Hero, When Duty Calls.
- **Fix:** Follow Exploit Opportunities, which already uses `remainsInPlay`, `uniquePerHost` and a host bonus.

### 8. Aftermaths reach factions that did not initiate the conflict

- **Rule:** Unless it says "Participant" in its conditions, an aftermath can target only the initiator's faction (R1 pp. 13, 19). This holds even when the effect text mentions a participant (R2:p5:e1).
- **Where:** `unprotectedAftermathTargets`, line 28713. The `any-ambassador`, `any-faction` and `any-participant` targets are not limited to the initiator.
- **Result:** In a conflict started by the Human player, each card below listed a Narn card or faction as a target:
  - **Lost:** Abandoned, At a Standstill, Blood Oath, Burnt Out, Chain of Command, Enrage, It Will Be His Undoing, Lamentations, Nowhere But Down, Pariah, Personal Enemies, Public Resentment, Stim Addiction, Under Pressure, Walkabout, Wounded.
  - **Won:** Acclaim, Bread and Circuses, Pushing Limits, Refugees, Retribution, Universal Enemy.
  - **Other:** Disarray, Ostracized.
  - **Found while fixing:** Associates Revealed, Defeated, Despair, Disgrace, Failed Goals, Jason's Gift, Lack of Direction, Overwhelming Emotions, Paying for Sins, Permanent Losses, Personal Involvement, Protests, What Are You?
- **The same fault in reverse:** a helper could play cards that name "your" faction or character after someone else's conflict: Be Seeing You, Black Rose Killer, Debt of Gratitude, Destroy Them From Within, Now He's Ready, Political Pull and Vendetta (R2:p122:e11).
- **Left as they are:** Refugees and Ostracized (below), Martyr ("Play on yourself", with no printed conditions in the catalog) and Reverse Advances (it targets an aftermath card on another player's faction, and the rules don't say whose faction that counts as).
- **Check individually:** "Target player" on Refugees and Ostracized may be meant to reach others. Intolerable Interference also listed a Narn target, but its own text allows it, so it is not counted.
- **Fix:** Limit targets to the initiator's faction when the printed conditions lack "Participant", with an explicit exception flag for cards like Intolerable Interference.

### 27. When Duty Calls accepts healthy characters and ambassadors

- **Card:** When Duty Calls (`owner:1684`): "Target a neutralized non-Ambassador participant character. The character gains a Destiny Mark."
- **Where:** Binding `aftermath.part-destiny` allows any participant and checks neither condition.
- **Result:** A participant that was not neutralized, and the ambassador, could both be chosen and gained the mark.

### 28. Won aftermaths are reserved for the initiator

- **Rule:** All players may play valid aftermaths (R1 pp. 13, 18). The printed conditions limit when and on whom: without "Participant", only on the initiator's faction (R1 p. 19).
- **Where:** `aftermathLegalWithBudgetQuote` refused every other player a Won card without "Participant", unless its binding had `anyPlayerMayPlay`.
- **Cards:** Acclaim, Bread and Circuses, Death of Culture, Dedicated Assistant, Exploit Opportunities, Glory, It Stops Here, Jason's Gift, Pushing Limits, Retribution, Secondary Experience, Successful Manipulation, The One, Universal Enemy, War Hero, When Duty Calls.
- **Result:** After Narn won a conflict, the Human player could not play Retribution on a Narn participant, which is what the card is for.

### 29. Possible: printed marks are ignored

- **Seen in code:** The Long Night and Vorlons Ascendent (`own-supporting-with-mark`) and Shadow Retribution and The Vorlons Respond (`requireConflictParticipantHasMark`) read only the marks a card has gained, not the marks printed on it. The last two also accept a marked character who opposed, although the cards say "supported by".
- **To do:** Reproduce with shared cases first.

### 30. Possible: fleet leaders are not participants for some aftermaths

- **Rule:** A character who led a fleet that participated is a participant character (R1 pp. 14, 19).
- **Seen in code:** `unprotectedAftermathTargets` skips leaders unless the binding has `allowParticipantLeaders`.
- **Careful:** A leader did not "support" (clarification C18). R2:p5:e3 seems to say the opposite in its first sentence, probably a lost "not".
- **To do:** Reproduce with shared cases first, then check each card's wording.

## Single cards

### 16. Ipsha Battleglobe pays instead of costing

- **Card:** "Apply 2 influence when you rotate Ipsha Battleglobe."
- **Where:** Binding `gainInfluenceWhenRotated: 2`, applied at line 21111.
- **Result:** Rotating it raised the controller's Influence Rating permanently from 6 to 8, with nothing applied.
- **Test to change:** `packages/rules-fixtures/src/phase4-primitives.test.ts:829` expects the gain. `docs/card-mechanics.md:347` describes it too.

### 19. Seeds of Anarchy does nothing on a tie

- **Rule:** If no player has the single highest support, all players lose 2 influence (R2:p105:e5).
- **Where:** `scoreConflict`, line 8628, applies the loss only when there is one leader.
- **Result:** With support tied 5–5, both players stayed at 9 influence.

### 23. Pak'ma'ra Spacelanes works while blanked

- **Where:** `stats.ts:711` does not check whether the location's text is blanked.
- **Result:** The +1 rating stayed after the location was suppressed.

### 24. Ten enhancements only go on your own cards

- **Rule:** An enhancement may target any valid card unless its text or race says otherwise. R1 p. 38 (You or Your) covers enhancements on another faction's card.
- **Where:** `enhancementAttachmentLegal`, line 12187, requires your own card unless the binding has `hostControl: "any"`.
- **Cards with no such limit in their text:** Body Armor, Changeling Net, Concealed Weapon, Credit Chip, Fast Transport, Latent Telepath, Luxuries of Homeworld, Modern Refit, Telekinesis, Veteran Fleet.
- **Impact:** Mostly matters when helping an ally.

## Moves that are offered, then refused

### 25. Conflict cards are offered without a legal target

- **Where:** `cardConflictOfferLegalWithBudgetQuote`, line 4334, looks for a legal target only when the binding sets `validateTargetEntries`, and that check has no branch for locations or agendas.
- **Result:** The declaration menu offers the card, but choosing it is refused with "There is no legal ... target for that conflict." The game state does not change, so a player can pick something else. A computer player that keeps choosing the card can get stuck.
- **Cards:** Attacking Pawns, Hate Crime and Shadow Symbiont (character), Mutiny (fleet), Sponsor Rebels and Terrorist Strike (location), Forget Something and Diplomatic Intrusion (agenda).
- **Not tested:** Kidnapping also lacks the flag, but can target any character. Telepath Colony lacks it too; the test did not find that card by name. Shadow Assault and We Think Alike lack it, but were not offered on the test board.
- **Evidence:** Each card was put in a hand on a board without supporting cards or agendas, then declared. Rust self-play met the same refusal in `drakh-pawns` v `minbari-home-warriors` (seed 12) and v `psi-corps-control` (seed 11).
- **Fix:** Offer a targeted conflict only when its target prompt would have at least one option.

### 26. Death of a Planet is offered without a Techno-mage

- **Result:** The menu offers the card, but choosing it is refused with "Requires a controlled Techno-mage." Same test as bug 25. The line that should check this has not been looked up.

## Seen in games

- **Very long games.** Seven of 188 self-play games pass turn 30 without a winner; other finished games end around turn 17. The TypeScript player does the same with the same decks and seeds, so it is not a port error. Played on in TypeScript, all seven end between turns 46 and 67. The two that were examined ended with both players out of cards and no winner. **Bug 3 is not the cause:** the Shadow War never began in any of the seven, and no player ever had a Major Victory margin. Weak play or decks are the likely reason. **Bug 1 shows up in one of those two** (narn-war v centauri-shadows, seed 11): G'Kar, one side's ambassador, is neutralized on turn 3 and is still neutralized and rotated at the start of every later turn until the game ends on turn 66. That side stays at 7 power. This may be why nobody wins; replaying the game with bug 1 fixed will show it. The other game (drakh-pawns v minbari-home-warriors, seed 11) has no such card, so bug 1 does not explain that one.

## Seen while porting

- **Attack estimates in untyped and special conflicts.** `controlMeasure` (line 16176), which estimates attacks for the computer player, uses the conflict's type as the attacking ability. An "untyped" or "special" conflict has no such ability, so the estimate may be meaningless. This affects the computer player's choices, not the rules. From code, not reproduced.

## Questions that need a ruling or source check

- **A. Collective healing.** R1 p. 22 heals the ambassador when *all* Inner Circle characters rotate to heal, and the ambassador belongs to the Inner Circle. `collectiveHeal`, line 32822, requires only the others. An ambassador with no other Inner Circle characters never qualifies. The specification says "all relevant" characters, which does not settle it.
  - **Owner ruling, 2026-12-12:** the ambassador counts as one of the Inner Circle; an ambassador who is the only Inner Circle character heals by rotating alone. Follow-up, same day: the owner chose the literal R1 reading, so every Inner Circle character must rotate to heal that turn, the ambassador included; others rotating without the ambassador no longer heals it. Fixed in both engines as D10, including the Organelle Transfer grant (cases in `rules-rulings-2026-12-12.json`).
- **B. Resolve-first conflicts.** Disruption (`owner:384`), Removed from Power (1227) and Seeds of Anarchy (1312) are set to resolve first, but their catalog text does not say so. Check the physical cards.
  - **Owner ruling, 2026-12-12:** they do not resolve before other conflicts; remove the resolve-first setting. Fixed as D11: the three behaviors in `card-rules.v1.json` no longer resolve first, which both engines read (cases in `rules-rulings-2026-12-12.json`).
- **C. War reward at the minimum.** When the target is already at 3 influence, the winner of an uncontested war gains nothing (line 32804). R1 p. 24 lists the loss and the gain separately and does not call it a transfer.
  - **Owner ruling, 2026-12-12:** the loss and the gain are separate; the winner gains even when the target cannot lose (already at 3). Fixed in both engines as D12 (cases in `rules-rulings-2026-12-12.json`).
- **Debt of Gratitude: settled 2026-12-12.** The owner read the physical card: "You won a conflict, target one of your characters that supported the conflict." The play condition is "Won", as the catalog has it, so its part of bug 8 stays. The catalog text ("one of your participant supporting characters") agrees on the target.
  - **Target:** one of the player's own characters that *supported*. A fleet leader participated but did not support (clarification C18), so it is not a legal target.
  - **Helpers:** R2:p122:e11 limits a Won aftermath that names "your" characters to the initiator, so a helper's supporters are never targets. The binding's initiator and own-controller checks already do this.
  - **Found:** both engines let the player target their own fleet leader (confirmed by both case runs). The binding sets `allowParticipantLeaders`, and nothing requires the target to have supported. Cases: "Debt of Gratitude / owner's printed card…" in `rules-bugs.json`.
- **D. Catalog data.** `docs/remaining-tactics-seven.md:21` calls Hidden Agent a Lost aftermath, while the catalog says Won Intrigue. Public Outcry has no printed conditions in the catalog. Check both cards before changing their bindings.
  - **Owner card check, 2026-12-12:** Hidden Agent is a Won Intrigue aftermath, so the catalog is right and the note in `remaining-tactics-seven.md` is wrong. Public Outcry is a plain aftermath with no printed play condition (target player's unrest +1, discarded after play), so the catalog is right. Check that both bindings match this.
  - **Binding check, 2026-12-12:** neither binding matched. `aftermath.hidden-agent` was a Lost aftermath of any type (`needsWon: false`); it is now Won Intrigue (`needsWon: true`, `conflictTypes: ["intrigue"]`). The rest of its text (own-ambassador attachment, the participating faction, discarding that faction's Agent, the face-down conflict card shown each turn) was already enforced and is unchanged. `aftermath.unrest-plus-1` (Public Outcry) required a Won conflict and targeted a character; it now follows R1 p. 13 and specification 8.5 for an aftermath without conditions: any player may play it after any outcome, upon the initiating faction (`needsWon: null`, `target: "initiator-faction"`). The Hidden Agent fixture and its recorded cases now win an Intrigue conflict. Cases in `rules-rulings-2026-12-12.json`.
- **E. Forced Impairment targets.** Forced Impairment (`owner:543`, "Target one card") offered every card on the table, declared or revealed conflict cards included, its own card among them. This was not new with bug 12: before it, the list held the declaring seat's own face-down card and showed other players' face-down conflict cards by name. A success then attached the card to the conflict card (or to itself) and blanked it; R2:p44:e1 (2001-02-27) says impairing a conflict card has no effect.
  - **Owner ruling, 2026-12-13:** "'Target a card' means a permanent on the table. Some conflict cards can become enhancements if passed but until then they are not permanents." Fixed in both engines as D13: the any-card list (`anyInPlayConflictTargets` / `any_in_play_targets`) and its reaction retargets leave out a conflict card on the table that has not converted, while a converted conflict (enhancement, aftermath, contingency) stays targetable. The attach step also skips a conflict-card host. Lists that target a conflict by type (conflict modifiers, feints, Conflict contingencies and the like) are unchanged: a first try that put the rule into `effectUntargetable` broke 241 such cases. Cases in `rules-rulings-2026-12-13.json`.
  - **Face-down cards, owner ruling 2026-12-13:** asked "Can Forced Impairment target a face-down contingency?", the owner answered "No, not targetable". A face-down card is not a permanent until revealed; R2:p50:e1-e2 already rule out targeting a Hidden Agenda with anything that does not refer to one. The any-card list used to offer face-down cards and named every one except agendas, which leaked hidden information. The D13 filter (`nonPermanentTarget` / `non_permanent_target`) now also leaves out every face-down card, and the attach step rejects a face-down host. The reaction-retarget list already skipped face-down cards in both engines; it now shares the same filter. The filter covers every user of the any-card list, Surgical Strike (`owner:1433`, "non-major agenda") included: per R2:p50:e1 only an effect that refers to a Hidden Agenda can target one, so its case `1433 cannot target a face-down agenda` now expects the face-down agenda to be absent (it used to be offered as "Face-down agenda"). Neutralized cards stay targetable (R2:p44:e7). The attach guard is shared with Shadow Symbiont, which therefore no longer attaches to a face-down host. Cases "D13 face-down" in `rules-rulings-2026-12-13.json`.

## What the review covered

- **Read against R1:** Ready, Draw and victory code, conflict scoring, war, capture, damage and neutralization, healing, promotion, sponsorship checks, voting, mercenaries, setup and aftermath legality. Conflict declaration was read in part.
- **Scanned by script, all 1,729 enabled cards:** aftermath conditions and persistence, conflict types, and Unique, Limited and Multiple status. The status scan found no bugs.
- **Read by eye:** a sample of the cards with short bindings, compared with their text.
- **Not covered:** most complex card effects, contingencies, event reversal, treaty and civil-war merging, Crusade piles, and the computer players. `engine.ts` is about 34,000 lines and was not read in full, so more card-level bugs are likely.
- **Not run during the review:** the full test suite. The fixes came later; see the table at the top.
