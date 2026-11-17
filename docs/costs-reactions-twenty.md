# Twenty cards: costs, reactions and loyalty

Profile: `published-original-v1`. Twenty exact owner printings become playable; raw text, identity, abilities, cost bubbles, pictured marks, SQLite data and artwork remain unchanged. Monitored Deal stays blocked for a separate review of its broad deal-enforcement rules.

## Sources and decisions

R1 is the local *Babylon 5 CCG Rules v1.3b*, dated 2000-03-10. Relevant sections are Influence, Ready/Conflict/Action/Resolution/Draw, Sustained Actions, Legal Targets, Aftermaths, Contingencies, Leadership, Racial Loyalty, Teeps, Marks and replacement. RE's 2006-11-10 published-card errata section was checked; no selected printing needs an overlay. Engine/Nexus functional changes are excluded. R2 is the checked-in dated ruling corpus, with source PDF SHA-256 `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. Individual dates and locators below govern the cited clarification; the compilation date does not date every ruling. R3 was inaccessible during review. R4 was consulted as an index, not a replacement authority.

No rule is inferred from flavor text. The implementation uses typed behaviors, explicit permissions and native choices. Required payment, source and target entry generations, readiness, printed versus current quantities, faction identity, optional choices and reversals remain separate.

## Shared mechanisms and boundaries

The existing `continuityCard` trusted operation and serialized continuation carry card-specific effects. Common attachment admission, faction/mark accounting, ordinary payment, conflict declarations, participation, source actions, sustained boosts, damage batches and discard retrieval remain authoritative. External rotation costs do not require the payer's own effect text: blanking preserves ordinary rotation permission, printed abilities and retained marks; the separate source card must still supply the permission. New mechanics extend those shared paths with distinguishing fixtures, rather than granting an unrestricted bypass.

Mr. Morden supplies a separately accounted restricted allowance, with source-entry/turn payment receipts. Its transient quote context is private and removed after commands. Temporary Aid changes explicit entry requirements and adds a fee; it never creates faction marks or pays a purge. Unsung Hero routes actual gain occurrences without mutating preview calculations. Multi-loyalty membership preserves the ordinary single-loyalty path, Na’Far precedence, faction race and species identity. Fulcrum retains its separate current Non-Aligned loyalty requirement: a printed species survives a loyalty change, but that identity alone grants neither its allowance nor a League ballot. R1 League voting and R2:p7:e7 / p26:e3 (2000-04-05) distinguish the converted character’s preserved Species Ambassador identity from the lost Non-Aligned permission; the Fulcrum printing expressly counts Non-Aligned species. The optimized allowance query applies that permission before counting distinct species, including multi-loyalty membership.

Public additions contain actual applied costs, revealed predictions, established target/permission records and durations. Private choices and guarded-command checkpoints retain the existing chooser/server boundaries. Hidden cards do not expose their newly derived loyalty sets or searched identities. Pending choices are exercised after serialization/restart.

## Owner 275 — Contest the Presidency

Sources: original printing; R1 ISA, legal enhancement targets, conflict resolution and Ready. `conflict.contest-presidency` admits only ISA initiators and targets the ISA President enhancement. On success its controller chooses a currently legal ISA ambassador, including recovery of the enhancement from discard. The prior Conflict Round holder receives a next-turn personal Ready skip. Moving the attachment does not repeat sponsorship or create another President.

The personal skip retains that player's spent ordinary influence, rotation, wounds and sustained actions and omits their Ready operations; common turn/declaration bookkeeping still progresses for all seats. Each-turn allowances (including Bread and Circuses) still accrue, and uncontrolled locations retain global Ready effects. The holder is captured during the Conflict Round; a later discard or change of control does not change that historical player. The skip applies even when no legal transfer target remains. The ordinary live-target resolution filter expressly permits this card's printed discard retrieval. Attachment and skip have separate receipts. A reversed transfer checks both attachment and old-host generations. To the Victor replays a real legal-target choice and does not steal the prior holder's Ready penalty. Native declaration, support, reward, resumed resolution, Ready and reversal/steal fixtures distinguish these boundaries.

## Owner 878 — Master Plan

Sources: original printing; R1 first action, teeps, application and Resolution; R2:p71:e7 (2000-01-19), a canceled conflict is neither success nor failure. `enhancement.master-plan` attaches to its own faction and is discarded when its ambassador has no Conspiracy Mark. The first action rotates one legal ready teep, with any ordinary rotation application, and records aloud a success/failure prediction for every current opposable conflict.

At the end of Resolution, each correct resolved prediction schedules three additional influence for next turn and each incorrect one schedules a mandatory three-influence Ready application. Canceled/unresolved conflicts count neither way. The completed prediction's next-turn accounting survives departure of the enhancement or teep. No Conspiracy Mark is purged. Native tests include mixed results and cancellation, first-action admission, selected payer and restarted predictions.

## Owner 916 — Mindwalkers

Sources: original printing; R1 current Psi, Neutral/Shadow loyalty, targeting, sustained actions and attacks. `enhancement.mindwalkers` is global: any faction's ready teep may rotate as an action to target an eligible Neutral or Shadow character with Shadow Marks. The target needs a defined printed cost strictly below the acting teep's current Psi; equality fails.

