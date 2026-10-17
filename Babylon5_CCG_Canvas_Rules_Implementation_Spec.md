# Babylon 5 CCG: Canvas Browser Game Specification

Version: 1.0  
Prepared: 16 October 2026  
Target: a faithful, multiplayer browser implementation of the original published collectible card game  
Rendering requirement: all visible application and game UI rendered into canvas  
Input assets: the owner already has card text and graphics; rebuilding or acquiring that collection is outside this specification

## Contents

- [1. Purpose and scope](#1-purpose-and-scope)
- [2. Rules authority and source control](#2-rules-authority-and-source-control)
- [3. Game entities and terminology](#3-game-entities-and-terminology)
- [4. Deck construction and setup rules](#4-deck-construction-and-setup-rules)
- [5. Turn structure and decision order](#5-turn-structure-and-decision-order)
- [6. Economy, abilities and ordinary actions](#6-economy-abilities-and-ordinary-actions)
- [7. Conflict participation, attacks and damage](#7-conflict-participation-attacks-and-damage)
- [8. Card types, lasting effects and identity](#8-card-types-lasting-effects-and-identity)
- [9. Politics, war, voting and special factions](#9-politics-war-voting-and-special-factions)
- [10. Power and victory](#10-power-and-victory)
- [11. Modular rulesets and lobby selection](#11-modular-rulesets-and-lobby-selection)
- [12. Rules-engine architecture](#12-rules-engine-architecture)
- [13. Canvas client specification](#13-canvas-client-specification)
- [14. Multiplayer, persistence and hidden information](#14-multiplayer-persistence-and-hidden-information)
- [15. Card import and executable coverage](#15-card-import-and-executable-coverage)
- [16. Clarification and errata register](#16-clarification-and-errata-register)
- [17. Validation and acceptance suite](#17-validation-and-acceptance-suite)
- [18. Automatic rules handling and future computer players](#18-automatic-rules-handling-and-future-computer-players)
- [19. Delivery sequence and completion gates](#19-delivery-sequence-and-completion-gates)
- [20. Final definition of done](#20-final-definition-of-done)
- [21. Instructions for the implementing coding assistant](#21-instructions-for-the-implementing-coding-assistant)

## 1. Purpose and scope

Build a game that validates player decisions, applies costs, executes card effects, preserves hidden information, and completes matches according to a declared rules profile. A freely movable card table alone does not meet the goal.

This document provides a complete outline of the published game's rule systems and an implementation contract for them. It summarizes mechanics in original language, rather than reproducing a rulebook. Card-specific abilities remain executable content: importing every card's text and image does not implement those abilities automatically.

The supplied card collection has not been inspected for this specification. Its individual cards, printings, boldface, marks and errata must be reconciled during import. The clarification tables below are a prioritized starting register, not a claim to have adjudicated every entry in the 141-page rulings packet. Full-card-pool support requires the per-card coverage process in section 15.

### 1.1 Required final behavior

- Complete private multiplayer matches, initially targeting 2-5 players, with faction structures capable of supporting larger alternate-faction games.
- Enforced deck construction, setup, all rounds, conflicts, attacks, aftermaths, draws, and victory.
- Support for all published card types and eventual coverage of every enabled published card.
- Deck builder, card browser, rules inspector, lobby, table, dialogs and log rendered in canvas.
- Save, reconnect, restart recovery, private hands, private contingencies, and reproducible adjudication.
- A visible rules-profile version and a card-by-card implementation coverage report.
- Lobby selection of modular, versioned rulesets, with optional compatible modules and a resolved rules manifest frozen into each match.
- No unsupported card silently treated as flavor text, and no generic manual override presented as fully automated rules support.
- Automatic enforcement and resolution of all supported rules, with guided card interactions that minimize player bookkeeping and unnecessary clicks.
- An extensible player-controller interface so computer-controlled seats can be added later without changing the rules or granting bots privileged hidden information.

### 1.2 Initial implementation choices

These are engineering recommendations, not historical game rules:

| Area | Recommended choice |
| --- | --- |
| Language | TypeScript for client, shared types, pure rules engine and initial server |
| Renderer | PixiJS with a browser-supported GPU renderer, drawing into one canvas; use a custom Canvas 2D renderer instead if avoiding a rendering dependency is more important |
| Client model | Scene graph plus application state machines; no rule decisions in display objects |
| Networking | HTTPS for catalog/lobby operations; WebSocket for ordered match commands and recipient-specific updates |
| Authority | One authoritative server-side match executor |
| Persistence | PostgreSQL with immutable match events and periodic snapshots |
| Hosting | Self-hostable container deployment, static assets served separately from match execution |
| Test strategy | Headless rule fixtures first; browser integration and canvas interaction tests second |
| First playable delivery | Two complete, validated decks and a finished match, followed by systematic card-pool expansion |

A Java/Spring server is also feasible, but duplicating rules in Java and TypeScript creates avoidable disagreement. If using Java, keep one authoritative rules implementation there and let the browser consume legal-action descriptions and projected state. Do not maintain two separately written rule engines.

## 2. Rules authority and source control

### 2.1 Source register

References in this document use these IDs. PDF page references mean printed page numbers unless stated otherwise.

| ID | Source | Use and limitations |
| --- | --- | --- |
| R1 | Local [`rule_books/1. B5r13.md`](rule_books/1.%20B5r13.md) — Psi Corps v1.3b, 10 March 2000 ([PDF mirror](https://obj.vassalengine.org/images/6/60/B5r13.pdf)) | 39 pages; core rules, alternate factions, Psi Corps, Severed Dreams, Wheel of Fire, Drakh, ISA and glossary. Prefer the local Markdown when settling wording. Predates Crusade. |
| RE | Local [`rule_books/2. Enginechanges.md`](rule_books/2.%20Enginechanges.md) — Engine Rules Summary, 10 November 2006 | Three parts: published-card errata (apply with R3); Anla’shok/Vorlons expansion rules (module-scoped); Engine Rules functional changes (excluded from `published-original-v1` unless an Engine profile is selected). See `rule_books/README.md`. |
| R2 | [Babylon 5 Rulings Update, 17 July 2001](https://obj.vassalengine.org/images/b/b1/Rulings.pdf) | 141 pages of individually dated rulings. The packet says the later dated ruling wins when two rulings contradict. This is the latest dated packet located for this research, not proof that no later ruling exists. |
| R3 | [Published Cards Errata, Babylon Quest mirror](https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata) | Mirror of Vorlon Space's published errata, including updates dated 9 June, 14 June and 14 November 2000, and 20 February 2001. Cross-check the published-card section of RE. |
| R4 | [Thematically organized official-rulings compilation](https://b5quest.pbworks.com/f/rulings.pdf) | 62 pages; useful index, but some entries are undated or conflict with dated material. Do not grant it blanket precedence over R1-R3/RE. |
| R5 | [Corrected card-image gallery](https://b5quest.pbworks.com/w/page/45089015/B5CCG%20errata) | Cross-check only. At least one transcription differs from R1/R3: Non-Aligned Agent's corrected ability. |
| R6 | [Historical rulings archive](https://www.battle-axe.org/Babylon5/B5_ccg/Rulings.html) | Additional dated historical material and corroboration; incomplete as a final rules corpus. |
| R7 | [Engine Rules v1.2](https://b5quest.pbworks.com/w/page/12224348/Engine%20Rules%20Full) | Explicitly an unofficial rewrite. Useful for detecting variants; excluded from the original-game baseline. |
| R8 | [Public card-text reference](https://saturdaynightrpg.co.uk/index.php?pageName=Cardgames&type=B5CCG&var=B5CCG) | Secondary comparison source for Crusade setup cards; the owner's collection is the import input. Do not treat its numeric fields or wording as unquestionable. |
| T1 | [PixiJS render loop](https://pixijs.com/8.x/guides/concepts/render-loop) | Renderer implementation reference; pin a tested dependency version when building. |
| T2 | [MDN canvas optimization](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas) | Canvas sizing, caching, drawing and animation reference. |
| T3 | [MDN Pointer Events](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events) | Unified mouse, pen and touch input reference. |

Archive locations are mirrors, not active publisher support channels. Preserve source title, publication date, locator, retrieval date and hash internally so an archive edit cannot silently alter existing matches.

### 2.2 Default rules profile

Use a profile named `published-original-v1`, consisting of:

1. R1 (`rule_books/1. B5r13.md`) as the core baseline.
2. Verified published expansion rules and published errata, including R3 and the **published-card errata** section of RE (`rule_books/2. Enginechanges.md`).
3. Applicable dated official clarifications from R2, reconciled by scope and date.
4. Reviewed card definitions using corrected effective text.

Exclude Engine Rules **functional** changes from RE (power-bonus caps, mercenary rewrite, dual-race rewrite, etc.), Nexus, fan expansions, proposed-but-unpublished errata, house balancing, and unofficial two-player mulligans unless explicitly enabled in a separate profile. Anla’shok/Vorlons rules in RE apply only when that expansion module is selected.

The core rulebook permits 45-card decks. Some fan or tournament-oriented documents use 60 cards and different counting conventions. Do not silently substitute 60 for 45. A tournament profile needs its own verified tournament document, reserve rules, timing/scoring rules and restrictions. The optional alternate-faction power rule is also a separate switch, not a universal rule.

### 2.3 Resolving contradictory sources

Use a reviewed decision record, not a global string replacement:

- Determine whether the entry is official, a mirror, proposed errata, or a fan variant.
- Identify its actual subject and scope: a specific card interaction can differ from an ordinary action.
- Apply effective card errata before interpreting the card.
- Within contradictory dated official rulings, prefer the later ruling, consistent with R2's instruction.
- Reconcile older rulings against later published rulebook/expansion updates. A 2001 compilation date does not make each 1999 entry newer than a 2000 rulebook.
- Preserve explicit prohibitions and ambassador protections. A general permission does not defeat a specific prohibition unless it removes that prohibition.
- If evidence remains incompatible, record the issue and disable the affected interaction in the enforced profile until reviewed. A disclosed house adjudication may be offered in a separately named profile.

Each decision must contain `ruleId`, source references, publication dates, affected card IDs, chosen behavior, rejected interpretation, rationale, confidence/status, and executable tests. Freeze the selected decisions and content hashes in each match.

## 3. Game entities and terminology

| Entity or term | Required meaning |
| --- | --- |
| Owner | The player whose collection/deck supplied the instance at setup; also assign ownership to permitted outside-game cards when introduced. |
| Controller | The player/faction controlling the relevant card or effect; it can differ from owner. |
| Race | Racial loyalty or racial political entity. Neutral is not a race. Non-Aligned is a race category; Drazi and Vree are species. |
| Faction | A player's political organization. Several factions may share a race in alternate-faction play. |
| Ambassador | A protected position in a faction, not simply any character whose title contains "Ambassador". |
| Inner Circle | The ambassador and promoted characters. |
| Supporting row | Supporting characters, groups, fleets and locations. This is different from supporting a conflict. |
| Ready | Ordinarily unrotated and not neutralized. A neutralized Inner Circle card has a limited exception for healing. |
| Rotated | Has paid a rotation cost; independent of whether the card is neutralized. |
| Neutralized | A damage/status condition; does not automatically blank text or remove marks. |
| Participant | A card participating through support, opposition, attack, or leadership of a participating fleet, with different permissions for each role. |
| Conflict | A separately tracked struggle, which can be generated by a card, agenda or war rule. |
| Conflict target | Optional selection made when a conflict is initiated (commonly a faction, location, race, or card named by the conflict text). Not every conflict has a target. Per R1 glossary **You/Your**, a conflict **targeting you** includes any conflict targeting you (the player), your race, your faction, or any card(s) in your faction, whether you or another player initiated it (C49). |
| Influence Rating | Persistent influence contributing to power. |
| Applied influence | Influence used this turn, restored in the Ready Round. |
| Temporary influence | Spendable allowance that does not increase Influence Rating or power. |
| Power | Derived victory total, often Influence Rating plus dynamic effects; may be less than influence or negative. |
| Marks | Conspiracy, Destiny, Doom, Strife, Shadow and Vorlon marks on eligible entities. |
| Tension | Directed numeric level (1–5) between two factions showing how each regards the other. Tracked per directed pair; distinct from unrest and from states such as war. |
| Unrest | Per-faction numeric level (1–5) for internal stability; not interchangeable with tension. |
| State | Political relationship, such as war or free trade; not interchangeable with tension. |
| Removed from game | Separate from discard; important for Limited personalities and future entry restrictions. |
| Telepath / Teep | A character whose Psi would be positive if fully healed; temporary damage reducing current Psi to zero does not alone make a mundane. |
| Mundane | A character whose Psi remains zero under the applicable fully healed test. |
| Kha'Ri character | A character bearing the relevant boldface Kha'Ri title, including specified compound titles. |
| Irrevocable | Protection against negation, cancellation, blanking, effect reversal and direct discard targeting, with scope interpreted from the published rule and card text. |

Use stable IDs for card identity, printing, personality, instance, faction, race, species, conflict, effect, trigger occurrence and pending choice. Do not use names as database primary keys. Different racial fleets can share a name; different Zathras cards do not necessarily share a personality.

## 4. Deck construction and setup rules

Sources: R1 pp. 5-9, 27-31; R2 entries for Unique, Limited, Starting Ambassador and Non-Aligned Ambassadors; effective setup-card text.

### 4.1 Deck validation

- A standard original-rule deck contains at least 45 cards and a legal starting ambassador; no general maximum is specified.
- Permit at most three copies of the same card identity under this profile, subject to specific card rules. Limited and Unique are not "one copy allowed in deck" rules.
- Track identical-card identity separately from personality. Different versions of one personality can have different names but cannot coexist if that personality is Limited.
- Validate chosen race, faction, ambassador and all scenario restrictions.
- Do not equate "cannot currently sponsor" with "illegal to include in deck." Some cards need later marks, states or permission effects.
- Starting-ambassador cards cannot be sponsored as ordinary characters during play.
- Alternate ambassador versions cannot bypass the personality and starting-ambassador restrictions.
- Crusade setup changes minimum remaining deck/pile sizes; validate its exact counting sequence separately.
- A reserve is not a universal third deck zone with arbitrary access. Include it only under an explicit format or card-access rule.

For the default deck count, count the selected starting cards as part of the original submitted deck, then remove them into their setup zones. Do not adopt a fan format's "45 or 60 cards remaining after starting hand" convention without a named override.

### 4.2 Selecting factions and opening cards

Ordinary play uses different races. Enable alternate-faction rules when races are shared or alternate factions are selected.

The standard opening selection is chosen, not drawn randomly: one legal starting ambassador plus three other cards. The three additional cards must have distinct primary card types. Play the ambassador into the Inner Circle; the other cards remain in hand. Apply specific ambassador/card exceptions as part of the setup pipeline.

Non-Aligned starts with a chosen Species Ambassador in play and an additional Species Ambassador in hand, in addition to its normal three selected cards. It does not start with two ambassadors in play. With multiple Non-Aligned factions, choose primary ambassadors in order and secondary ambassadors in reverse order, respecting legal identity choices. A secondary ambassador may share the primary ambassador's species where permitted.

Resolve ambassador clashes before locking opening choices. Keep normal hand identities private and make all required setup disclosures explicit. Shuffle the remaining draw deck with server randomness. Perform separate authorized Crusade setup if used.

### 4.3 Initial values

| Quantity | Initial value |
| --- | --- |
| Each ordinary faction's Influence Rating and available influence | 4 |
| Babylon 5, Shadows and Vorlons influence | 4 each |
| Ordinary faction unrest | 1 |
| Non-Aligned unrest | 2 |
| Human/Centauri tension, both directions | 1 |
| Human/Minbari tension, both directions | 3 |
| Narn/Centauri tension, both directions | 4 |
| Other ordinary inter-race tensions | 2 |
| Same-race inter-faction tension in alternate-faction play | 2 |

**Tension** is how factions think of each other: a directed integer between each ordered pair of factions (for example Human→Centauri and Centauri→Human are separate). **Unrest** is each faction's own internal stability value. Both are bounded to 1–5. A mutual tension change affects both directed values; a unilateral change affects one. Reaching the cap does not automatically prohibit an effect that increases unrest, but a cost that requires paying unrest still needs an actual payment. Do not infer war from tension five alone — states require their own declaration or effect.

The first turn starts at the Conflict Round after calculating initial initiative. Do not run ordinary start-of-turn triggers twice by performing a synthetic full Ready Round after setup.

## 5. Turn structure and decision order

Sources: R1 pp. 10-14; R2 relevant round and action entries; R4 sections 1-6.

The five rounds are Ready, Conflict, Action, Resolution, Draw. R1's overview has an inconsistent "AFTERMATH" label; its detailed procedure describes the Resolution Round containing aftermath play. Implement the detailed procedure, not a separate standalone Aftermath Round.

```mermaid
flowchart TD
  A["Ready"] --> B["Conflict"]
  B --> C["Action"]
  C --> D["Resolution and aftermaths"]
  D --> E["Draw and victory"]
  E --> A
```

### 5.1 Ready Round

1. Resolve sustain decisions and ready eligible rotated cards. A legal sustained effect has no interruption between turns.
2. Restore applied influence and activate any specifically scheduled temporary allowance.
3. Calculate and freeze initiative order for the turn.

Lowest Influence Rating acts first. Break ties with the ambassador's current Diplomacy, then Intrigue, Psi and Leadership; lower values act first. Remaining ties use server randomness recorded for replay. Damage affects comparison; a neutralized ambassador contributes zero abilities. A later influence change does not continuously reorder the current turn.

Sustain eligibility requires that rotation was the only action cost, source/target requirements still hold, and the action boosts an ability or explicitly lasts while the source remains rotated. Influence payments, mark purges or other costs usually prevent sustain. Continuing a legal sustained effect is not a new action and must not produce a momentary loss that neutralizes the target. R4 notes automatically sustained eligible effects when the source cannot ready; implement only with a reviewed mapping to the relevant source/ruling.

### 5.2 Conflict Round

1. In initiative order, each faction has one declaration opportunity: declare its normal conflict or decline. Explicit extra-conflict permissions are handled separately.
2. Ordinary conflict cards are placed face down. Agenda-generated or war-generated conflicts can be necessarily public.
3. After all declarations, reveal and initiate in declaration order, selecting required targets/details and paying costs at the point required by the source effect. When the conflict text (or a war/agenda generator) requires a target, record it on the conflict — typically a faction, race, location, or another named card. Conflicts without such text have no target. Card text that refers to a conflict **targeting you** follows R1 glossary You/Your (C49): any conflict targeting the player, their race, their faction, or any card(s) in their faction; the initiator may be that player or another.

Do not turn declaration into an unlimited pass cycle. Lock a declaration once accepted. A later declarer sees only information the physical rules disclose. For agenda declarations, preserve payments and required public information without leaking an ordinary face-down conflict.

Initiating a conflict from an agenda normally uses the same one-conflict allowance; it is not automatically an additional conflict. A generated conflict survives later loss or blanking of its source unless an effect specifically cancels it. A duplicate Limited/Unique conflict revealed later may be discarded without generating a second legal conflict. Record the precise point of Unique consumption in the rule mapping.

### 5.3 Action Round

Players take one action at a time in ascending initiative, repeatedly cycling. A player can pass and act on a later opportunity. End the round immediately after all active players pass consecutively; any accepted substantive action resets that consecutive-pass count.

Ordinary available actions include sponsorship, promotion, influence building, card activation, leadership, conflict participation, attacks, events, contingency placement, agenda operations, healing, repair, mercenary bids and passing. Validate source rotation, target, costs, restrictions and timing for each.

Maintain each player's action ordinal and their last chance-to-act marker, including passes, for "first action," "second action" and "since your last action/chance to act" text. Some such effects can refer back to Resolution events on the player's first action of the following turn. Do not discard all relevant history at the turn boundary.

Triggered effects and legal contingency reveals can interrupt processing at their specified timing points and do not consume an ordinary action unless their text says otherwise. There is no universal Magic-style stack that makes ordinary events playable in response at any time.

After the pass condition, resolve the special end-of-Action sequence: mercenaries, relevant final-action effects, and completion checks such as collective ambassador healing in the order justified by their rulings. Keep this as explicit substates. A mercenary action does not casually reopen the normal action cycle. R2's A Final Statement ruling places that card's granted action after mercenary actions.

### 5.4 Resolution Round

Order conflicts by initiator initiative; a player with several chooses their internal order. Apply explicit "resolve first" priorities before ordinary conflicts; resolve ties within such a priority by initiative. Additional ordering text needs its own descriptor.

For each conflict:

1. Compute support, opposition or multiple-side totals from current legal contributions.
2. Determine outcome, margin and any card-specific threshold result.
3. Apply appropriate conflict effects, including unconditional clauses that occur whenever it resolves.
4. Process effects triggered by resolution and relevant choices.
5. Open aftermath play, cycling initiative until consecutive passes.
6. Clean up that conflict's temporary aftermaths and conflict card according to its destination rules.

Recalculate for the next conflict. An aftermath or earlier conflict can change an unresolved conflict's abilities, targets or available effects. Do not freeze all totals when the Action Round ends.

Support strictly greater than opposition means won; a tie fails. A conflict can count as won for aftermaths while failing to reach the larger margin needed for its main reward. Separate `won`, `rewardThresholdMet`, `contested`, `canceled`, and `resolved` fields.

Canceled/negated conflicts do not resolve, do not create a normal won/lost aftermath window, and do not apply "when resolved" effects. Losing the physical target does not universally mean the conflict was canceled: apply the specific ruling and whatever effects remain possible.

### 5.5 Draw Round and end of turn

1. Discard neutralized supporting cards; do not discard neutralized Inner Circle cards merely for this reason.
2. Allow voluntary discards from hand and other specifically timed decisions.
3. Draw one free card where eligible.
4. Offer additional cards at three applied influence per card, subject to restrictions.
5. Check victory for all players at the same checkpoint.
6. Run end-of-turn expiry and triggers in the reviewed order, then advance the turn.

The original rules do not impose a generic maximum hand size. Do not introduce discard-to-seven.

No automatic recycling of discards into the deck. An empty required draw invokes the applicable Inner Circle discard/forfeit rule; the ambassador cannot be selected. An empty optional purchase must not become a loophole for free draws or an accidental forced purchase. Model draw cause and required/optional status explicitly, and reconcile multi-draw failures with the relevant ruling before enabling those cards.

Effects lasting until end of turn still affect the victory check. Preserve uninterrupted sustainable bonuses when transitioning into the next Ready Round; expiration scheduling must not create an artificial neutralization gap.

## 6. Economy, abilities and ordinary actions

### 6.1 Influence accounting

Sources: R1 pp. 4-8, 20 and glossary; R2 entries for Babylon 5 Influence, building influence and transfer.

Maintain separate persistent rating, ordinary applied amount, and temporary allowances with their activation/expiry conditions.

- Applying influence spends availability; it does not reduce rating or power.
- Restoring influence resets ordinary spending at the proper step.
- Gaining influence increases rating and immediately provides the new influence for use.
- Losing influence removes applied ordinary influence first, then available ordinary influence. Faction rating cannot fall below three.
- Babylon 5, Shadow and Vorlon influence can reach zero; do not give them the faction minimum of three.
- A transfer is a loss and gain and cannot require the donor to go below its floor. Temporary influence cannot be transferred as rating.
- Ongoing changes to Influence Rating differ from triggered gains/losses, even if both change the displayed number.
- Temporary influence does not count as rating/power and is not lost or transferred through ordinary rating-loss effects.

The build action requires a ready, eligible Inner Circle character, rating below ten, and three spendable influence. Rotate the character and apply three; increase rating by one and make that new influence available. It is a protected rating change rather than an ordinary influence-gain effect. Several builds in one turn are possible with sufficient characters and influence.

Use typed operations such as `applyInfluence`, `gainInfluence`, `loseInfluence`, `transferInfluence`, `changeRatingFromContinuousEffect` and `buildInfluence`. A generic `influence += n` is insufficient.

### 6.2 Ability calculation

Represent printed, modified-printed, base, current, and context-specific effective ability separately. "Use X as Y" is also distinct from actually gaining Y or using X directly in a Y conflict.

Ordinary damage reduces each ability by one per normal damage, with a floor of zero. A neutralized card has zero effective abilities. Reducing abilities to zero with an effect alone does not neutralize an undamaged card. Generic bonuses cannot create Psi from a zero base unless the effect specifically permits it.

For "X as Y," retain the source ability and the effective interaction ability. An Intrigue-as-Diplomacy participant can be attacked with Diplomacy, while its contribution derives from Intrigue; a bonus to its actual Diplomacy need not improve that contribution. By contrast, a card using Leadership directly within an Intrigue conflict is attacked using the ability actually committed, not automatically Intrigue.

Use context-specific modifier stages: printed-value changes, continuing/permanent changes, and instantaneous/attack/resolution effects. R1's glossary applies effects in sequence and simultaneous multipliers before additions; conflict-only doubling is applied at resolution. R2's older generic modifier wording and R4's examples must be reconciled rather than flattened into one universal arithmetic formula. See decision D01.

Fractions generally round up unless explicitly overridden. "One for every N" uses completed groups, not ordinary fraction rounding. Preserve exact rational intermediate values and round at the rules-defined operation.

### 6.3 Sponsorship

A ready, non-neutralized Inner Circle character rotates and the faction applies the appropriate influence to sponsor a card. New supporting cards normally enter ready and can act that turn; do not add summoning sickness.

Characters loyal to another race normally cost twice the printed influence; Neutral characters do not incur that penalty. Race-restricted groups, fleets and locations cannot normally be sponsored by other races without an explicit permission. Restricted enhancements require an eligible sponsor and an eligible target of the indicated race; some enhancements can target another player's eligible card.

Calculate discounts in the effect's scope, allowing zero where permitted. Zero cost does not waive rotation. Distinguish `printedCost: null` from `printedCost: 0`; a missing cost bubble is undefined for effects that inspect a card's cost.

"Sponsor for free" is a special instruction that can waive the sponsor's rotation and influence payment and operate at the triggering time. It does not waive identity, racial, mark, target or other requirements unless explicitly stated. "Put into play," "return to play," "replace" and "sponsor" are different entry methods with different triggers.

### 6.4 Promotion

Rotate an eligible Inner Circle character, choose a ready, non-neutralized supporting character, and pay its applicable character cost plus one per character already in the Inner Circle, including the ambassador. The promoted character changes row; it is not a newly sponsored instance. Sponsorship discounts do not automatically reduce promotion costs. Do not allow voluntary demotion simply to make later promotion cheaper.

### 6.5 Leadership and assistants

Ordinary leadership rotates a character to add Leadership to one fleet in the same faction; normally only one leader per fleet. It can be added after the fleet has already committed. A leader of a participating fleet becomes a participant but is not thereby a normal attack target. A neutralized fleet is not restored merely by assigning a leader.

If a fleet is neutralized, its leaders are also neutralized without automatically receiving the fleet's excess damage as severe damage. Sustained leadership may prevent a damaged fleet from being neutralized when a turn changes.

The normal ambassador's assistant can rotate to improve its associated ambassador's Diplomacy, Intrigue and Leadership, or supply the specified later sponsorship discount. A normal assistant is tied to the appropriate ambassador; a title is not permission to aid any faction leader. Non-Aligned and alternate-faction assistant permissions require their specific rules. A passive title "may act as an assistant" is not always identical to actually possessing the boldface Assistant title for other card effects.

### 6.6 Healing and repair

- A ready, unneutralized damaged character rotates to clear normal damage.
- A neutralized Inner Circle character can rotate on a later turn to remove one severe damage, or, if none remains, to recover face up. Clearing its final severe token does not itself restore it face up.
- A card neutralized this turn cannot take further actions this turn, even if another effect heals and readies it.
- If all relevant Inner Circle characters rotate to heal that turn, fully heal the ambassador at the end of the Action Round. Track individual healing actions; this is not a single simultaneous free rotation of the entire row.
- Damaged, unneutralized fleets/locations rotate and pay one influence per normal damage repaired. Ordinary repair does not remove severe damage or restore a neutralized fleet/location.
- Supporting cards still neutralized at Draw cleanup are discarded unless a specific effect changes that outcome.

### 6.7 Mercenary bids

Track cumulative bids per player and mercenary for the current turn. Applying a bid is an ordinary action. The highest authorized bidder chooses the mercenary action in the special end-of-Action window, subject to the card's own requirements. No bid means nobody uses it. Acting for a bidder does not by itself transfer permanent ownership or faction membership. R2 describes ordinary faction membership as the sponsoring faction; explicit card text can alter the detail.

Mercenaries can perform legal character actions, including Inner Circle actions where eligible. Resolve multiple mercenary opportunities in the specified initiative sequence. Tied-bid behavior needs a verified decision for each enabled mercenary or general rule; do not pick a winner with an undocumented "first bid wins" convention.

## 7. Conflict participation, attacks and damage

Sources: R1 pp. 17-23 and glossary; R2/R4 participation, attack and neutralization entries.

### 7.1 Contributions and roles

Diplomacy, Intrigue, Psi and Military conflicts normally use the matching ability. Leadership conflicts can exist where authorized; do not hard-code a four-value-only conflict type enum.

Eligible cards normally rotate to support or oppose using a positive **appropriate** ability — by default the ability that matches the conflict type. Locations ordinarily only oppose conflicts targeting themselves. Characters normally do not contribute Military directly, but can lead fleets. Participation restrictions (for example “can only participate in conflicts targeting you”) must be checked separately from whether an ability is permitted.

**Alternate ability permission (use-as):** Some effects (for example events that say all players may use Diplomacy to support or oppose a target Intrigue conflict) grant a temporary, conflict-scoped permission to commit a different printed ability *as* the conflict’s participation ability. Record both the source ability used and the ability it counts as. That permission does not permanently grant the destination ability (C17). Attacks against that participant use the committed ability, not merely the conflict type (C16).

Store the chosen source ability, effective (as) ability, side and role for each commitment. Its numeric strength is generally evaluated later from current state. An unrelated support effect may add strength without creating a participant; such strength does not itself make a war conflict contested. Readying a card does not automatically erase an earlier commitment.

Some conflicts allow support for any faction/side and do not permit opposition. Represent multiple sides, not a two-player score difference. A player may support someone else or divide contributions across sides. Determine who gets the card's result from its text; determine whether the initiator won for aftermaths separately.

### 7.2 Ordinary attack legality

An ordinary attacker must be ready, eligible to participate in the selected conflict, and able to use a positive attack ability. Its target must be an opposing-faction card that supported, opposed or attacked in that conflict, not merely a leader. Neutralized cards cannot normally be attacked. Do not allow attacks on one's own faction through the ordinary action.

The attack uses the ability committed by the target, taking permitted conversions into account. A special out-of-conflict attack is a distinct permission: do not fabricate conflict participation or aftermath eligibility for it.

The attacker becomes a participant with the appropriate attack role. A defending card is not considered to have made an attack just because it inflicts simultaneous return damage.

### 7.3 Attack resolution

1. Validate and capture the relevant pre-damage state.
2. Pay costs and register participation at the correct time.
3. Open only the trigger/replacement opportunities authorized at that timing.
4. Calculate both outgoing damage values from the applicable pre-damage abilities.
5. Add two outgoing damage per Strife mark where applicable and apply other attack modifiers.
6. Apply protection/reduction to the applicable recipient; ordinary damage resistance applies to attacks, not every source of damage.
7. Commit simultaneous damage before evaluating cascading consequences.
8. Perform neutralization and associated leader effects; emit precise trigger events.

Never calculate the second damage amount from an ability already reduced by the first half of the same simultaneous attack. Card-specific first-strike or replacement effects require explicit exceptions.

### 7.4 Neutralization

A card with at least one normal damage becomes neutralized when damage meets/exceeds its applicable greatest ability. Convert only the excess over the neutralizing threshold to severe damage, removing the ordinary damage consumed by neutralization. An already neutralized card does not gain severe damage merely by receiving ordinary damage; an effect specifying severe damage is different.

Avoid subtracting damage twice in this test. Let `H` be the applicable greatest ability before subtracting the accumulated normal damage, and `N` be that accumulated damage. Under the ordinary additive-damage case, neutralize when `N >= 1 && N >= H`, with excess `max(0, N - H)`. A greatest ability of six and three normal damage leaves current ability three but does not neutralize the card: comparing three damage against the already reduced three would be wrong. More elaborate modifier contexts must supply the threshold calculation through the selected Damage/Ability policies rather than assuming this simple formula covers every card.

Loss of a temporary bonus can cause neutralization later. Existing severe damage does not grow just because an already neutralized card loses another ability bonus. Keep `neutralizedAtTurn` independent of rotation so the same-turn action prohibition survives unusual healing effects.

Neutralization leaves text and marks operative unless another rule says otherwise. It normally retains the card's conflict membership with zero strength, including potential aftermath eligibility. Leaving play or replacement removes the old participant; a replacement is not automatically the same participant.

## 8. Card types, lasting effects and identity

Sources: R1 pp. 15-19, 23, 25-26 and glossary; effective card text and reviewed R2 rulings.

| Type | Core implementation rules |
| --- | --- |
| Character | Normally Limited by personality; racial loyalty, marks, abilities, row, ambassador position and replacement paths matter. |
| Group | Supporting card, normally Limited, not promotable; race restrictions and text-driven abilities. |
| Fleet | Supporting card, normally Limited within its racial identity; Military, leaders, damage and participant roles. |
| Location | Supporting card, normally Limited; restricted participation, capture/suppression and recapture behavior. |
| Enhancement | Sponsored onto a valid card/faction/global target; one copy of the same enhancement per target; dependent lifecycle. |
| Agenda | One per faction; can initially be hidden; may provide effects, conflicts and victory conditions. |
| Event | Normally an Action Round action with immediate effect; duration follows text, with ordinary ability boosts lasting through the turn. |
| Contingency | Placed face down on a legal target through an action; optional reveal at its specific trigger, including outside the Action Round. |
| Conflict | Creates a conflict with distinct initiation and resolution; may later transform into a persistent card. |
| Aftermath | Played in the appropriate post-resolution window; restrictions depend on conflict outcome, type, participant roles and card text. |

### 8.1 Limited, Multiple and Unique

Characters, groups, fleets and locations are normally Limited unless otherwise stated. Other types are generally Multiple unless restricted. Unique implies Limited and a global once-per-game entry/play restriction. Cancellation or reversal does not generally erase the fact that a Unique card was used. Apply this section together with clarification C02 and any dated R2/R3 errata for the card or identity class in question.

Track Limited/Unique identity and personality restrictions globally, including removed identities. Replacing/removing a Limited personality can prevent later versions entering even when no instance remains on the table. Multiple instances can have a different future-entry outcome.

Printed titles alone are insufficient. Jeffrey Sinclair and John Sheridan are different personalities; Sinclair/Valen/Entil'zha have a shared identity relationship. Encode exceptions for Zathras explicitly. One racial Homeworld at a time is an additional constraint independent of its card name.

### 8.2 Ambassador protection and replacement

The ambassador cannot be ordinarily discarded or demoted. Replacement needs explicit permission. A normal replacement removes the old instance from the game, not to discard, and normally enters ready; it does not require a sponsor rotation unless specified.

Only transfer attachments, marks and other objects explicitly authorized by the replacement/ambassador rules. Do not copy all state. Transferred attachments do not fire their original on-entry effects again. If an in-play character becomes ambassador while the former one remains, transfer objects whose targeting requirement mandates an ambassador, and recompute agenda-granted effects without double-granting marks.

"Must replace" restricts entry method; it does not force a player to perform that optional play. "May replace" can permit replacement or ordinary sponsorship. Some cards can replace another faction's character, with the replacement controlled by that faction; implement this from explicit text/rulings.

### 8.3 Agendas and hidden agendas

One agenda per faction. Sponsoring normally rotates an eligible Inner Circle character. Discarding, replacing, sponsoring and revealing are different actions. Replacing removes the old agenda from the game. Major agendas cannot ordinarily be discarded or replaced with an ordinary agenda. A replacement agenda cannot normally enter hidden.

A hidden agenda has no active text benefits until revealed. Validate requirements both on initial sponsorship and reveal; an invalid reveal follows the discard rule. R2 notes that ordinary effects cannot target hidden agendas unless they specifically refer to them. A hidden Major Agenda does not force major-victory eligibility merely through unrevealed text; verify the applicable R2 hidden-agenda entries when implementing.

Replacing an agenda does not erase permanent gains earned by its completed triggers, but removes benefits provided by its ongoing presence. Source removal and replacement must operate through effect descriptors, not deleting arbitrary counters with matching names.

### 8.4 Contingencies

Normally attach only to a card controlled by the placing player; specific cards can override this. Only the placer examines the hidden face. The trigger offers a reveal choice; it does not reveal automatically. Several different contingencies can respond to one trigger, but only one copy of a given contingency can be revealed per trigger occurrence. Additional Limited/Unique restrictions still apply.

Keep the trigger occurrence alive until all legal reveal decisions finish. The same textual event happening later is a new occurrence. Discarding an unrevealed contingency into an open discard pile makes its identity public. A conflict contingency needing a physical Conflict card cannot automatically attach to an agenda-generated conflict token.

### 8.5 Aftermath restrictions

Only the initiator is ordinarily the won/lost faction. A helper supporting a winning conflict does not thereby "win" it for aftermath restrictions. An aftermath without the Participant condition normally targets the initiating faction or its eligible cards; Participant broadens eligibility as specified.

Filter separately by declared conflict type, won/lost condition, faction/race, target type, participant role and extra effect-text requirements. A fleet leader is a participant but not necessarily a character that "supported." Using an alternative ability does not change the conflict's printed type for aftermath selection.

There is no universal one-aftermath-per-conflict limit. Prevent duplicate named aftermaths on the same target. An immediate aftermath discarded after play remains in the relevant occupancy scope until the conflict's cleanup, preventing repeated copies on that target in the same resolution.

### 8.6 Marks, blanking and prohibitions

Maintain six mark types, distinguishing marks currently possessed from marks merely pictured on a card. Marks on neutralized characters still count. Faction-wide grants without a specified recipient normally attach to its ambassador.

Shadow/Vorlon marks are mutually incompatible within a faction. Ranger presence and Shadow marks are also incompatible as specified. Sponsoring an incompatible mark source can be illegal, whereas an attempted mark grant through another effect may simply fail; these are different operations. Drakh/Vorlon incompatibility has its own rules.

Some continuing mark-grant effects require purging a mark when their source is removed or blanked, even if the originally granted token was already purged. Keep causal bookkeeping for effect teardown but do not invent source-protected individual marks where the game treats them as interchangeable. One-time permanent grants behave differently.

Blanking does not erase boldface traits or Limited/Multiple/Unique properties. It does not normally erase all marks sitting on a blanked character. Handle an ongoing source's removable grant separately from the recipient's unrelated marks. Ranger One is a global exclusivity constraint with its own entry/grant validation.

### 8.7 Targets, pronouns, ownership and destinations

Check legal in-play targets unless text permits another zone or an outside-game object. Distinguish play-time eligibility from ongoing requirements; losing a prerequisite does not universally discard an attachment.

Interpret "you/your" by the card's controller with the published enhancement-on-another-faction exception. An effect's controller and its attachment target's faction are distinct fields.

Discard to the original owner's pile, even after capture or temporary control. Returns to hand normally go to the owner; explicit rulings can create exceptions, so this destination is a policy rather than an unchangeable serializer assumption. Owners choose the order of simultaneously discarded cards. Discard piles are public and ordered; do not sort them alphabetically in the game state.

Do not offer arbitrary voluntary discarding of in-play cards. Only a rules action or effect permits it. Removed cards and discard cards remain distinct zones.

### 8.8 Reversal is not undo

Some cards reverse printed effects already performed. This is different from canceling a pending action, reversing all downstream consequences, or rolling back the whole game state.

For Not Meant To Be and similar effects, record actual applied effect operations and their reversible portion. Neutralization, severe damage, a completed replacement, information revealed by a search, shuffling and other irreversibilities can prevent or limit reversal according to the specific ruling. Do not simply deserialize a pre-action snapshot.

Preserve action history across rounds as required. Reverse only eligible printed effects, not the fact a Unique event was played. Printed-cost payments and payments within effect text can have different reversal results. A reversal itself can be a separately reversible event; test the complete interaction rather than assuming reversal is always an involution on full state.

## 9. Politics, war, voting and special factions

### 9.1 States and war conflicts

Sources: R1 pp. 24-25, 29-30; R2 war, contested and state entries.

States are explicit relationship objects. Entering war normally terminates incompatible states and their bonuses/penalties. Do not infer war simply because tension reached five; the relevant declaration or effect is still required.

A faction at war may initiate an ordinary Military war conflict without a card or influence cost, consuming its normal conflict allowance. Target an opposing race/faction or a specific location as the rules permit.

- Location target: a win captures it. Ordinary capture suppresses its inherent abilities/text and discards enhancements. Recapture by the appropriate original racial side restores its use, subject to alternate-faction rules. Specific cards can authorize use of foreign captured locations.
- General target: a won, uncontested war conflict causes the defined influence loss and gain. A contested win can still be won for aftermaths without that reward.
- At resolution, apply the specified target-tension increase even when ordinary rewards differ.

Contested status depends on qualifying participants that opposed or attacked, evaluated with the relevant current-membership rules. Automatic opposition without an opposing participant is not necessarily contesting. An attack and a support commitment are different roles even when both are on the initiator's political side.

Represent capture history, original loyalty, original owner, current controller, capture method and suppressed effects. These distinctions matter for Search for a Home, Telepath Colony, Imperialism and recapture.

### 9.2 Babylon 5 votes

Sources: R1 pp. 24, 27-29; R2 voting entries.

The ordinary council has Human, Minbari, Centauri, Narn and Vorlon seats. Unrepresented seats normally abstain but some effects can manipulate them. Rotation or neutralization alone does not prevent a legal ambassador from voting. Home faction leaders do not automatically gain the ordinary council seat.

The Human Babylon 5 ambassador heads the council if present; otherwise the player causing the vote does. The chair calls vote order. Choices are Yes, No or Abstain. A measure normally needs strictly more Yes than No, plus any card-specific requirement.

On a tied ordinary council vote, apply the League's tie-break procedure: eligible Non-Aligned Species Ambassadors controlled by players vote internally; if that vote ties, the League abstains. Do not grant an otherwise unrepresented League seat simply because someone happens to control a species ambassador; reconcile representation requirements with R2's Non-Aligned ruling.

Voting does not create conflict participants. Model a vote as a pending decision state inside the generating effect, including absent seats and chair-selected order.

### 9.3 ISA

Source: R1 p. 34; R3 Tyranny Enthroned erratum; R2 ISA entries and effective ISA cards.

Track whether the ISA exists, founder and membership. ISA-tagged cards require its existence. Formation, joining and special privileges follow their card text.

While it exists, a requested Babylon 5 vote becomes an ISA vote: each member player has one vote; the founder calls the order. Ordinary Babylon 5 vote modifiers do not automatically modify ISA votes.

The published retrieval action permits a player, once per turn, to discard the top draw-deck card and forfeit the turn's Draw Round draws to take an eligible ISA-text card from outside the game, respecting construction limits. Tournament play restricts the source to the applicable reserve. Implement entitlement, payment, draw prohibition, retrieval ownership and the limit audit.

Expel the responsible member and its same-race ISA members when its own declaration, played event/conflict or controlled agenda starts the prohibited war with another member. Being forced into war by someone else's effect is not automatically the same causal case. Track causation rather than scanning only `war === true`.

### 9.4 Alternate factions and civil war

Sources: R1 pp. 28-31; R2 alternate-faction rulings.

Home factions include the published Refa, Clark, Neroon and Na'Far alternatives, subject to their exact legal ambassador versions. Apply the full alternate-faction rules, not only permission to pick the same race.

- Each faction has its own unrest and intra-race tensions; ordinary external racial tensions and states are shared where the rules say so.
- At intra-race tension three or less, and outside civil war, automatic non-aggression prevents the specified Military conflicts and fleet attacks between those factions.
- Race-wide military influence-loss effects can affect each faction of a dual race outside civil war; this does not make every other effect faction-wide.
- Shared states can benefit all factions; some calculations use average faction influence.
- Civil war begins through the appropriate legal war action/effect; reaching the prerequisite tension does not itself run an immediate unasked declaration.
- Entering civil war raises each faction's unrest and places all factions of that race at war with each other.
- During civil war, model the factions as separate political race endpoints for relevant tensions, states and targeting, while retaining printed loyalty and racial Limited constraints.
- Ending civil war uses the published highest-tension targeting rules. End internal wars, reduce unrest, merge tensions with the specified upward rounding and restore/suppress states according to whether they predate or arose during the split.
- If surrender leaves one faction, use the special surviving-faction restoration rules, avoiding duplicate incompatible states.
- A location loyal to the capturing faction's race can count as recaptured even across factions in civil war.

The optional alternate-faction power rule subtracts one power per other same-race faction and requires the published extra same-race margin for Standard Victory. Store it as an explicit profile flag; do not apply it to every match or silently extend its scope to other victory methods.

This subsystem warrants its own tests for split/merge and state history. Do not rewrite it using the later Engine edition's replacement rules.

### 9.5 Psi Corps

Sources: R1 p. 31; R2 Psi Corps and Conspiracy entries.

Psi Corps is a special Human faction, not a replacement for the concept of Human loyalty. Its sponsorship restrictions use Conspiracy marks and counts of controlled non-Psi-Corps race-loyal cards. Neutral/unrestricted cards have relevant exceptions. Reciprocal restrictions affect other factions sponsoring Psi Corps cards, together with normal racial permissions and costs.

These are entry/sponsorship constraints, not a general continuous rule forcing excess cards to be discarded whenever a Conspiracy mark is lost. Preserve printed-card exceptions. A legal extra-racial character may still cost double. A special group still needs permission to bypass its racial restriction.

### 9.6 Drakh

Sources: R1 p. 34; R3 Search for a Home errata; R2 Drakh entries.

A player ordinarily begins with a standard faction, then sponsors its first Drakh Ambassador through the special method. The new ambassador immediately takes the position; the former ambassador remains in the Inner Circle with its special protection. This transition does not erase the faction's original race, Home Faction or Psi Corps designations.

Drakh-specific rules restrict eligible sponsors, entry methods and events. Sponsorable Drakh cards cannot enter through generic alternative-entry effects. A Drakh card controlled by a non-Drakh faction is immediately discarded. Drakh racial loyalty cannot be changed. Do not treat "Drakh" as an ordinary targetable racial entity when its rule forbids that reference.

Losing the Drakh ambassador causes the specified immediate loss; position-changing and asylum interactions are restricted. Drakh win through the Drakh agenda conditions or the appropriate all-opponents-eliminated condition, not the ordinary 20-power route.

Track interchangeable Chaos Tokens on cards. After each Drakh player's ordinary action, including passing, allow the specified movement from any one controlled card to any one controlled Drakh card. This is a post-action choice window, not another ordinary action or an unrestricted redistribution among many sources/destinations.

### 9.7 Crusade expansion

Sources: effective A Crusade setup cards; R2 entries dated 9 November 2000, 4 December 2000, 7 March 2001 and relevant trait rulings; R8 for comparison.

Support the four printed themes: Cure/Crusade, Legacy, Knowledge/Explorer and Profit/Corporate, according to the exact card's eligibility keyword. Preserve boldface traits; a Techno-mage without the Legacy keyword is not automatically a valid Legacy-pile card.

The setup enhancement is introduced alongside the ambassador and does not consume a normal opening-hand slot. It builds a separate randomized face-down pile from eligible cards. The compared printed texts require at least 20 cards in that pile and 70 in the remaining draw deck at that setup point. Validate this after the exact card's extraction sequence and opening-hand rules; see D04 for the counting boundary requiring final catalog confirmation.

Drawing from this pile needs explicit permission, normally rotating its setup enhancement as an action. Do not add an automatic free Crusade draw to every Draw Round. Generic draw/search/shuffle-deck effects operate on the main deck. An empty Crusade pile is not ordinary deck exhaustion.

Do not permit several A Crusade setup enhancements by treating their theme suffixes as entirely unrelated Limited faction enhancements. R2's 4 December 2000 entry explicitly rejects four simultaneously targeting the faction.

A search of a Crusade pile does not carry the ordinary deck's automatic reshuffle rule; apply its own instruction. Do not replace top-card draws with freely choosing a pile card based on an unsourced summary.

### 9.8 Surrender and elimination

Sources: R1 pp. 14, 25, 29 and 34; R2 relevant entries.

Ordinary unconditional surrender is a timed war rule, not simply disconnecting. A legal recipient gains three influence. Where permitted, asylum can introduce a clean copy of the surrendering ambassador as a supporting character in the selected faction, with its original attachments removed and promotion prohibited. Home-faction and Drakh ambassadors have exceptions.

Separate voluntary surrender, deck-exhaustion forfeit, Drakh immediate loss and a player's network disconnection. Define cleanup of an eliminated faction, remaining cards and open conflicts from verified rules/card interactions; do not infer the same cleanup for every cause. Preserve history needed to adjudicate already generated conflicts.

The published last-player Major Victory statement specifically discusses opponents surrendering; Drakh has its own all-eliminated condition. Review general last-player behavior for other elimination causes as an explicit decision before enabling those cases; do not silently treat a timeout as a historical victory rule.

## 10. Power and victory

Sources: R1 pp. 5, 14, 31-32 and 34; R2 victory and Hidden Agenda entries.

Compute power on demand from persistent influence plus/minus applicable effects. Availability and temporary influence do not contribute. Do not clamp calculated power to zero or at least Influence Rating. Effects that count only influence as power have a special restriction where power is already lower than influence.

At the victory checkpoint, evaluate all active factions from the same settled state:

- Standard: at least 20 power and strictly more than every other active opponent, including opponents who cannot themselves win by Standard Victory, while the prospective winner is allowed to score Standard Victory.
- Babylon 5 influence at least 20: the uniquely leading player may score Standard Victory if otherwise eligible, even below 20 power. A tie or an ineligible power leader can leave the game continuing.
- Major by margin: at least 20 power and at least ten more than every opponent.
- Major agenda: satisfy that card's specified victory predicate.
- Modified threshold: use the published reduction interpretation, not merely `power >= 20 - discount`. R1's Steal Babylon 4 example reduces the power needed to beat the current leader as well as the ordinary minimum: with another player at 20 and a reduction of five, 16 can suffice.
- Drakh and other explicitly exceptional cards: use their own permitted methods.

A Major Agenda can remove eligibility for Standard Victory. The Shadow War starts under the published elder-influence trigger and prevents Standard Victory while in progress. Keep a war-state flag with causal transition events: a later influence decrease does not automatically end it. Card-specific temporary elder influence can be excluded from starting it.

Victory checking is mandatory; a player cannot decline a legal Standard win to keep playing for a Major one. If the Major margin is already satisfied, classify it appropriately. Do not implement victory as "first player in initiative order to click claim." Multiple winners are possible with alternate/modified conditions; store a result per winner and the relevant proof.

End-of-turn expiry must not remove bonuses before this check. Immediate card-defined losses or wins use their specified timing rather than this checkpoint.

## 11. Modular rulesets and lobby selection

This is a first-class product requirement. The original published game is one selectable ruleset, not hard-coded application behavior. Later editions must be able to replace meaningful mechanics without forking the renderer or inserting conditionals throughout every card script.

### 11.1 Distinguish four concepts

| Concept | Responsibility | Example |
| --- | --- | --- |
| Ruleset | Coherent rules edition, terminology, precedence and base mechanisms | Original published rules; a separately reviewed Engine edition |
| Format | Card legality, players, construction, reserve and competition policy | Original constructed; a documented tournament format |
| Optional module | Bounded, compatible addition or variation | Published optional alternate-faction power rule |
| Card pool | Which content definitions/sets are available | Published cards through Crusade; a separately reviewed fan expansion |

An expansion can require mechanics without defining a new rules edition. A fan ruleset can reinterpret existing cards without requiring a different visual catalog. Keep these axes separate, then validate allowed combinations.

Initially ship only the verified original ruleset. Display later editions as unavailable until their own sources, implementations and tests are complete. Do not expose a lobby choice that merely changes its label while still applying original rules.

### 11.2 Rules package contract

Each package must declare:

- Stable package ID, semantic version, descriptive title and source provenance.
- Engine API compatibility range and state-schema version.
- Required, optional and conflicting package dependencies.
- Supported formats, faction types, card pools and client capability requirements.
- Named mechanism implementations and any explicit replacements for inherited mechanisms.
- Card-semantics overrides, vocabulary and rule-explanation IDs.
- Rule and card tests that must pass for the package combination.
- Package content hash and a reviewed release status.

Prefer mechanism interfaces over arbitrary event interception. An example contract:

```ts
interface RuleMechanisms {
  deckConstruction: DeckConstructionPolicy;
  setup: SetupProcedure;
  turnSequence: PhaseGraph;
  initiative: InitiativePolicy;
  economy: InfluencePolicy;
  sponsorship: SponsorshipPolicy;
  abilities: AbilityPolicy;
  participation: ParticipationPolicy;
  attacks: AttackPolicy;
  damage: DamagePolicy;
  identity: IdentityPolicy;
  politics: PoliticsPolicy;
  voting: VotingPolicy;
  aftermaths: AftermathPolicy;
  draws: DrawPolicy;
  victories: VictoryPolicy;
  elimination: EliminationPolicy;
  effectTiming: TimingPolicy;
  effectLifetimes: LifetimePolicy;
}

interface ResolvedRules {
  rulesetId: string;
  rulesetVersion: string;
  formatId: string;
  packages: ReadonlyArray<PackageDigest>;
  decisionsHash: string;
  cardSemanticsHash: string;
  phaseGraphHash: string;
  manifestHash: string;
}
```

These are interface sketches, not ready-to-compile library definitions. Concrete policies must expose validation, execution and explanation functions using shared typed state and effect APIs. They must not directly manipulate a canvas, socket or database.

### 11.3 Safe package composition

Resolve dependencies before the match. Each mechanism has a single final owner. A module either contributes an expressly supported extension point or explicitly replaces a named policy from a declared compatible base package.

If two packages replace the same mechanism or assign contradictory card semantics, reject the combination unless a reviewed compatibility package resolves it. Never let JavaScript import order, object spread order or "last plugin wins" decide the game's rules. Detect cyclic dependencies and invalid phase graphs at build/startup.

Keep structural mechanisms different from opt-in numeric configuration. A victory threshold parameter is appropriate where the selected edition permits it; replacing civil-war treatment or the turn sequence requires a policy implementation, not dozens of booleans.

R7 explicitly describes Engine rules as a coherent rewrite. Do not build a default preset by arbitrarily mixing selected Engine changes into the original edition. If offering custom house profiles later, give them a distinct title, a complete resolved manifest and an explicit list of deviations.

### 11.4 Selection flow

The host selects ruleset, format, permitted card pool and compatible optional modules in the canvas lobby. Show players a compact explanation of differences, source references and known limits. Validate each deck against that exact combination.

Changing selection before start invalidates previous deck-validation results and player-ready acknowledgments. All players must acknowledge the resolved match configuration before starting. The server freezes its manifest and records its hash in the first match event.

Once started, the configuration cannot change mid-match. Reconnecting clients receive the frozen manifest. A new deployment must retain support for that version or explicitly refuse to resume until the matching executor is available; it must not reinterpret the match with a newer package.

### 11.5 Save/replay compatibility

Snapshots and replays carry the manifest hash, engine version, schema version and card-semantics version. Keep immutable copies of released rules/content packages. Resume an old match using its original implementation or a reviewed behavior-preserving runtime adapter.

A state-schema migration may change serialization, but it must not quietly change game semantics. Test migration by replaying an existing fixture and comparing meaningful state and recipient projections. Offer an explicit new match for a changed edition rather than mutating a live match.

### 11.6 Canvas integration

The UI consumes a rules-defined phase description, action descriptors, resource descriptors, zone descriptors and choice schemas. It should not assume all rulesets have exactly five rounds, four conflict ability types, the same draw cost, or identical victory methods.

Every descriptor has a stable semantic ID and a localized label. Special modules can register inspector panels, token presentations and choice layouts through a trusted client registry. A rules package cannot send arbitrary code or HTML for the browser to execute.

Both server and client verify capability support before a match starts. Missing a visual panel must not produce a playable-looking match that cannot complete a required choice. Provide a generic canvas list/target/number/order chooser as a fallback for supported schema types.

### 11.7 Verification matrix

Maintain package-combination fixtures, not just individual package tests. Cover original-only, original plus alternate factions, original plus optional power rule, each expansion mechanism, and eventually each separately implemented fan edition. Include negative tests for forbidden combinations and decks valid in one edition but invalid in another.

Acceptance examples:

- Selecting an edition with a different deck minimum changes the validation result without a client release.
- Switching ruleset before start clears ready states and updates rule explanations.
- An original-game saved match still resolves its next conflict identically after a newer edition is installed.
- A package that changes Standard Victory cannot leave the old UI showing an inaccurate claim threshold.
- Two conflicting modifiers packages fail at configuration time with an intelligible explanation.

## 12. Rules-engine architecture

### 12.1 Module boundaries

Suggested repository structure:

```text
apps/client/                 Canvas screens, input, presentation and networking
apps/server/                 Lobby, sessions, match actors, persistence and assets
packages/engine-kernel/      Pure state transitions, effect execution, choices, events
packages/rules-api/          Versioned interfaces and schema contracts
packages/rules-original/     Published-original mechanisms and decisions
packages/rules-variants/     Separately implemented editions, when ready
packages/formats/            Format definitions and compatibility declarations
packages/card-catalog/       Original printings, effective definitions and assets
packages/card-behaviors/     Trusted reviewed effect implementations per ruleset
packages/protocol/          Commands, projections, choice and UI schemas
packages/rules-fixtures/     Source-linked regression cases and saved matches
tools/import/               Catalog conversion and validation
```

The kernel has no browser globals, renderer objects, network calls, database access, system clock, locale-dependent comparisons or uncontrolled random calls. External adapters provide explicit random outcomes, authenticated actors and persistence.

Use a single serialization format and canonical ordering for hashes. Do not depend on object-map iteration or database row ordering to break game ties.

### 12.2 Authoritative state model

At minimum, maintain:

| Aggregate | Required information |
| --- | --- |
| Match | Version, immutable rules manifest, status, turn, phase/substep, initiative, active seats, pending continuation, random-state reference |
| Faction | Player, original race, current designations, ambassador position, Inner Circle ordering, influence accounting, unrest, faction-level effects |
| Card instance | Definition/printing, owner, controller, zone, rotation, neutralization, damage, marks, counters, attachments, entry generation and visibility policy |
| Political state | Directed tensions, active/suppressed relationships, civil-war split/merge history, shared racial endpoints |
| Global forces | Babylon 5/Shadow/Vorlon influence, Shadow War status, ISA existence/founder/membership |
| Conflict | Origin, initiator, declared/initiated status, physical-card link if any, type, targets, sides, commitments, ordering, result and cleanup status |
| Effect | Source instance/generation, controller, recipient(s), duration, causal event, dependency, modifier layer, teardown rule and reversibility |
| Trigger occurrence | Event boundary, eligible effect handlers, decisions already made and per-occurrence reveal limits |
| History | Action opportunities, paid costs, actual effect deltas, conflict results, Unique usage and removed Limited identities |
| Pending choice | Authorized chooser, permitted values, visibility, parent execution frame and expiration/disconnect policy |

Separate `faceDownForSecrecy` from `neutralized`. A damaged character turned over in the physical game is not an unknown hidden card. Opponents retain its known identity even though neutralization is represented with its back.

Keep zone membership authoritative and singular. Rows, attachments and conflicts are relationships; participation does not remove a fleet from its faction zone. A card that leaves and re-enters gets a new entry generation so stale attachments, pending targets and usage records cannot accidentally bind to its new incarnation.

### 12.3 Commands and transactions

A client sends intent, never claimed results. Example:

```ts
type MatchCommand = {
  matchId: string;
  commandId: string;
  expectedVersion: number;
  kind: string;
  args: unknown;
};
```

Derive player identity from the authenticated session; do not trust an `actorId` in the payload. Validate schema, seat, state version, timing, source, target, costs and card restrictions server-side.

Process each match through a single serial executor or transactional lock. Deduplicate `commandId` and return its recorded result for safe retries. Commit events and updated match version atomically, then broadcast projections. A rejected command does not spend influence, rotate a card or leak hidden legality information.

Actions with nested choices suspend as persisted continuations. Do not hold a database transaction open while waiting for a person. Persist the accepted state and exact pending frame, then continue with an authorized `SubmitChoice` command. Choose costs/targets before commitment where rules require them; later choices created by effects remain later choices rather than being moved forward for convenience.

Do not roll back an already paid, legally committed action merely because an optional later effect has no target. Conversely, do not let an unaffordable mandatory cost enter execution and resolve partially. Costs, requirements, effects, replacements and partial resolution must have distinct semantics.

### 12.4 Phase and timing engine

Represent phase/substep flow with typed nodes and explicit continuation transitions. Automatic transitions run until the next genuine decision boundary or terminal state. All required round steps run even if they appear irrelevant; a card can care about the checkpoint.

Maintain separate cursors for ordinary action opportunity, triggered-effect arbitration, votes, aftermath passing and special end-of-Action actions. A player's contingency reveal must not reset the ordinary consecutive-pass state unless the selected rules say that it does.

For simultaneous/competing effects, use the published timing procedure or the reviewed decision entry. Server message-arrival time is not an adjudication rule. Where initiative provides the procedure, present one legal opportunity in that order, including passes, and close it only after its rule-defined completion.

Add execution-step and recursion guards to detect faulty card scripts. If a real legal loop is unresolved by the selected rules, suspend for a documented adjudication rather than inventing a turn cap or randomly ending it. Engine guards are fault detection, not game outcomes.

### 12.5 Legal actions and explanations

Implement both validation and legal-action enumeration through the same policy functions. An action descriptor can expose public source/target requirements and its cost preview, together with a rule explanation ID.

Explain decisions with a derivation, for example:

```text
Promote this character
Character cost: 3
Current Inner Circle size: 2
Promotion discount: 0
Total influence to apply: 5
Sponsor must rotate: yes
Rules: original.promotion, card-specific exceptions if any
```

Descriptions must reflect the player's permitted knowledge. Do not reveal that an opponent has a particular hidden contingency because a legal-action list changes or a rejection names that card. Server-enumerated actions must be projected per recipient, not copied from a privileged all-state calculation.

### 12.6 Effect instruction model

Use a small trusted effect vocabulary with typed data, supplemented by reviewed bespoke code for unusual cards. At minimum:

| Category | Operations |
| --- | --- |
| Economy | Apply, gain, lose, transfer, build, temporary allowance, continuous rating modifier |
| Cards/zones | Sponsor, put/return into play, replace, promote, discard, remove, draw, search, reveal, shuffle, reorder, capture |
| Status | Rotate, ready, neutralize, heal, repair, add normal/severe damage |
| Modifiers | Modify printed/base/current ability, use-as conversion, alternate ability permission, damage prevention/resistance |
| Counters | Grant/purge/transfer marks, add/remove/move typed tokens |
| Conflicts | Initiate, add contribution, participate, cancel, reorder, attach result modifier, transform source card |
| Politics | Change directed tension/unrest, create/end/suppress state, form/join/expel ISA, enter/end civil war |
| Control | Sequential effects, conditional, optional choice, target selection, vote, duration, trigger, replacement, grant permission, explicit prohibition |
| Results | Evaluate victory/defeat predicate, record proof, end match at permitted checkpoint |

Each operation records its source and actual outcome. Distinguish `requiredCost`, `playRequirement`, `effect`, `replacement` and `prohibitionRemoval`; those are not decorative tags.

Never execute JavaScript derived from imported card text. Importing natural language may generate a draft implementation task, but reviewed behavior code and tests are required before enabling the card.

### 12.7 Derived values and dependencies

Influence Rating, power, abilities, permissions and eligibility should be derived from authoritative facts plus active effects. Store physical counters and lasting history, not every calculated total. Cache derivations only with complete dependency invalidation.

Return an explanation tree for every derived value. Modifier descriptors need operation type, affected quantity, evaluation context, layer/stage, source generation, duration, condition, dependency and rounding policy. Dynamic and fixed-at-play modifiers are different: some cards snapshot a value; others continuously follow it.

Do not impose a generic cap on power bonuses because a later fan edition does so. That belongs only to its rules package.

### 12.8 Checkpoint processing

After relevant operations, settle the appropriate consequences: neutralization, detached objects, invalid controller restrictions, dynamic grants and loss conditions. Do not make one universal "discard all invalid-looking cards" sweep; some restrictions are only checked on entry and some are continuous.

Model simultaneous damage as one batch. Apply its damage changes, then settle neutralization and associated leader consequences in the reviewed order. Ensure optional trigger choices are offered at the actual timing boundaries, including during another player's action and between conflicts.

### 12.9 Reversal ledger

For each reversible effect, retain operation IDs, original recipient, magnitude actually applied, direct printed effect versus resulting consequence, irreversibility reasons and whether it has already been reversed. A reversal creates new events referencing those operations; it does not delete old events.

If unrest was capped, reverse the actual authorized change rather than inventing a change that never happened. Apply reversals to current values using the card/ruling policy, not an old total. Keep enough history to validate "since your last chance to act" across the Resolution-to-next-Action boundary.

### 12.10 Randomness

Use server-controlled cryptographic randomness for shuffles and random tie breaks. Persist the random outcomes or a private reproducible random-state mechanism. Never use client-provided order or seed as the sole authority.

Store private random information separately from recipient-visible events. Publishing a seed or full random transcript during a match can reveal the remaining deck. Hash commitments or post-match verification are optional later features, not a prerequisite for the first implementation.

## 13. Canvas client specification

### 13.1 Rendering contract

All visible app-owned surfaces must be drawn in canvas: lobby, rules selection, deck builder, card search, table, dialogs, tooltips, choice controls, chat/log, score panels and inspector. Do not build a DOM card board with canvas used only for a background.

Canvas centralizes layout and hit-testing but still requires browser handling for sizing, keyboard focus, touch, graphics resources and text input. Use a minimal HTML shell. An invisible native input/textarea can provide IME composition, mobile keyboard, selection and clipboard behavior while the field's visible appearance remains canvas-rendered. A semantic accessibility layer can expose equivalent controls without becoming the visible layout system. Browser-owned file dialogs and permission surfaces remain native.

If the project later forbids even invisible DOM controls, record the resulting accessibility and text-input limitations explicitly rather than assuming canvas provides those facilities automatically.

### 13.2 Scene and state separation

Use scenes for loading, main menu, catalog/deck builder, lobby, match and replay. Inside a match, separate board, cards, overlays, inspector and modal layers. Store selected card, camera, drag state and animation state in presentation models; they do not mutate engine state.

Use layout rectangles in logical/CSS pixels. Convert pointer coordinates through canvas bounds and the inverse camera transform, then into local object space. A rotated card's clickable polygon must follow its transform. Keep modal hit regions above the board and prevent click-through.

Use device-pixel-ratio-aware backing dimensions, with a configurable cap to control GPU memory. Resizing/orientation changes recompute layout and transforms. Visual zoom must not change selected rules targets.

### 13.3 Table layout

The table must make the following inspectable without relying solely on tiny printed text:

- Each faction's ambassador, Inner Circle and supporting cards.
- Available/applied/temporary influence, rating, power and unrest as separate quantities.
- Directed tension, states and shared-race/civil-war context.
- Babylon 5, Shadow and Vorlon influence, Shadow War status and ISA membership.
- Active conflicts, initiator, type, targets, sides, live strength and participant roles.
- Own hand, deck counts, public discard, removed zone and permitted Crusade information.
- Rotation, neutralization, normal/severe damage, marks, tokens and attachments.
- Current phase/substep, chooser, action order and public timing context.

For 4-5 players, keep opponents as selectable panels plus a table overview. Provide pan/zoom and a focused faction view rather than shrinking every card until unreadable. Group attachments with their target and offer an expanded attachment list. Use text/icons as well as color for states.

On phones, retain the same game model with a focused panel, horizontally scrollable hand and full-screen card inspector. Touch users must be able to play without hover or precision dragging.

### 13.4 Interaction contract

Support tap/select, inspect, then select an action and targets. Drag-and-drop can be a shortcut but cannot be the only method. Rotation, promotion, support and attacks are semantic actions, not arbitrary card-position changes.

Action targeting should show permitted candidates, cost preview and a concise reason where selection is illegal and the reason is not private. Show support/oppose/attack/lead as distinct options. A multi-side conflict requires choosing a side/faction, not only a green or red drop region.

Provide dedicated canvas choice widgets for:

- Card(s), including minimum/maximum and order constraints.
- Public target, faction/race/species, conflict and side.
- Integer amount, mark/token payment and damage allocation where applicable.
- Ordered list, such as conflict resolution or discard order.
- Yes/no/abstain and chair-selected vote order.
- Optional reveal/decline and triggered-effect ordering.
- Search results with the visibility granted by the effect.

Escape/back cancels only uncommitted UI work. It must not reverse an accepted command or escape a mandatory game decision. Display server acknowledgment separately from a pending animation.

### 13.5 Card inspector and effective text

Display the supplied original artwork, readable effective rules text, marks/abilities, attachments, current derived values and applicable clarifications. Mark an erratum visibly so an old scan cannot mislead the player. Show the selected rules edition and any card-semantics override.

Do not hide gameplay text behind the image resolution. Allow searchable selectable/copyable text through the input/accessibility bridge or an explicit copy control. The visible inspector still uses canvas.

Include a "Why?" inspector for costs, ability totals, power, participation and failed action validation. Explain each source contribution and any resolution-only modifier. Distinguish preview totals from finalized outcomes while choices remain pending.

### 13.6 Input and accessibility

Use Pointer Events for mouse, pen and touch, pointer capture for drags, and cancellation handling when focus or pointer ownership is lost. Use touch-action rules appropriate to the canvas area, while preserving the application's explicit pan/zoom and text-input behavior.

Keyboard navigation must cover every actionable element, with canvas focus indicators, predictable focus order and shortcuts that do not trigger while composing text. Provide an accessibility tree mirroring permitted visible information and concise turn/choice announcements. Hidden opponent information must not exist in accessible labels.

Respect reduced motion. Use large enough touch targets and independent UI scale. Sound and animation cannot be the sole communication of a required decision.

### 13.7 Assets, performance and resilience

Prepare separate thumbnail/table/inspection resolutions from the supplied graphics. Keep authoritative card data independent of those assets. Load the catalog metadata separately from image decoding.

Use visible-region loading and a bounded decoded-image/texture cache. Do not put every full-resolution card into GPU memory or one enormous texture atlas. Measure memory from decoded pixel dimensions rather than compressed file sizes. Batch appropriate draws and cache static text/panels where useful.

Render on state/input changes and during animation; do not run unnecessary full-table redraws while waiting for a player. Animation duration cannot determine rule timing. Background-tab throttling must not lose a match update.

Recover from graphics context loss, resize, orientation changes and asset-load failure by recreating presentation resources from current projected state. A renderer crash/reload must not reset a match. If a GPU backend cannot initialize, either select an implemented fallback renderer or show an accurate support failure; do not assume a Canvas 2D fallback exists automatically inside the chosen renderer.

Use same-origin or correctly configured CORS assets. Test canvas export only if implementing that feature; a tainted canvas can prevent it even when images render normally.

### 13.8 Initial performance acceptance targets

These are targets to measure, not claims about an unbuilt implementation:

| Scenario | Target |
| --- | --- |
| Desktop active table | Smooth interaction near 60 frames/s with the representative large board |
| Lower-powered phone active table | At least 30 frames/s, adjustable resolution and reduced animation |
| Local visual feedback | Immediate selection/hover/drag feedback independent of network round trip |
| Server adjudication | Ordinary commands below 100 ms on the chosen host, excluding network and human decisions |
| Waiting state | Rendering largely idle; no persistent full-scene animation loop needed |
| Long match | Bounded texture/event-view memory; no growth proportional to every inspected image |

Define representative boards from real matches, including heavy attachments, many conflicts and multiple factions. Tune after measurement, rather than optimizing around a guessed maximum card count.

## 14. Multiplayer, persistence and hidden information

### 14.1 Match authority and recovery

The server owns all match state, decisions, draw order and validation. A client may preview a cost using public information, but acceptance and execution remain server-side. Persist after every accepted command and pending-choice transition.

Use a per-match sequence number. Clients apply ordered updates and request a fresh projected snapshot on a gap, stale version or reconnect. Resending an acknowledged command must not perform it again. Multiple browser tabs for one seat cannot independently take two actions from the same state version.

On restart, load the frozen rules package and snapshot, replay later events, recover the pending choice and only then accept new commands. Save points must work inside votes, searches, contingency decisions, aftermath windows and mercenary actions, not only between turns.

### 14.2 Recipient-specific projection

Produce separate views for each player and spectators. Never send the complete privileged state and hide it in rendering code.

| Information | Typical visibility, subject to card-specific changes |
| --- | --- |
| Own hand | Its owner |
| Opponent hand | Count and specifically known cards only |
| Draw order | Server; only an authorized viewer can inspect the allowed subset |
| Contingency face | Placer until reveal or an authorized inspection |
| Face-down declared conflict | Declarer until the reveal step |
| Hidden agenda face | Its authorized owner/controller until revealed |
| Publicly known neutralized card | Its identity stays public; neutralization is not secrecy |
| Discard pile | Public identities and order |
| Search choice | Chooser sees the permitted scope; others receive only authorized disclosures |
| Random state and private event log | Server/private audit store |

Use opaque client references for unknown cards. Rekey references and known-information tracking when shuffling or concealment should break identity tracking. A stable hidden instance ID can leak which known card was drawn or shuffled even if its name is omitted.

Inspect snapshots, events, action lists, error messages, accessibility nodes, logs and replay exports for leaks. The public card catalog and artwork can be downloadable; the secret is which instances/definitions are in a particular private zone and their order.

### 14.3 Choice windows without a hidden-card oracle

Do not send "opponent has a matching contingency" notifications. Private choice prompts and public waiting states must avoid unnecessarily proving whether a hidden response exists. A practical first policy is consistent rule-defined response opportunities and configurable player auto-decline preferences, with server-checked eligibility.

Perfect timing-side-channel elimination is a separate goal; do not claim it merely because card names are filtered. At minimum, no explicit protocol field, legal-target result or spectator event may disclose a hidden response. Any auto-pass optimization must be reviewed for what it reveals.

### 14.4 Disconnections and clocks

Default casual games pause at a disconnected player's required decision and allow reconnection. A host may administratively abandon a game with a distinct result. A competitive clock, timeout forfeits or bot substitutions belong to an explicit format policy acknowledged before play.

Network timeouts do not count as ordinary passes, surrender, a contingency decline or a vote unless the selected policy explicitly defines that behavior. Store timeout decisions as events so recovery and replay agree.

### 14.5 Operational baseline

Use TLS, authenticated seat/session tokens, authorization on every operation, bounded command/asset sizes and rate limits. Room links may join a lobby but must not expose a seated player's private view. Spectators never inherit host privileges.

Serve trusted behavior packages from deployed code, not uploaded executable scripts. Validate imported catalog strings as data, sanitize labels in any browser/native bridges, and reject path traversal in image manifests. Keep match execution independent of downloadable artwork availability.

For a first deployment, one server process with per-match serial executors and PostgreSQL is sufficient as a design. Add distributed ownership only when needed; it requires leases/fencing to prevent two processes adjudicating the same match. Redis and a message broker are not prerequisites.

Back up the database together with the immutable rules/content package manifests needed to resume games. A snapshot without matching card behavior is not a complete backup.

## 15. Card import and executable coverage

### 15.1 Preserve the supplied collection

Import the owner's text and graphics rather than downloading a replacement catalog. Create a read-only raw-import layer and a normalized effective layer. Do not overwrite historical printed text with corrected text: retain both and link them.

Required normalized fields:

```ts
interface CardDefinition {
  id: string;
  printingIds: readonly string[];
  name: string;
  primaryType: string;
  subtypes: readonly string[];
  printedRace: string | null;
  species: readonly string[];
  personalityKey: string | null;
  identityKey: string;
  printedCost: number | null;
  printedAbilities: Readonly<Record<string, number>>;
  printedMarks: Readonly<Record<string, number>>;
  boldTraits: readonly string[];
  identityClass: "limited" | "multiple" | "unique";
  printedText: string;
  effectiveTextByRuleset: Readonly<Record<string, string>>;
  behaviorRefsByRuleset: Readonly<Record<string, string>>;
  clarificationIds: readonly string[];
  imageRefs: readonly string[];
  provenance: readonly SourceReference[];
}
```

Preserve empty ability fields versus actual zero where useful for printed-text comparisons. Extract boldface as structure, not merely asterisks left inside a text blob. Retain race/type box distinctions from prose mentions; an ISA keyword or racial restriction must not be inferred from flavor text.

Reprints can share gameplay identity while using different images and corrected text. A named character upgrade can share personality while retaining its own identity/behavior. Account for misspellings, apostrophes, case variants and known printing errors with an explicit alias table, never fuzzy match at runtime.

### 15.2 Errata overlay pipeline

1. Import raw entries and stable asset mapping.
2. Normalize structure without altering semantics.
3. Resolve printing/reprint/personality identities.
4. Apply reviewed original-game errata in publication order.
5. Apply the selected edition's card-semantics overrides.
6. Link all applicable general and card-specific clarifications.
7. Compile the immutable catalog/behavior manifest.
8. Run validation and tests before making that card legal in an enforced pool.

Make corrections idempotent and verify the expected original substring/hash before applying them. A mismatched patch must stop that card's release rather than corrupting another printing. A gallery image or a third-party database field is a comparison input, not the final authority.

### 15.3 Coverage states

| State | Allowed use |
| --- | --- |
| Imported | Search and inspect the raw card; not enabled for enforced matches |
| Normalized | Structural data/identities validated; still not playable by default |
| Behavior implemented | Executable actions/triggers exist; awaiting validation |
| Rules reviewed | Effective text, clarification mapping and edition applicability reviewed |
| Tested | Positive, negative and interaction tests pass |
| Enabled | Legal in the declared pool/profile after all dependencies are supported |
| Blocked | Known unresolved ruling, missing mechanism or incomplete behavior |

Compute coverage per card and ruleset, not globally. A card implemented under original rules can still need a different behavior under another edition. Disable cards requiring unsupported mechanics even if their own script is short.

The deck builder can browse all imported cards, but an enforced-game deck must show unsupported entries and fail readiness. A separate sandbox may permit them with manual adjudication, clearly marked as a different mode.

### 15.4 Minimum implementation record per card

- Effective text and source/errata version.
- Entry/play method, timing, costs, prerequisites and valid targets.
- Activation, passive, triggered, replacement and optional effects.
- Exact duration, snapshot-versus-dynamic values and teardown.
- Identity, marks, boldface and special restrictions.
- Outcome and reversal behavior where relevant.
- At least one normal-use test, one illegal-use test and tests for each applicable ruling.
- Dependencies on special factions, states, voting, capture, outside-game access or alternate victory.
- Edition-specific differences and compatibility tests.

Do not require a Cartesian product of every card pair. Test reusable mechanisms centrally, then add specific interactions identified by rulings, shared traits or dependency analysis.

## 16. Clarification and errata register

These entries state implementation consequences. Source locators identify where to inspect the full historical ruling. Reconcile duplicates and dates before converting them into immutable release decisions. Whenever implementing or adjudicating a rule from sections 4–10 or a card, check this register and the matching R2/R3 entries for that topic before inventing behavior or asking for a house ruling.

### 16.1 General clarification priorities

| ID | Clarification and required behavior | Evidence locator |
| --- | --- | --- |
| C01 | A printed-cost absence is undefined, not zero; cost-based effects cannot compute it as zero. | R1 p. 32; R3 no-printed-cost clarification |
| C02 | Deck construction allows up to three copies of an identity even for Limited/Unique cards (format permitting). That is separate from in-play identity class: Limited = one copy in play; Multiple = more than one copy may be in play at once (characters/fleets/locations/groups so marked, or other types by default); Unique = Limited plus once-per-game entry. Blanking does not erase Limited/Multiple/Unique. | R1 glossary Limited/Multiple/Unique; §8.1; R2 agendas-as-Multiple / remove-from-game; R4 index |
| C03 | Build influence is a protected rating change, not an ordinary gain that Trivial Gains reverses. | R1 p. 8 and p. 20 |
| C04 | Temporary influence neither contributes power nor raises rating for the build-below-ten prerequisite. | R1 p. 8; R4 building influence |
| C05 | Faction influence has a floor of three; non-player forces can reach zero. | R1 p. 8; R2 Babylon 5 Influence, 5 January/16 July 1999 |
| C06 | Faction influence loss removes spent ordinary influence before available ordinary influence. | R1 p. 8 |
| C07 | A legal sustain has no end-of-turn interruption. A second required rotation can make an otherwise similar boost unsustainable. | R1 p. 11; R2 Heralds of the Grey, 26 January 1999 |
| C08 | Conflict declaration is one opportunity per player, not a repeating pass cycle. | R1 pp. 11-12; R4 Conflict Round |
| C09 | Generated conflict and generator are separate; removing an agenda need not cancel the conflict. | R2 Agenda generated conflicts, 5 January 1999 |
| C10 | End Action immediately after consecutive passes by every active player. | R2 Actions and rounds, 28 August 2000 |
| C11 | Ordinary actions belong to Action Round; triggered rotations and legal reveals can occur elsewhere. | R1 triggered effects; R2 Actions, 28 February 2001 |
| C12 | Some "since last action" permissions span Resolution into the next Action Round. | R2 Since Your Last Action, 9 February 1999 |
| C13 | Conflict contributions stay dynamic through sequential resolution. | R1 p. 13; R4 Resolution Round |
| C14 | Resolve-first conflicts precede ordinary conflicts, using initiative for the relevant priority ties. | R2 must be resolved first, 8 May 2000 |
| C15 | Conflict-only ability doubling does not apply during ordinary attacks earlier in the turn. | R1 p. 13; R4 Double, etc. |
| C16 | An attack target's committed ability matters; conflict type alone is insufficient. | R1 p. 21 and Used As glossary; R3 20 February 2001 |
| C17 | By default support/oppose uses the ability matching the conflict type. Non-standard ability within a conflict is recorded as source/as-ability; attacks use the committed ability (C16). Glossary **Used As** (ability used as another for attack) is a separate rest-of-turn case and is not the same as non-standard participation. | R1 glossary Used As (`rule_books/1. B5r13.md`); R3 20 February 2001; R2 Taralenn II; §7.1 |
| C18 | Leaders participate but are not attackable merely for leading, and did not necessarily "support" for aftermath text. | R1 pp. 14, 21; R2 Aftermaths specifying characters, 26 September 2000 |
| C19 | Automatic support/opposition does not necessarily create a participant or contest a war conflict. | R2 Captain Sinclair, 18 March 2000; Strength in Adversity, 23 November 1999 |
| C20 | Neutralization keeps text, marks and existing participation, but makes abilities zero. | R1 p. 21; R4 healing/neutralized |
| C21 | An undamaged zero-ability card is not automatically neutralized. | R1 p. 21 |
| C22 | No further actions in the turn a card becomes neutralized, even if it is healed/readied. | R1 p. 21 |
| C23 | Removing the last severe damage is not the same action as recovering face up. | R1 p. 22; R4 healing/neutralized |
| C24 | Damage resistance ordinarily applies to attacks, not arbitrary damage effects. | R2 Damage Resistance, 24 March/6 December 1999 |
| C25 | Neutralizing a fleet neutralizes its leader without transferring its excess severe damage. | R1 p. 21 |
| C26 | A hidden Major Agenda does not itself prevent Standard Victory. | R2 Hidden Agendas, 3 April 2000 |
| C27 | Hidden agenda requirements are checked at sponsorship and reveal; ordinary targeting needs explicit hidden-agenda permission. | R2 Hidden Agendas, 29 March 1999/30 March 2000 |
| C28 | Only one copy of a given contingency per trigger; different contingencies can share a trigger. | R1 p. 34; R3; R2 contingency entries, reconciled by scope/date |
| C29 | A contingency needing a Conflict card cannot attach to a cardless generated conflict without permission. | R2 Contingencies, 21 December 1998 |
| C30 | Aftermath outcome usually concerns the initiator, not every player on the successful side. | R1 pp. 13, 18-19 |
| C31 | Immediate aftermath duplicates on one target remain blocked until that conflict's cleanup. | R2 Aftermaths, 17 September 1999 |
| C32 | Participants in a canceled conflict are not ordinary attack targets through that conflict. | R2 Cancelled Conflicts and Participants, 20 February 2000 |
| C33 | A canceled Unique conflict/ reversed Unique event is still used. | R4 Unique; R2 relevant Unique and Not Meant To Be entries |
| C34 | Only explicitly authorized attachments/tokens transfer on replacement. | R1 replacement/glossary; R2 Tokens, 5 June 2000 |
| C35 | Leaving and re-entering clears instance modifications unless explicitly preserved. | R2 Tokens and attached cards, 23 August 1999; Non-Aligned Aide, 11 January 2000 |
| C36 | A "when sponsored" result can persist independently of later blanking/removal of the card. | R2 When sponsored, 12 April 1999 |
| C37 | A pictured mark is different from a current purgable mark. | R2 Pictures A Mark, 15 March 1999 |
| C38 | Incompatible mark-source sponsorship and an unsuccessful event mark grant have different legality. | R2 Contact With Shadows/Vorlons, 13 April 1999 |
| C39 | Ordinary deck search/inspection reshuffles unless exempted; discard/Crusade searches use their separate rules. | R1 p. 34; R2 Crusade Piles, 7 March 2001 |
| C40 | Empty main deck does not reshuffle automatically; required draw failure can cost an Inner Circle character or end play. | R1 p. 14; R4 Draw Round |
| C41 | Babylon 5 at 20 influence does not always end a match; a tie or ineligible leader can prevent victory. | R1 p. 5; R2 Cannot Run Out of Time, 3 May 2000 |
| C42 | Victory is mandatory and can have multiple winners under explicit alternate conditions. | R4 Turn Overview/Victory; R1 pp. 31-32 |
| C43 | Threshold reduction can remove the ordinary need to be the highest-power player. | R1 pp. 31-32; R2 Steal Babylon 4 |
| C44 | Shadow War does not end merely because elder influence drops below 20. | R2 Shadow War, 9 December 1999 |
| C45 | Generic deck effects cannot manipulate the Crusade pile. | R2 A Crusade, 9 November 2000; R3 14 November 2000 |
| C46 | Legacy/Techno-mage association alone does not establish the required boldface pile trait. | R2 Techno-mages, 23 December 2000 |
| C47 | Negative power can be real; do not convert every count-as-power rule into a nonnegative bonus. | R1 p. 31; R2 Agendas, 1 February 1999 |
| C48 | Rounding fractions upward differs from counting completed groups; explicit card rounding overrides the default. | R2 rounding, 17 February 2000; grouping/Independent Support/Spread Unrest entries |
| C49 | Some conflicts select a target when initiated. A conflict targeting you includes any conflict targeting you (the player), your race, your faction, or any card(s) in your faction (R1 You/Your), whether you or another player initiated it. Conflicts without target text have no target. | R1 glossary You or Your (`rule_books/1. B5r13.md`); §3 Conflict target; §5.2; §7.1 |
| C50 | Tension is a directed 1–5 level between factions (how each regards the other). Unrest is a separate per-faction 1–5 value. States such as war are separate and are not implied by tension alone. | R1 politics; §3 Tension/Unrest; §4.3 |

### 16.2 Published card errata to seed the import audit

Use these as semantic patch requirements, not as the complete list of all errata. Original versus Deluxe printings and additional R2 card rulings also need review.

| Card | Implementation consequence | Source |
| --- | --- | --- |
| Consultants | Permitted stored characters are Limited and non-Unique; its timing ends at Resolution Round rather than generic end of turn. Do not call its special deployment ordinary sponsorship. | R1 p. 32; R3; R2 Consultants |
| Day of the Dead | Return the eligible character to play; do not use a generic placement operation that bypasses entry rules. | R1 p. 32; R3 |
| Dust | Target must be a controlled character. | R1 p. 32; R3 |
| Tualakh Vit'lokh | Entry trigger is put into play, and its other printed abilities become zero. | R1 p. 32; R3 |
| Sheridan Reborn | The corrected ability requires rotation. | R1 p. 32; R3 |
| Carrier Group | The relevant fleet must participate in the same conflict. | R1 p. 32; R3 |
| Non-Aligned Aide | Its payment changes printed Diplomacy, not an ordinary temporary modifier. | R1 p. 32; R3 |
| Non-Aligned Agent | Its payment changes printed Intrigue. R5's Diplomacy wording is a conflicting transcription. | R1 p. 32; R3 |
| Non-Aligned Captain | Its payment changes printed Leadership. | R1 p. 32; R3 |
| Wastelands | Bonus damage is based on the attacking character's Conspiracy marks and applies to controlled characters. | R1 p. 32; R3 |
| Destined to Be | Choose conflict type and won/lost; eligible aftermaths must match those selected conditions while retaining their other requirements. It does not simply reclassify the whole conflict for everyone. | R3, 14 November 2000 |
| Lavindra | Rotation grants the specified resistance to Imperial Telepaths and Centauri Emperors in play. | R3, 14 November 2000 |
| Oqmrritkz | Sponsorship-related damage allowance uses current Military and the corrected amount rule. | R3, 14 November 2000 |
| Search for a Home | Use printed Homeworld Military; preserve the specified captured-location allowance beyond agenda loss; implement the complete special victory predicate. | R3, 14 June/14 November 2000 |
| Thenta Makur | The continuous Strife grant affects Narn characters, not every Narn card type. | R3, 14 November 2000 |
| Martyr | Self-targeting aftermath; eligible Inner Circle discards determine Doom-to-Destiny conversion. Ambassador protection still matters. | R3, 20 February 2001 |
| Tyranny Enthroned | Other ISA members are restricted; its controller can still rotate their own fleets. | R3, 20 February 2001 |
| Not Meant To Be | Implement the corrected event-reversal scope and actual influence-paid calculation, with irreversibility and history rules. | R4 card entry; reconcile each dated R2 entry |

### 16.3 Explicit decisions and unresolved items

| Decision | Evidence and current disposition | Release requirement |
| --- | --- | --- |
| D01: ability modifier layers | R2's 13 January 1999 generic multiply-before-add wording, R1's later chronological/simultaneous distinction, and R4's staged examples cannot safely be collapsed. Use staged, contextual modifiers; R1's conflict-resolution procedure supports doubling the current modified contribution at resolution. | Add fixtures for printed changes, continuous changes, damage, attack modifiers and resolution-only doubling. Record a reviewed decision for any remaining incompatible combination rather than claiming one formula settles all cards. |
| D02: no-target aftermath scope | R1's glossary/global language and R2's 7 November 2000 default-faction ruling differ in breadth. Specific affected targets still matter. | Apply the later applicable ruling with card-specific targeting descriptors. Audit each enabled aftermath lacking explicit target syntax. |
| D03: Non-Aligned Agent | R1/R3 agree on Intrigue; R5's corrected-image page says Diplomacy. | Choose Intrigue for original rules and retain the discrepancy record. |
| D04: Crusade setup count boundary | Printed setup comparison establishes 20 in pile and 70 remaining deck; sequencing relative to selected opening cards must match the effective setup card and format. | Verify the owner's effective text/printing and a historical setup example; document precisely which zones count at the check. Until then, a Crusade-enabled profile is not ready for release. |
| D05: last survivor and elimination cleanup | Published surrender and Drakh loss cases are specific; generic elimination and outstanding-conflict cleanup are not safely interchangeable. | Add cause-specific elimination policies and sourced fixtures before enabling affected cards/formats. |
| D06: tied mercenary bids | Highest bidder is specified; a universal tie procedure was not established by the inspected passages. | Find the applicable official/card ruling or expose a clearly named house-policy format. Do not silently choose initiative or first bidder. |
| D07: tournament profile | R1 describes optional tournament precedence but is not a complete final tournament packet. | Obtain and version the actual tournament rules before labeling a preset faithful tournament rules. |
| D08: proposed versus published errata | The archive separately links proposed errata and unofficial rewrites. | Exclude them from original rules; release only in a separately documented edition if requested. |

Open items are narrow release gates for affected mechanics, not a reason to stop implementing the verified core. They must remain visible in coverage tooling and cannot be bypassed by an "all cards imported" claim.

## 17. Validation and acceptance suite

Tests must execute the selected rules package through the same command/effect API used by the server. Fixtures identify source, profile, starting state, command sequence, required choices, expected events, final state and each player's projected view.

### 17.1 Mandatory rules fixtures

| Test ID | Scenario | Required result |
| --- | --- | --- |
| SET01 | Submit 44 versus 45 cards under original constructed. | Reject 44; accept 45 if otherwise legal. |
| SET02 | Include three Limited or Unique copies; attempt illegal concurrent/repeated entry. | Construction and play restrictions are checked independently. |
| SET03 | Choose two non-ambassador opening cards of the same primary type. | Reject under standard original setup, unless a specific exception applies. |
| SET04 | Non-Aligned setup. | One ambassador in play, extra species ambassador in hand, unrest two. |
| SET05 | Start first turn. | Calculate initiative and enter Conflict Round without duplicating Ready triggers. |
| ECO01 | Rating four, apply three influence. | Rating/power stay four; ordinary availability becomes one. |
| ECO02 | Rating four, three already applied, then gain one. | Rating becomes five; new point is immediately available. |
| ECO03 | Rating five, four applied, lose two. | Rating becomes three; loss consumes applied influence before available. |
| ECO04 | Rating three and an attempted one-point transfer. | No illegal transfer below the donor floor. |
| ECO05 | Non-player force loses influence below three. | It can reach zero, not negative. |
| ECO06 | Build at nine versus ten rating, with temporary influence present. | Legal at nine if payable; prohibited at ten regardless of allowance. |
| ECO07 | Reverse a normal gain versus attempt to reverse protected building. | Correctly distinguish the two sources. |
| ACT01 | A passes, B acts, A later acts. | A's first pass does not permanently remove its opportunity. |
| ACT02 | B passes then A passes with only A/B active. | End immediately; no extra B action to finish a cycle. |
| ACT03 | Each player declines conflict declaration once. | Conflict Round closes without a repeated declaration loop. |
| ACT04 | Sponsorship discounted to zero. | Still requires eligible sponsor rotation unless separately waived. |
| ACT05 | New ordinary supporting character enters ready. | Can act that turn. |
| ACT06 | Promote cost-three character with two existing Inner Circle members. | Pay five absent applicable promotion modifiers. |
| ACT07 | Sponsor-only discount applied to promotion preview. | It does not reduce promotion cost. |
| ACT08 | Ready but neutralized card attempts sponsorship/promotion/ordinary support. | Reject; only relevant healing/specific exceptions apply. |
| CON01 | Equal support and opposition. | Initiator loses. |
| CON02 | Win but miss the larger reward margin. | Won aftermath eligibility remains distinct from reward failure. |
| CON03 | Earlier conflict/aftermath changes a later participant's ability. | Recalculate the later conflict. |
| CON04 | Remove the agenda that generated a conflict. | Generated conflict remains unless specifically canceled. |
| CON05 | Multi-side conflict with third-party support. | Separate side totals; no invented opposition side. |
| CON06 | Cancel a current conflict. | No normal resolution/aftermath window; its membership does not authorize ordinary attacks. |
| CON07 | Resolve-first modifier on later-initiated conflict. | Correct priority tier before ordinary initiative ordering. |
| CON08 | Ready a committed participant with a card effect. | Do not erase its existing contribution automatically. |
| COM01 | Two undamaged equal-ability attackers exchange damage. | Simultaneous calculation; no initiative-based first damage advantage. |
| COM02 | Add one Strife mark. | Add the applicable two outgoing damage without increasing the ability itself. |
| COM03 | Attack a leader that only led a participating fleet. | Reject ordinary attack through that role. |
| COM04 | Attack with zero applicable ability. | Reject ordinary attack. |
| COM05 | Direct damage effect against damage resistance. | Ordinary attack resistance does not prevent it. |
| COM06 | Ability becomes zero with no damage. | No automatic neutralization. |
| COM07 | Damage five against greatest applicable ability four. | Neutralized with one severe damage under ordinary rules. |
| COM08 | Ordinary damage applied to already neutralized card. | Do not convert it into extra severe damage. |
| COM09 | Neutralize, heal and ready a card in one turn. | Same-turn further-action restriction remains. |
| COM10 | Heal last severe token, then try to recover in the same rotation. | Must use the proper later recovery opportunity. |
| COM11 | Neutralize a led fleet. | Also neutralize its leader without assigning fleet excess severe damage. |
| COM12 | Greatest pre-damage ability six, accumulated normal damage three. | Current greatest ability is three; card remains unneutralized. Do not subtract damage twice. |
| MOD01 | Generic ability bonus on a zero-Psi mundane. | Does not create Psi without explicit permission. |
| MOD02 | Intrigue-as-Diplomacy participation followed by Diplomacy boost. | Contribution follows its source ability; attack uses the permitted effective interaction ability. |
| MOD03 | Leadership used directly in an Intrigue conflict. | Attack targeting uses the committed ability rather than inferred conflict type. |
| MOD04 | Resolution-only doubling; attack before resolution. | Attack does not inherit the resolution-only bonus. |
| MOD05 | Printed ability four, ongoing plus two, damage one, resolution-only doubling. | Under the contextual R1 resolution interpretation, contribution is ten; retain separate fixtures for other modifier contexts under D01. |
| MOD06 | Legal leadership sustain across a turn boundary. | No temporary gap that neutralizes the fleet. |
| MOD07 | One-fifth of eleven versus one for every five of eleven. | Respect fraction rounding versus completed groups. |
| ID01 | Missing printed-cost bubble versus printed zero. | Distinct cost-query behavior. |
| ID02 | Replacement removes a Limited personality. | Enforce its future-entry restriction and explicit exceptions. |
| ID03 | Re-enter a normally discarded card. | New entry generation, cleared modifications unless preserved. |
| ID04 | Replace a character without attachment-transfer permission. | Do not copy attachments/tokens/marks indiscriminately. |
| ID05 | Two same-name fleets with different allowed racial identities. | Enforce the proper identity scope. |
| ID06 | Attempt to discard/demote ambassador. | Reject unless the exact special rule authorizes another transition. |
| HID01 | Hidden Major Agenda in play at victory check. | Does not by itself block Standard Victory. |
| HID02 | Hidden agenda valid on sponsorship but invalid at reveal. | Apply the proper failed-reveal/discard behavior. |
| HID03 | Same contingency twice for one occurrence, then a new occurrence. | One copy per occurrence; second event is independently eligible. |
| HID04 | Two different contingencies triggered together. | Offer each permitted reveal using proper arbitration. |
| AFT01 | Non-initiator helped a won conflict; wants a non-Participant Won aftermath. | Reject unless specifically authorized. |
| AFT02 | Leader is participant but did not support. | Distinguish those aftermath filters. |
| AFT03 | Two identical immediate aftermaths on one target in one conflict. | Second blocked until that conflict's cleanup. |
| AFT04 | Destined to Be selects Lost Diplomacy on Military conflict. | Only matching selected conditions and other actual requirements pass. |
| MRK01 | Faction has Vorlon marks and tries incompatible sponsorship. | Reject the illegal source sponsorship. |
| MRK02 | Attempt mark grant from an event in an incompatible faction. | Fail the relevant grant without blindly treating it like sponsorship. |
| MRK03 | Purge a mark, then remove its ongoing granting source. | Apply the game's mark teardown rule; do not protect an unrelated mark by source identity. |
| POL01 | Modify tension one way. | Reverse direction stays unchanged. |
| POL02 | War begins while free trade is active. | Cancel incompatible state and its applicable benefits. |
| POL03 | Won war conflict with automatic opposition but no opposing/attacking participant. | Determine uncontested status from participants, not total opposition alone. |
| POL04 | Capture and recapture a location. | Correct controller, suppression, discarded enhancements and restoration. |
| VOT01 | Rotated/neutralized ordinary ambassador votes. | Ordinary status does not remove the vote. |
| VOT02 | Ordinary vote tied; valid League representation. | Run internal species vote and tie-break correctly. |
| VOT03 | ISA exists when a Babylon 5 vote is requested. | Run ISA vote; ordinary council-only modifiers do not carry over. |
| VOT04 | ISA member forced into war by another player's effect. | Evaluate causal expulsion rules; do not automatically expel on war state alone. |
| ALT01 | Same-race factions at low tension outside civil war. | Enforce automatic non-aggression. |
| ALT02 | Civil war split, external tensions change, reunification. | Correct copied endpoints, directed changes, upward-rounded merge and state restoration. |
| PSI01 | Conspiracy count permits one more restricted sponsorship, then mark is lost. | Entry restriction works; existing cards are not generically discarded. |
| DRK01 | Sponsor first Drakh Ambassador. | Correct position transition, former ambassador retention and original-race preservation. |
| DRK02 | Try alternative entry of a sponsorable Drakh card. | Reject prohibited entry method. |
| DRK03 | Drakh pass action. | Offer permitted one-source/one-destination Chaos movement without reopening ordinary action opportunity. |
| CRU01 | Generic draw/search/shuffle while a Crusade pile exists. | Use main deck; no implicit Crusade access. |
| CRU02 | Techno-mage lacks required Legacy boldface. | Cannot infer pile eligibility from theme. |
| CRU03 | Empty Crusade pile. | No ordinary main-deck exhaustion penalty. |
| REV01 | Reverse damage event after its damage caused neutralization. | Follow specific reversal ruling; do not automatically restore the whole prior state. |
| REV02 | Reverse a Unique event. | Unique usage stays consumed. |
| REV03 | Event includes irreversible information/shuffle operation. | Apply the card's reversibility gate; no fabricated undo of revealed knowledge. |
| REV04 | Reversal affects an event since previous Resolution. | Use correct opportunity-based history window. |
| END01 | Temporary power bonus ends after victory check. | Bonus counts at the check. |
| END02 | Babylon 5 at twenty; tied power leaders. | Do not automatically declare a winner. |
| END03 | Highest power player ineligible for Standard; another has twenty. | Do not award the lower player an ordinary Standard win merely for reaching twenty. |
| END04 | Shadow influence falls after Shadow War starts. | War remains active until specifically ended. |
| END05 | Steal Babylon 4 example: opponent twenty, reduction five, owner sixteen. | Permit the documented reduced-threshold result; evaluate simultaneous winners. |
| END06 | Player could take Standard Victory but prefers to wait. | Required victory checkpoint cannot be skipped. |
| END07 | Required main-deck draw fails with only ambassador in Inner Circle. | Apply the proper forfeit, without discarding ambassador. |

### 17.2 Multiplayer and modularity acceptance

- Replaying an accepted command ID does not pay costs or draw twice.
- A stale command cannot mutate state after another tab has acted.
- Save/restart while choosing an aftermath target, search result or vote; resume exactly that decision.
- Two clients issuing commands together cannot both act outside legal initiative order.
- Every recipient's snapshot/event stream omits unauthorized card identities, draw order and random seeds.
- A neutralized known card retains its public identity without exposing a genuinely hidden card.
- An opponent cannot probe a hidden card by submitting candidate instance IDs or reading validation details.
- Rule-profile changes before start invalidate decks and player readiness.
- A format or module with a conflicting mechanism fails composition before the lobby can start.
- Old saves replay with their original package and card-semantics versions.
- A card's original-game behavior does not leak into a different edition's override accidentally.
- Asset changes alone do not alter match outcome or break rule replay.

### 17.3 Engine invariants and randomized tests

Use property-based/random legal-sequence tests around these invariants:

- A card has exactly one authoritative zone and one owner.
- No stale entry generation receives a new effect or retains an invalid attachment.
- Influence availability and applied amounts reconcile with rating and temporary pools.
- No faction rating below its floor, no non-player influence below zero, and no tension/unrest outside bounds.
- An accepted ordinary action is attributed to exactly one legal opportunity.
- Live conflicts have valid origin data, sides and commitment references.
- No neutralized card contributes nonzero ordinary ability.
- Replay reaches the same authoritative state and projected views as live execution.
- Switching presentation zoom, frame rate or animation options cannot affect adjudication.
- Rule-package selection is constant throughout a started match.

When a random sequence fails, retain its seed/outcomes privately and shrink it to a minimal deterministic regression fixture. A large passing random run does not replace card-specific ruling tests.

### 17.4 Canvas/browser tests

Verify supported desktop Chromium, Firefox and Safari, plus Android Chrome and iOS Safari. Test actual target versions/devices during implementation rather than asserting blanket browser support from the choice of canvas.

Cover device-pixel ratios, browser zoom, portrait/landscape changes, a resized window, touch cancellation, dragging outside the canvas, mobile keyboard opening, IME composition, keyboard-only play, long localized labels, missing images, renderer recreation and reconnect during animation.

Hit-test fixtures must identify the correct transformed card at several zoom levels. Automated tests should use stable semantic action IDs in the presentation model and accessibility bridge; avoid verifying the game exclusively by brittle screenshot coordinates. Visual checks still verify readable text, modal clipping, attachments and the absence of overlapping controls.

## 18. Automatic rules handling and future computer players

### 18.1 Product interaction principle

The game handles legality, arithmetic, bookkeeping, timing and consequences. The player supplies strategic decisions. A normal player must never need to manually calculate a sponsorship cost, type in damage, rotate a card as bookkeeping, advance an obscure internal substep, count mark requirements or remember an obligatory trigger.

Automation is not permission to make optional strategic decisions silently. A single legal target can still be undesirable if the effect is optional. Conversely, mandatory deterministic consequences should not generate confirmation dialogs merely to recite the rules.

### 18.2 Guided action flow

When selecting a card, show its currently available semantic actions in priority order, with a concise explanation and full details available on inspection. The client can distinguish "cannot act now," "can act using one of these permissions," and "could act if an explicit prerequisite is met." Avoid a large generic right-click menu of every possible game operation.

For each action:

1. Show the expected cost and consequences from the server's permitted preview.
2. Highlight legal targets and required zones directly on the canvas.
3. Ask only for choices not already determined by the selected action and prior selections.
4. Show a compact final summary when the decision is costly, irreversible or easy to mis-target.
5. Submit one semantic command; resolve rotations, payments, effects, triggers and cleanup automatically.

Examples:

| Player intent | Assisted interaction | Automatic handling |
| --- | --- | --- |
| Play a character from hand | Select card, choose Sponsor, select an eligible sponsor when strategically relevant | Racial cost, scoped discounts, mark requirements, payment, rotation, entry and triggers |
| Support a conflict | Select character/fleet, select conflict and side | Allowed ability/conversion choices, restrictions, rotation, contribution and participant registration |
| Attack a participant | Select attacker and valid target; inspect damage preview | Relevant attack ability, simultaneous damage, resistance, marks, neutralization and aftermath role history |
| Promote a character | Select Promote and a sponsor if a choice matters | Inner Circle size, promotion-specific cost, payment and row change |
| Resolve a conflict | No manual calculate/resolve operation required | Current totals, win/margin, mandatory effects, legal trigger choices and aftermath window |
| Heal or repair | Select action; choose repair amount only where relevant | Allowed recovery step, influence cost, damage removal and same-turn restrictions |
| Use a contingency | Receive a private optional reveal prompt at the legal occurrence | Trigger eligibility, per-occurrence duplicate rule, effect and discard timing |
| Check victory | No claim calculation needed | All simultaneous predicates, eligibility and result classification |

Do not auto-select a sponsor merely because several have equivalent costs: preserving a particular character's readiness can matter. Allow the player to set a preferred default, with a visible easy override. Likewise, which mark to purge, which influence allowance to spend, what to discard and whether to reveal an optional card can be meaningful choices.

A rules-defined choice with exactly one mandatory legal option can auto-resolve. Optional effects, choices with information costs, and choices that can be declined retain their decision point. Record auto-resolved choices in the match history so replay is exact.

### 18.3 Reduce prompt fatigue without skipping legal opportunities

Provide player preferences for optional confirmations, animation speed, eligible auto-pass conditions and private response reminders. Preferences operate through the same timing/choice API and can be suspended for a turn or a specific window.

Never auto-pass a strategically relevant option solely because a heuristic thinks it is weak. Do not expose to other seats why a private choice was offered or skipped. Support an explicit "hold at next response opportunity" control to let an experienced player interrupt their own auto-pass policy.

Use a choice queue with clear context: what caused the choice, who chooses, what is optional and what happens if declined. Multiple pending mandatory effects should resolve automatically until a real player decision is reached. The UI should not ask the player to acknowledge each token movement.

A tutorial/help layer can explain a choice, but enforcement is always active. Turning off tutorial explanations must not turn off rules validation.

### 18.4 Preview accuracy

Distinguish deterministic known outcomes, conditional outcomes and information-dependent uncertainty. A preview must not promise an attack outcome that a still-legal hidden contingency can change, or leak that such a contingency actually exists.

Show quantities as a current-state forecast with a neutral note that effects may alter the result where appropriate. After execution, show the actual derivation. Every preview is revalidated on submission against the current match version.

### 18.5 Player-controller abstraction

Represent a seat independently of how its decisions are produced:

```ts
type SeatController =
  | { kind: "human"; sessionBindingId: string }
  | { kind: "computer"; agentType: string; agentVersion: string; configId: string };

interface DecisionAgent {
  decide(input: {
    observation: SeatObservation;
    decision: LegalDecisionDescription;
    rememberedEvents: readonly SeatVisibleEvent[];
    budget: DecisionBudget;
  }): Promise<AgentDecision>;
}
```

The controller receives the same seat-specific observation and decision descriptions that support the human UI. It returns a command or choice through the authoritative validator. It cannot directly mutate match state, bypass phase order or call internal effect functions.

Human and computer controllers must cover ordinary actions, setup, declarations, hidden agendas, optional reveals, aftermaths, votes, orders, bids and all nested card choices. A bot that can only choose an ordinary action will deadlock on the first required search or vote.

Treat the interface as an eventual integration point now; the first release does not need to ship a computer opponent. Avoid hard-coded logic such as "every seat must have an open WebSocket" or "all pending decisions are answered by a browser."

### 18.6 Information boundary and execution budget

Do not pass privileged `MatchState`, future deck order, opponents' hands, unrevealed card identities or server random state to a bot. Give it the same authorized visible history and legitimate memory a human could retain, including cards previously revealed, according to the rules' knowledge model.

Use a worker/process or similarly controlled adapter boundary so it cannot casually read hidden engine state. Search/simulation runs use information-set samples consistent with its observations, not the actual secret state supplied behind an abstraction.

The bot receives a legal-action/choice schema, which can be hierarchical for large combinations. It does not need the engine to enumerate every possible deck or target permutation into a huge list. A rules explanation/feature API can provide public/seat-visible evaluation data for move scoring.

Give each decision a time/step budget and record the accepted result. Bot randomness is separate from match shuffle randomness. Scheduling delays must not block the serial match executor or change turn order. Retried agent requests use a decision/version ID and cannot submit twice after the decision is already resolved.

A timeout fallback must itself be legal and rules-aware: pass only where passing is legal, decline only optional effects, and use a specified legal selection for mandatory choices. An agent fault without a safe documented fallback pauses or fails the seat according to the chosen format; it does not trigger an arbitrary surrender.

### 18.7 Incremental opponent development

| Stage | Capability | Purpose |
| --- | --- | --- |
| Test controller | Deterministic scripted choices and legal random actions | Exercise every decision type, detect deadlocks and run regression games |
| Basic computer player | Heuristic economy, recruitment, participation, attack and victory evaluation using curated decks | Provide a legal, understandable first opponent |
| Tactical player | Bounded search with sampled unknowns and accurate rule simulation | Improve tactical play without privileged knowledge |
| Multiplayer political player | Assess coalitions, support, threats, voting, bids and nonbinding proposals | Address the game's multiplayer character rather than optimizing only two-player damage |

Difficulty can vary search budget, policy sophistication, curated deck strength and optional human-friendly assistance. Do not implement difficulty by revealing more hidden information to the computer unless offering an explicitly disclosed separate cheating variant.

Ruleset compatibility must be declared per agent. A bot trained or tuned for original rules cannot automatically claim support for a different victory or setup policy. The shared legal interface guarantees legality, not strategic competence.

### 18.8 Controller persistence and takeover

Store agent type/version/configuration, visible memory needed to continue, and pending decision identity in a recoverable controller record. Do not store hidden match internals as bot memory. Replay can use the recorded decisions without rerunning the AI.

The lobby should eventually permit human or computer seat assignment. Mid-match human/computer replacement is a separately authorized feature, with explicit handling of the private information already seen. Do not automatically replace a disconnected human with a bot in casual play.

### 18.9 Additional acceptance cases

- A new player completes a test match without manually rotating cards, editing counters or reading a ruling to perform a legal action.
- All mandatory automatic consequences occur even if the player disables animations and tutorial text.
- A sponsorship with several strategically different sponsors retains an explicit choice.
- A mandatory single-option choice auto-resolves; an optional single-target effect remains declinable.
- Selecting an attacker highlights only authorized target/ability combinations without disclosing hidden defenses.
- A scripted controller completes setup, a vote, a search, a contingency choice, aftermath play and victory without a browser.
- A computer controller cannot inspect privileged opponent state and its accepted commands pass the same validator as human commands.
- A bot restart resumes the same pending decision and cannot execute an already acknowledged action twice.
- A controller that exceeds its budget cannot stall all other matches on the server.
- Replaying recorded bot decisions does not require the AI service or reproduce its search process.

## 19. Delivery sequence and completion gates

### Phase 0: freeze the original rules corpus

- Index R1/R2/R3 and record the exact source versions.
- Create the rule-decision registry, including D01-D08.
- Define rules-package, format, projection and choice contracts before implementing cards.
- Import a small sample of each card type and confirm raw/effective/printing identity mapping.

Exit: original rules profile is explicit, unresolved issues have narrow impact scopes, and imported cards cannot be mistaken for implemented cards.

### Phase 1: headless playable core

- Implement setup, initiative, all rounds, influence, basic sponsorship/promotion and ordinary conflict resolution.
- Add participation, attacks, damage, healing, repair, aftermaths and victory.
- Use synthetic fixtures and a few verified card behaviors, with no renderer dependency.
- Demonstrate complete deterministic matches through the command API.

Exit: repeated legal matches terminate correctly, serialize/replay correctly and reject illegal actions.

### Phase 2: first complete canvas match

- Build canvas lobby, table, inspector, action targeting and all required choice widgets.
- Add two fully tested decks and private multiplayer rooms.
- Implement recipient projections, persistence and reconnect before wider playtesting.

Exit: two people finish a match with no database editing, console commands or manual rule bypasses. Every card in the supplied decks is actually supported.

### Phase 3: published faction and political systems

- Add the ordinary races and League; implement council votes, states, war and capture.
- Add Home Factions/civil war, Psi Corps, Drakh and ISA in independently tested modules.
- Resolve narrow release gates before enabling the affected pools.

Exit: representative multi-player matches exercise political systems and special victory paths without manual adjudication.

### Phase 4: full published catalog

- Work through all supplied cards using the coverage report and indexed R2 rulings.
- Reconcile Deluxe/earlier printings and every applicable erratum.
- Add Crusade mechanics after its setup and identity fixtures are settled.
- Audit uncommon entry methods, reversal, cancellation, control, outside-game access and replacement chains.

Exit: every enabled card is implemented/reviewed/tested; no imported-only entries are allowed into an enforced match. Any still-blocked card is listed honestly and prevents the product claiming full published-pool support.

### Phase 5: selectable additional rulesets

- Research each requested edition as its own coherent source corpus.
- Implement changed policy modules and card-semantics overlays without forking the canvas client.
- Validate compatibility and historical save/replay behavior.
- Expose the new preset only when its coverage and client capabilities are complete.

Exit: players can select genuinely different tested rulesets in the lobby; the selected edition controls setup, adjudication and explanations throughout the match.

### Phase 6: product polish

- Complete deck builder import/export, saved deck compatibility labels and card/clarification search.
- Improve phone layouts, accessibility, large-table performance and crash recovery.
- Add public/private replay export with explicit visibility policy.
- Consider tutorial scenarios, matchmaking or bots only after rules coverage is stable.

An AI opponent is not a prerequisite for multiplayer completion. It needs a separate decision-making layer using only its authorized view and the same legal command API.

## 20. Final definition of done

A release is functional for a declared ruleset/card pool when:

1. Every mandatory rule system that pool needs is implemented and source-linked.
2. All enabled cards have effective definitions, executable behavior, applicable rulings and passing tests.
3. Players complete every required choice through canvas, including unusual nested decisions.
4. The server rejects illegal actions and never trusts client-calculated results.
5. Private hands, contingencies, deck order and searches remain private in actual network payloads.
6. Save, reconnect and restart recovery work inside every supported decision window.
7. Initiative, action order, conflict resolution and victory behave independently of network arrival and animation speed.
8. Ruleset/format/module selection is validated in the lobby and frozen into the match.
9. Replays and old matches retain the original rules and effective card behavior.
10. Source conflicts are adjudicated transparently; unresolved affected cards/mechanics remain disabled in enforced mode.
11. The canvas UI remains readable and operable on the declared browser/device matrix.
12. Coverage claims distinguish a complete declared subset from the entire published game.
13. Supported rules and mandatory bookkeeping resolve automatically; the player is guided through only meaningful choices.
14. Seat control is independent of browser sessions, and a headless scripted controller proves the future computer-player interface without requiring a shipping AI opponent.

## 21. Instructions for the implementing coding assistant

Treat this document as a product and engineering specification, not as permission to invent rulings.

Start with the modular rules API, original-game source/decision index and headless fixtures. Build one mechanism at a time and prove its behavior through tests. Keep imported card text as data and implement reviewed behaviors explicitly. Then add the canvas presentation and networking around the tested engine.

When evidence is missing, create a narrow decision issue with affected card IDs and proposed tests. Continue independent verified work. Do not silently settle it through a convenient generic rule, apply a fan edition under the original-game label, or claim a functioning full game because the cards can be drawn and moved.

The first usable milestone is a complete, legal multiplayer match with two tested decks. The final intended product expands that same architecture to the full reviewed card pool and separately selectable rulesets.