A source-action boost blanks that exact target entry while the teep stays rotated. Ready sustain and cancellation share the kernel's action lifetime. The permission is bound to the live global provider. Characters in the affected faction may attack the rotated teep with Psi through ordinary attack, readiness, ability-source and payment validation. Target/source departure, generation changes and missing provider end the associated permission; neutralization and the next sustain opportunity are distinct boundaries. Native cases include another player's teep, a cost-equality neighbor, retaliation and provider removal.

## Owner 925 — Misdirection

Sources: original printing; R1 Won aftermaths, first action, rotation and legal targets. `aftermath.misdirection` remains on an own character. Its first-action option discards the aftermath and rotates exactly three different ready Inner Circle characters that each have Conspiracy. It does not purge any of those marks.

The player then chooses a current conflict and a different legal target of that conflict's existing target category. Target generations and control revision are revalidated; the effect neither creates a new conflict nor erases prior participation. The engine uses shared target filters for character/location/assets, faction, race and conflict targets. Native cases exercise actual payers, preserved marks, discard cost and retarget choice after restart; paired conflict recipes preserve their printed prerequisites.

## Owner 947 — Mr. Morden

Sources: original printing; R1 replacement, application and additional influence; R2:p74:e12 (1999-04-12) permits purging Morden's Shadow Marks before replacement; R2:p75:e6–e9 (1999-12-10, 1999-08-23, 1999-04-09, 1998-12-16) distinguish Unexpected Return, variable applications, zero-bubble cards and the absence of a separate mark-entry requirement.

`character.mr-morden` cannot be sponsored: it replaces Morden, transferring aftermaths/enhancements without transferring his marks. The new printing's three Shadow Marks are not duplicated, and its Intrigue increases by its actual Shadow total. Every player gets a per-turn restricted application equal to their own current Shadow total while this global ability is active. The allocator tracks actual use by source entry and turn. A reversible effect-text application refunds only its exact restricted payment portion; printed entry expense remains spent. Actual ordinary and temporary portions are recorded separately, so a reversal cannot create unrestricted influence. Priced granted sponsorship, stored-character entry and other reviewed entry paths allocate against the incoming card, preserving independent event and rotation applications.

Restricted influence pays marked-card entry, including printed effect-text applications on zero-cost or variable-cost events; it is not ordinary spendable influence. Native replacement and Chaos Reigns demonstrate positive payment. Paired actual-card purchases first reject an unaffordable restored offer despite the remaining allowance, then draw the sampled card into hand after paying three ordinary influence. Private quote state never escapes the command or recipient projection.

## Owner 1005 — No One Returns

Sources: original printing; R1 Location Contingencies, fleet participation, damage, neutralization and leadership. `contingency.no-one-returns` can reveal when a fleet attacks its live location host, or when a fleet supports a conflict targeting it. Host and fleet generations, the actual action/participation occurrence and ordinary contingency restrictions are preserved.

The location receives no damage from that attack. If its current Military exceeds that fleet's current Military at reveal, the fleet and its leaders are neutralized/discarded. An ambassador leader is instead neutralized and receives three severe damage, retaining the special ambassador boundary. The fleet support response uses the shared participation occurrence rather than inventing an attack. Native normal/restart cases exercise support revelation; paired location/fleet scenarios and ordinary attack damage retain the real sampled printing.

## Owner 1025 — Nuclear Bluff

Sources: original printing; R1 first supporter, printed costs and sustain; R2:p84:e5 (2000-03-27), a supporter still neutralized at the next Ready cannot sustain. `conflict.nuclear-bluff` targets a group. The first own character rotated to support must have current Intrigue at least half the target's defined printed cost; the comparison is not the character's cost or the group's current ability.

On success the group rotates and cannot ready while the recorded first supporter sustains. Independently, its text stays blank until that group is actually ready, even if there was no character supporter or that supporter readies or leaves. The conflict becomes a Won faction aftermath. The sustained source-action receipt governs the no-gap ready lock; a separate target-entry/rotation receipt governs blanking and its reversal. Native Magic Rock supplies ten automatic support without a character; native Hour of the Wolf readies the supporter without ending group blanking, and native Sector 90 finally readies the group. A later new rotation does not restore that blanking. Native legal/weak-supporter cases, group targeting, conversion and source/Ready boundaries distinguish rotation, blanking and loss of sustain.

## Owner 1412 — Strike Back!

Sources: original printing; R1 Conspiracy requirements, current conflict strength, readying and action permissions. `event.strike-back` costs two and requires three Conspiracy. It targets another player's conflict actually initiated this Action Round, not a conflict merely revealed this turn.

For each complete five current support it readies an eligible own nonparticipant. Exact selection, actual ready receipts and an entry/turn-bound restriction permit those characters only to oppose that same conflict for the rest of the turn. It supplies neither participation nor an ability waiver. Prior actions, unrelated conflicts, support, attacks and other rotations remain constrained. Native normal/restart and client multi-selection tests exercise exactly two of three rotated candidates from twelve support.

## Owner 1420 — Subvert the Nexus

Sources: original Drakh printing; R1 agenda sponsorship, generated conflicts, Destiny transfer, rating and victory. `agenda.subvert-nexus` keeps ordinary Drakh admission. Rotation generates an Intrigue conflict targeting a current Destiny-marked character. Success transfers one real mark to the player's eligible ambassador; a purge prohibition does not turn transfer into a purge.

The influence-rating contribution is one per complete three current faction Destiny, with retained contribution accounting so reconciliation does not compound it. A major victory requires at least fifteen power, strictly more than every rival and no Destiny in any other faction. Native sponsorship rejects the non-Drakh setup, then the Drakh action/target/support/resolution path transfers the actual mark. Recipient and source generations remain independent of printed identity.

## Owner 1434 — Surprising Allies

Sources: original printing; R1 supporting hosts, marks, printed cost and control. `enhancement.surprising-allies` costs ten and targets another player's supporting character. Any player may rotate a ready character with Conspiracy and/or Destiny to add one Covert token; possessing both still adds one.

Transfer occurs only when token count is strictly greater than the host's printed cost, doubled for a non-Neutral host. It puts that exact host into the original sponsoring player's supporting row and discards the enhancement. A later change of the enhancement's controller does not change that beneficiary. Ownership does not change, and the resulting control is not a continuing attachment bonus. Shared entry/control/rotation helpers retain untargetability, undefined cost, source generation and payment restrictions. Native cases include different players paying the rotations and the exact threshold; pair probes use the actual sampled host.

## Owner 1533 — Thomas

Sources: original printing; R1 current teeps/Neutral loyalty, printed Psi, contextual marks and end of Resolution. `character.thomas` grants one provided Strife to each own Neutral teep with at most eight printed Psi, including Thomas. Source-entry/recipient-entry grant identity preserves depletion: recomputing eligibility does not recreate a purged mark. Effective current loyalty, teep status and effective printed Psi are checked separately.

At the end of Resolution, an unrestricted conflict actually resolved during the current turn, plus no own attack that turn discards Thomas and neutralizes the required number of own Inner Circle characters, or all if fewer remain. The Strife quantity is captured before discarding its provider. Mandatory selection finishes before Draw starts; multiple sources resume the same Resolution boundary. Native cases distinguish Psi eight/nine, purge persistence and the real neutralization choice; same-engine restore/replay compares both views.

## Owner 1579 — Under Our Protection

Sources: original printing; R1 Fleet Contingencies, pre-attack timing, current Military, simultaneous damage and political endpoints. `contingency.under-protection` reveals only for a fleet attacking a fleet in a third faction, with a legal ready own fleet host. Revealing rotates the host using its ordinary rotation payment.

It reduces both exchanged damage quantities by the host's current Military, floored at zero, without turning the protecting fleet into a participant. Mutual tension rises one with the attacker's political race and falls one with the defender's. Attacker/defender must be distinct other factions; ownership and a fleet's printed racial loyalty do not replace those endpoints. Native three-faction normal/restart attacks assert the actual 8/7 strengths reduced by four, host rotation, discard and both defender tension directions.

## Owner 1595 — Unity

Sources: original printing; R1 Inner Circle Contingencies, Unrest, opponent actions, events and discard retrieval; R2:p105:e7 (2000-06-07), Unity's prevention/reflection remains part of the other player's action. `contingency.unity` has an own Inner Circle placement gate. With unrest one, an opposing action that proposes an increase offers a private reveal before the increase is committed.

Revelation prevents that increase; an event-caused increase additionally raises the event player's unrest one. A Drakh/Gaim host draws two through ordinary draw effects. Gaim is checked through the shared species predicate, using an actual Non-Aligned Gaim Merchant printing in native/client fixtures, independently of faction race or later loyalty changes. Guarded command replay retains the original action actor and prevents duplicate event payment. An eleven-influence action retrieves Unity from the owner's discard through ordinary retrieval responses, then completes the action. Native/restart and client tests cover reflection, host race, exact applications, original-actor continuation and private checkpoint projection.


## Search reaction worksheets

Rules profile: `published-original-v1`; owner printings 574, 888, 1361. Original printing text, identity, type boxes, imagery and absent cost bubbles are unchanged. Exact ID/name/cost/full-text guards map each printing to a trusted behavior.

Sources: implementation spec §§5.2, 5.4–5.5; R1 *Psi Corps v1.3b* (2000-03-10), card types p.6, contingencies, conflict declarations and additional clarifications p.34; C37/C39/C45; RE *Engine Rules Summary* (2006-11-10), published-card errata reviewed with no applicable correction; Engine functional changes excluded. R2 compiled corpus contains no card-specific entry for Magic Rock or Meddling. Signs uses R2:p110:e9 dated 2000-03-26. Batch-wide R3 availability and R4 index-only review are retained in the parent source review; neither supplies invented replacement wording here.

## owner:574 — Galen's Magic Rock

- Entry: Participant Aftermath on a participating Techno-mage character controlled by its player; actual participant/leader records and generic aftermath target validation apply. It remains attached in play.
- Opportunity and costs: only the player's normal Conflict Round declaration opportunity, before using the normal one-conflict allowance. Discard the physical aftermath first. This effect supplies no additional declaration allowance, discounts or waiver of initiation requirements. Ending the search without declaring retains the current declaration opportunity.
- Search: choose either main deck or Crusade pile, privately. Candidates must pass native declaration admission in a snapshot, with all ordinary mark, target, war, ISA, identity and influence checks preserved. The explicit main-deck search uses `finishFilteredSearch` and shuffles. The Crusade search explicitly accesses its pile and does not shuffle the main deck (C39/C45).
- Optional initiation: the found card enters hand; choose whether to initiate it normally now. Only an accepted initiation attaches the +10 automatic-support permission to this physical card entry and current turn. `applyInitiationSupport` consumes that permission once when the conflict initiates. A copied printing or a future entry does not inherit it. The aftermath may already be discarded; the declared conflict retains earned support.
- Continuations: private pile, private candidate and private initiate/keep choices persist source/target generations. The declaration then uses the ordinary target and reveal continuation. The searched card remains hidden to other seats until ordinary declaration/reveal permits knowledge.
- Shared engine paths: `aftermathTargets`, `cardConflictOfferLegal`, `promptConflict`, `resolveDeclare`, `payStandstillInitiateCost`, native declaration target prompts, `finishFilteredSearch`, `moveZone`, `applyInitiationSupport`.
- Independent oracles: main deck versus Crusade preserve the correct other pile; prohibited Strike at the Heart cannot be searched without Shadow War/ambassador Destiny; legal Annex Neutral World produces exactly +10 automatic support. Restart at every new choice. Sampled character is the actual participant and attempted host. Sampled conflict is the actual found/declared card; published samples use enemy contingency/supporting-character/location and Vorlon-target preconditions.

## owner:888 — Meddling With the Unknown

- Entry: Character Contingency under the player's ambassador or own Techno-mage; ordinary supporting non-mages are excluded. This is a placement condition, not a new ongoing trait-retention clause.
- Opportunity: explicit Draw Round optional response window before ordinary Draw cleanup, then resume the same Draw continuation exactly once.
- Qualified target: a live player whose card played this turn will skip a complete round next turn for everyone. Fray at the Edges uses its unreversed event-play receipt and unsettled next-turn global Ready-skip schedule. An actual resolved winning conflict with `skipActionRoundIfWon` (Impasse) qualifies only while the next-turn global Action skip is still scheduled. A personal Ready skip, card-ready prohibition, earlier-turn play, reversed event or unrelated pending effect does not qualify.
- Effect: reveal/discard, mark the chosen target for this turn globally (across all copies/players), lose two actual Influence Rating subject to R1 floor, then separately offer the optional four-card draw. Drawing does not substitute for the mandatory loss. The card is usable against the player's own qualifying play as its wording permits “a player.”
- Continuations: target choice, draw/decline choice and response order are serialized. Repeat checks revalidate the global once-targeted-per-turn record.
- Shared paths: `contingencyHosts`, `contingencyHostLive`, `openResponses`/`promptResponse`/`finishResponseWindow`, native `loseInfluence` and `drawCards`, deferred political rules and event/conflict history.
- Independent oracles: native Fray at the Edges costs eight, creates next-turn global Ready skip; revealing Meddling loses the actor two and optional draw adds four; a second copy cannot target the same player this turn. Character peers are actual placement hosts or native rejected host attempts.

## owner:1361 — Signs and Portents

- Entry: own Character Contingency under a character with a Vorlon Mark at placement. The host need not retain that mark forever; the text imposes no continuing discard clause.
- Trigger: a publicly played card pictures a Shadow Mark. A card merely requiring Shadow Marks without picturing one does not satisfy this trigger. The incoming played card's identity remains the original printing, not the effect source's present marks. Face-down hidden agenda entry does not disclose its mark picture to another seat.
- Use limit and effect: each player may reveal once per game across copies; reveal/discard and privately select zero to three main-deck cards, each picturing or requiring Vorlon Marks. R2:p110:e9 defines distinct **primary** card types, so two characters are forbidden even if racial/subtypes differ. Search always shuffles main deck, including a zero-card selection.
- Continuation: authenticated original-command replay guards preserve the paid incoming action and its effect continuation while asking optional reveal and private ordered selections. Source entry, played entry, selected list and game-use record prevent duplication. Search choices are chooser-only, including their IDs; other seats receive only the generic optional-response notice until reveal.
- Shared paths: `enterPlay` (public sponsorship/replacement/entry before entry triggers), `finishPlay` before event effects, `continuityRuleDecision`, `definitionPlayedMark`, `finishFilteredSearch`; public printing metadata decides pictured marks separately from required marks.
- Independent oracles: native Contact with Shadows pictures Shadow and triggers; search chooses fixture character/fleet/event and excludes a second character after the first pick; actual incoming payment is one, paid once despite restarts. Sampled peer is an actual deck search candidate; its printed Vorlon picture/requirement decides whether it is selectable and, if selected, it reaches hand. Opposing projection must not contain candidate IDs.

## Counterparty correction exposed by Misdirection

The sampled existing printing owner:1242, Resist the Vorlons, says “Target a player with Vorlon Marks.” Its descriptor had added `otherFaction:true` despite no “other” restriction in the printing or R2. R1 Legal Targets and the exact printing permit the caster as a target when otherwise eligible. Ordinary initiation still forbids the initiator possessing Vorlon Marks, so self-targeting cannot normally be initiated. Misdirection exposes the distinction: after the original conflict initiates, the caster may gain a Vorlon Mark, making that player a valid new target without re-initiating the conflict. The descriptor removes only the unprinted target restriction; all initiation and required target-mark gates remain. The sampled native Misdirection continuation re-targets the actual Resist conflict to its marked caster and asserts the resulting target. No owner metadata or printing text changes.

## Shadow Implants and Who's Your Little Pak'ma'ra? — review worksheet

Profile: published-original-v1. Owner:1330 and owner:1688, immutable owner text, printed costs 8, pictured Shadow/Destiny respectively. No printing metadata or artwork is changed. New trusted behavior IDs are enhancement.shadow-implants and enhancement.whos-your-pak, bound by exact ID/name/cost/text guards.

## Sources checked

Project specification §§4 definitions, 8 card types/sponsorship, 9 marks and faction identity; current C-series/decisions and source register. R1 local v1.3b (2000-03-10), Characters/Bringing Characters into Play and Leadership, Enhancement, the Controller/Cannot/Boldface/Damage glossary definitions. Local RE (2006-11-10) published errata has no applicable change; Engine functional changes are excluded. R3 published-errata mirror was inaccessible through the web tool on 2026-11-17. R4 thematic packet checked as an index only. R2 compiled entries read from packages/card-catalog/data/rulings-r2.json:

- p107:e2 (1999-11-28), p26:e7: Implants overrides former loyalty; Na'Far overrides Implants.
- p107:e3 (1999-03-12), e4 (1999-01-24), e5 (1998-12-29): the host becomes a Shadow character, removal restores ordinary loyalty, faction race stays unchanged, eligible hosts can lead leadable Shadow fleets; Shadow Ship remains unleadable.
- p26:e2 (2000-12-15): Na'Far overrides the Pak enhancement's other loyalties.
- p98:e1 (1999-12-15): multiple affiliations require an explicit card exception; Pak's printed four-loyalty instruction supplies that exception.
- p138:e1 (2000-04-28): an ambassador made Shadow by Implants remains protected during We Say It's Over; specifically named Kosh removals remain exceptions.
- p139:e3 (2000-12-27): a Pak-enhanced ambassador satisfies Captain Ivanova's Human-ambassador requirement.
- p10:e7/p66:e11 (2000-01-11): changing loyalty does not erase an assistant's printed ambassador-assistant role.

## Shared paths and exception scope

Normal sponsorship, attachment validation and attachWithMarkGain handle payment, host generation, mark eligibility and the pictured mark once. hostGrantsPrintedMarks prevents a second physical Shadow/Destiny mark and preserves provider depletion/blanking. hostEntrySpecies handles Pak'ma'ra through the shared species policy. Media uses hostBoldTraits, so it follows the attachment's live text.

Species membership remains based on the printing's Non-Aligned species even after loyalty changes (R2:p26:e3, 2000-04-05). Attack contexts retain the full loyalty sets through post-attack reactions and source departure.

The former scalar effectiveRace API cannot answer membership for a four-loyal character. effectiveLoyalties, cardLoyalTo and cardsShareLoyalty preserve the ordinary one-loyalty path while treating Pak as all four listed races. Na'Far's explicit “ignore other loyalties” remains higher priority. Direct equality/array-membership gates in the rules kernel and stats were migrated to these predicates; source audit is retained in race-psi-loyalty-migration.json. Promotion/own-race benefits check membership, same-race effects check overlap, and diverse-race totals include each current loyalty. Faction race, species, card identity, ownership and printed traits stay separate. PublicCard.racialLoyalties exposes the complete current set only when the card itself is revealed.

Implants' Psi protection derives from a live unblanked attached provider, a live unneutralized leader with current Psi >0, actual leadership, and a Shadow fleet. The typed currentAbilityTarget.source gate rejects Movekk's Psi-generated effect without blocking ordinary non-Psi effects. Psi-source attacks cannot target the protected fleet. During an attack against that fleet, opposing fleet Psi leadership and Black Omega's Psi-derived leadership component are suppressed through shared stat calculations. Non-Psi Military/Leadership, normal attack legality, damage resistance, source conversions and Shadow Ship's printed no-leader prohibition remain enforced.

Pak's discard action uses normal activated faction targeting, allowing another player as target. The discarded source creates a next-turn restriction scoped to that actor and the activating player. It persists through source departure, expires after that next turn, and rejects player/faction conflict targets through shared declaration previews and authoritative final validation. It does not prohibit conflicts that merely target an owned card. Ordinary war and race-wide player targets are also checked at authoritative finalization; a secondary location choice cannot bypass the primary player target.

The exact ward ID is retained in racePsiWard operation receipts so reversal cannot remove later wards.

## Validation contract

phase4-race-psi.test.ts and race-psi-fixtures.ts cover native normal/restart sponsorship, exact 8-influence payments, wrong-controller/wrong-species/duplicate hosts, provided mark count, loyalty/Media, actual leadership and Movekk's native rejected protected target and successful unprotected target, simultaneous fleet combat that suppresses Black Omega's Psi benefit, source removal/blanking versus host neutralization, Na'Far/species preservation, Captain Ivanova, We Say It's Over, next-turn ward duration and card-target distinction. Probe exports are racePsiIds / runRacePsi / probeRacePsi / propertyRacePsi. The property fixture restores, mutates and replays the same Engine and compares both seat views. Sampled characters are actual candidate hosts, and sampled fleets are actual led fleets, including printed no-leader/leader-race prohibitions. Sampled conflicts are actual conflict objects checked through the shared final declaration gate; host payment assertions include restricted currency and the printed Deeron/Drigo discounts. Root integrates all five matrix layers, mutation evidence and final gate. Validation is not claimed complete until those checks pass.

## Temporary Aid and Unsung Hero worksheets

Rules profile: `published-original-v1`. Raw owner printing fields remain unchanged. Exact printing guards: `owner:1465` / `event.temporary-aid` and `owner:1605` / `enhancement.unsung-hero`.

Evidence reviewed: implementation specification §§6/8.6; C20/C37/C38; local R1 v1.3b (10 March 2000), Marks body and glossary; local RE published section (10 November 2006), no applicable original-profile overlay; R2 dated entries listed below. Parent reviewed R3 access failure and R4 index-only. R2 source PDF hash: `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`.

## Temporary Aid — owner:1465

R2:p120:e5/e6/e7 (1 January 1998) resolves the additional fee as the entire number of required elder marks, in addition to normal influence; the cap changes when marks enter play; actual elder acquisition ends entitlement. R1 Marks counts neutralized characters' marks. The printed card narrows the global supplier set to characters.

Entry is the normal event action, undefined printed bubble distinct from a printed zero. The effect costs no printed influence and installs an actor-specific, reversible end-of-turn rule. Actor must have neither Shadow nor Vorlon marks. Subsequent entry predicates can use the permission for explicit own-faction elder-mark requirements; actual faction mark totals remain unchanged, purge costs and other prohibitions remain enforced, and effect `putIntoPlay` / `returnToPlay` admissions retain their ordinary policy. A fee is added after discounts by `sponsorCost`, `eventInfluenceCost`, `replacementInfluenceCost`, and the native conflict/aftermath surcharge path. `entryMarkRequirementMet` changes only requirement satisfaction. `aidCharacterMarks` evaluates live in-play characters, including neutralized ones. Multiple copies grant a permission rather than accumulating a discount. `aidEntryPaid` binds actual payment to the played entry and avoids nested-payment duplication; targeted extra requirements settle only after a legal native target is chosen. `aidDisabled` preserves the loss of permission after a real elder acquisition, even if that mark later leaves.

Native fixture: play Temporary Aid, play Chaos Reigns requiring two Shadow marks with a neutralized opposing supplier holding two, apply three total influence (one normal plus two additional), retain zero actual own elder marks. With only one global Shadow mark the same card rejects without payment; a second character raises the live cap and makes it legal. A four-influence existing discount lowers normal cost to zero while the required two-influence Aid fee remains. Contact with Shadows then gains a real mark; after purging it, the Aid permission remains unavailable for the rest of the turn. Normal and restarted command continuations are exercised.

## Unsung Hero — owner:1605

R2:p130:e12 (20 January 2000): redirecting is not purging and Ulkesh Kosh does not prevent it. R2:p130:e13 (28 October 1999): the optional application works outside the Action Round. R2:p131:e1 (23 August 1999): Kosh's redirected mark becomes permanent while the original ambassador's ordinary purge obligation remains. R2:p131:e2 (5 July 1999): original recipient eligibility must hold before any redirect. R2:p131:e3 (27 April 1999): a foreign character is a valid recipient.

Normal five-influence character enhancement; host may belong to either faction. Each actual eligible mark acquisition offers its controller an optional ten-influence application and a current eligible in-play character. Options and submitted responses use recipient entry generations. Original mark compatibility and gain prohibitions are checked first. `unsungRoute` changes the receiver at the acquisition boundary, before the original host's first-new-mark bonus; it never mutates `markGainAmount` previews. Existing command replay guards serialize/restart optional responses. The fee is the enhancement's optional application, not a mark purge. Each recursive route has a source occurrence identity to prevent reapplying the same replacement to that same mark.

All direct native gains are routed through the common `addMark` operation; temporary marks use their existing temporary receipt for retained marks and a permanent ordinary grant for redirected marks. Contextual grants carry provider identity/depletion and wait until their actual condition is active, with explicit participation/attack/reconciliation observation rather than a read-time prompt. An inactive retained grant becoming active again is a new acquisition boundary for Unsung Hero, while a depleted grant remains depleted. The Thomas/Shadow Implants/Forces Collide normal/restart case verifies that transition without creating prompts during stat reads. Attached printed/host-mark diversions are bounded to provider and recipient generations and subtracted by both authoritative and pure stat calculations. Virtual ambassador providers retain only their actual original grants. Transfers during replacement and restoration of existing retained marks remain transfer/restoration, rather than fresh gain events. Kosh's recorded ordinary purge obligation uses the original grant size even when the mark moves.

Native fixtures: sponsor on own ambassador, play Conspiracy!, spend normal event cost plus ten, leave the original count unchanged and grant the mark to the real sampled foreign character (or reject a peer with an explicit gain prohibition). Play Glory in the genuine aftermath window and redirect its Destiny mark for ten influence. Native Kosh activation spends three plus ten, remains legal with Ulkesh in play, leaves the recipient's mark permanent, and retains one purge owed by the original ambassador; removal of Ulkesh permits the ordinary end-turn purge without removing the new recipient's mark. Contact with Shadows into an already Vorlon-marked original faction cannot be laundered through Unsung Hero. Every new choice has a normal/restart variant. `propertyMarkPayment` snapshots, mutates and replays the same engine and compares both recipient views.

Exports for matrix integration: `markPaymentIds`, `runMarkPayment`, `probeMarkPayment`, `propertyMarkPayment` from `mark-payment-twenty-fixtures.ts`. Native regression file: `phase4-mark-payment-twenty.test.ts`. Validation status must be updated from retained results, not this worksheet.


The shared checkpoint passed all sixteen normal/restart mark-payment tests, including these distinguishing cases:

- Precision Strike declares against a player under Aid and applies exactly three influence once, across the hand-to-conflict entry generation; sponsoring Shadow Implants then applies eight normal plus three additional influence. The actual new Shadow mark ends entitlement.
- Shadow Implants on an Unsung host redirects only its one actual provided mark. Both faction and character totals retain the host's prior three Shadow marks, and removing the provider preserves those old marks and the foreign recipient's permanent redirected mark.
- Not Meant to Be reverses a redirected Contact with Shadows through the native event choice. It removes the actual recipient's grant, preserves the original host, retains Unsung's separately applied ten influence, and costs the reversing player the original event's one influence.
- Attachment routing measures raw acquired marks, rather than treating a Higher Calling count multiplier as additional physical mark gains. It resolves the base gain before first-new-mark bonuses and reduces only the newly diverted bonus receipt; an older host mark is never used to pay for a later reversal.


## Mr. Morden — independent payment/entry audit

R2:p75:e7–e8 (23 August 1999 / 9 April 1999): the restricted application funds entry effect-text applications, including variable influence and cards without a printed bubble. The physical incoming card must qualify; a pictured mark alone is insufficient. Printed expenses stay spent when printed effects reverse, whereas a reversible application in effect text restores only the exact application actually made.

`reactionCardPayment` now separates refundable restricted effect applications from nonrefundable printed entry expense. Pure effect receipts record no ordinary or temporary payment when the restricted purse paid them. Actual usage rows have unique identities and refund only the recorded amount, including partial rows. Native normal/restart tests cover Aiding the Shadows (variable three, restored restricted three with no ordinary/temporary refund) and In Chaos, Uncertainty (printed eight paid with restricted three plus ordinary five, all printed expense remains spent after Not Meant to Be).

All current priced physical entry routes were inspected. Standard sponsor, replace, event, conflict and aftermath paths already use the allocator. Additional paths now use the actual incoming card: Arms Race fleet sponsorship, granted normal sponsorship completion, inspected-hand agenda entry, Consultants deployment, initial Drakh sponsorship, and General Ivanova's paid top-fleet entry. Current General Ivanova/initial Drakh filters do not normally admit a Shadow-requiring printing, but preserve the common typed price path. Other inspected put/return entries are free. Recovery-release prices remove a constraint from an already-in-play host and therefore remain ordinary applications.

`incomingEntryAffordable` excludes another card's transient quote from ordinary resources and reserves independent event/rotation costs. Arms Race discounts its normal fleet price before Aid's additional application. `reactionEntryApplications` captures actual paid rows, carries across that paid entry's generation and clears when the instance leaves play. Granted sponsorship copies those rows onto the existing `sponsorAction` receipt; reversal refunds them only when the original entry is still intact. A later entry cannot refund an earlier asset's expense. Ordinary and restricted portions stay paired to the same actor, entry, return identity and rotation receipts.

Eight added native normal/restart tests cover Arms Race's qualifying Shadow fleet, its intact refund, a later entry that must preserve old expenses, a rotation fee that cannot use the fleet's allowance, and a Limited Shadow Contact deployed from Consultants storage at half printed cost. Test file: `phase4-morden-payments.test.ts`. All twelve tests in that file passed, including the final Consultants group-identity correction, in the retained focused checkpoint. Mutation and unfiltered-gate results are recorded separately.

Focused mutation configuration is retained at `mark-mutation-config.json`: compound Aid fee suppression + Unsung redirect suppression, and compound rejection of the known-legal Aid waiver + Unsung attachment. Each requires at least three paired failures per subject under the final enabled pool and default stratified sample; root runs/restores these before the full gate.

## Validation and reproducibility

Exact metadata and near-miss identity/cost/text guards are in `packages/card-catalog/src/reactions-twenty.test.ts`. Native normal/restart, nearby illegal, lifetime, payment and reversal cases are in `phase4-reactions-twenty.test.ts`, `phase4-reactions-review.test.ts`, `phase4-search-reactions.test.ts`, `phase4-search-reaction-boundaries.test.ts`, `phase4-race-psi.test.ts`, `phase4-mark-payment-twenty.test.ts` and `phase4-morden-payments.test.ts`. Client semantic-choice tests cover a restarted multi-selection and a private guarded response. The five matrix layers route to these families; sampled peers are actual hosts, payers, participants, targets, recipients or attempted illegal candidates. Property cases restore and mutate the same engine and compare authoritative snapshots plus both seat projections.

Validation uses `.b5-experiments/costs-reactions-twenty-20261117/validation`, created with `npm run experiment:workspace -- ... --assets`. It reuses verified read-only dependencies and owns only editable candidate source. Failed attempts, checkpoint logs, selected-printing/ruling records, matrix preflight, restored mutation evidence, source/dependency hashes, immutable asset/schema audits and the unfiltered gate remain beside that workspace. No standalone computer-player match evaluation was added; any evaluation in the normal gate retains the repository's profiling rules.

The expected owner inventory after this batch is 1,619 enabled, 97 blocked and 13 overlay-linked definitions (1,729 total). Monitored Deal, Brother Theo and Doomed Expedition remain blocked. No unrelated coverage is changed to make the gate pass.

## Full-gate regression review

The first unfiltered gate passed TypeScript and deck checks and ran all 46,953 tests. Its 88 failures were retained and reviewed before the next gate. Planning exports now strictly roundtrip the Conflict Round Presidency history, including an explicit no-holder snapshot; malformed, unknown-seat and future records reject. Printed species identity survives loyalty conversion, while Fulcrum's optimized allowance query retains its current Non-Aligned loyalty requirement. R2:p7:e7 / p26:e3 (2000-04-05) preserves Species Ambassador identity after Na’Far but excludes that converted character from League ballots. Pak’s four loyalties include no Non-Aligned loyalty, so the enhanced host retains its printed Pak’ma’ra identity and grants no Fulcrum allowance until the enhancement leaves. Mark conversion routes actual gains through Unsung Hero without granting Sheridan's first-new-mark bonus. Replacement choice signatures ignore only observer bookkeeping while retaining source, quantity, depletion and lifetime identity.

The changed enabled pool also sampled older cards against previously unexercised printings. Their fixtures retain the actual sampled peer, supply the printing's legal prerequisites, or assert its specific illegal path before exercising a valid nearby target. Ulkesh Kosh's protected Vorlon marks and undefined Intrigue are preserved. Resist the Vorlons can target any Vorlon-marked player, but its initiating player must have no Vorlon Marks; Corporations Go On therefore blocks the only eligible initial target in that two-player scenario. The generic event inventory rises from 330 to 332, with the printed-cost audit retained for every enabled event. No unrelated card was disabled or changed to bypass validation.

## Diagnostic timeout evidence

The third unfiltered gate ran 46,968 tests: 46,967 passed, and the sole failure was the existing seed43 diagnostics fixture's 60-second Vitest timeout (68.5 seconds observed); TypeScript, deck checks and all matrix shards passed. It had no assertion mismatch. No per-test CPU profile was captured by that gate; the original timeout log is retained, and no complete timeout profile is claimed.

A fresh, sequential reproduction uses `freezeComputerRun` and retains its source reference/full manifest at `diagnostic-seed43-profiled-2/source` under this batch. Both the ordinary untraced match and the diagnostic traced match have CPU profiling enabled, the same seed43, 240-decision limit, heuristic policies and `minbari-fleets` opponent. The original diagnostic assertions pass, including tactical fleet evidence and matching seeded outcomes. The complete profiles measured 17.14 and 15.89 seconds, respectively, with sampled peak RSS of 353,693,696 and 390,414,336 bytes. CPU profiles, timing journals, memory checkpoints, seed/configuration and source provenance remain with the results. These runs are a timeout investigation, not a profiling-overhead comparison or a performance-improvement claim. A first launch failed before evaluation because of a Windows loader URL and is retained separately with no profile claimed.

The next unfiltered gate uses two workers to reduce concurrent load. The existing 60-second fixture guard and all rule and tactical assertions remain unchanged.

## Final validation

Unfiltered `npm run test:validate -- --workers 2`: **46,968 passed, zero failures and zero skips**, across 879 files. TypeScript, deck-library checks and all eight matrix shards passed. Earlier unfiltered runs found 90 failing tests; reports and fixes are retained. The combined regression run passed 1,336 checks, and the restored-source preflight passed 582 checks. Eight focused mutation families detected effect suppression and rejected legal paths for all twenty subjects; each subject produced at least three sampled interaction failures and a mechanism failure for each mutation direction. Source bytes were restored exactly before the passing preflight and full gate. Evidence: `validation/.test-results/2026-11-17T14-33-17-821Z-full-4244/summary.json` under `.b5-experiments/costs-reactions-twenty-20261117`. The audit confirms exactly twenty coverage transitions, 1,619 enabled owner printings, 97 blocked, 13 normalized, immutable printing inputs/assets/database, and unchanged existing schema classifications. Post-gate source changes are limited to this measured paragraph and removal of trailing whitespace from two worksheet headings.
