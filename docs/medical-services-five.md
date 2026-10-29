# Medical services five

Status: COMPLETE. Implemented exactly owner:152 Bloodied but Unbowed, owner:524 Fleet Support Base, owner:624 Healing Artifact, owner:781 Lazarenn and owner:995 Nhuk/Vrek. Starting pool 1077 enabled / 639 blocked / 13 overlay-linked; final pool 1082 enabled / 634 blocked / 13 overlay-linked. Preserve the completed casualty-aftermaths-five batch and all prior work. No unfinished implementation or validation remains in this batch. Stop this invocation after these five.

## Source decisions

Profile: published-original-v1. Owner raw text, artwork, identities, pictured marks and absent-versus-zero costs remain immutable. Review covers the specification's healing/damage/base-ability/entry sections, current reviewed decisions and clarifications, original R1 v1.3b (2000-03-10), and RE's published-card section. No named published correction for these five was found in RE; Engine functional changes are excluded. R1's Repair action explicitly removes normal damage, does not unneutralize, and does not remove severe damage. R1 glossary Base ability evaluates a fully healed/readied board. R1 distinguishes explicit point removal, healing, neutralization and movement of existing tokens.

Retained R2 rulings packet: compiled 2001-07-17, SHA256 3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779. Individual rulings used:

- p79:e7 (1999-10-06): Nhuk/Vrek can use multiple discarded Limited copies, provided they were discarded from play.
- p79:e8 (1999-01-21): Nhuk/Vrek does not rotate and can use the ability multiple times in one round.
- p13:e10 (2000-01-18): Fleet Support Base is an enhancement, not a fleet; card names do not manufacture card types.
- p80:e6 (1999-06-04): repair through Fleet Support Base does not erase No Escape eligibility once enough damage was received during this turn.
- p82:e8 (1999-07-30): Bloodied's text-applied influence payment is reversible, unlike an orange-bubble cost.
- p140:e7 (2000-02-01): moving damage tokens does not change the focus of an attack. Healing Artifact transfers existing severe tokens; it does not create a new attack or redirect an existing one.

R2 has no named ruling for Bloodied, Healing Artifact or Lazarenn. The R3 published-card errata URL was attempted in this invocation and was inaccessible; a fresh remote audit is not claimed. R4 is an index only. Named primary sources are retained in the repository; there is no substituted web scrape of the owner cards.

## Behavior worksheet

### owner:152 Bloodied but Unbowed

Event, orange cost zero, target any neutralized fleet including another faction's. Before payment, require available influence equal to the target's current base Military plus one per existing severe damage. Base uses the native fully healed/readied calculation, not the zero current value of a neutralized fleet and not merely printed Military. Charge through the native effect-text payment receipt. Flip the original entry face up, unneutralize, remove its old normal/severe damage through native damage-removal operations, then assign normal damage equal to its restored current Military minus one (minimum zero). Retain the same-turn neutralization action ban and original rotation state. Generation-bound direct receipts reverse the face-up/neutralization/damage changes and refund the actual text payment; a later entry remains untouched. Native payment restrictions, event targeting/protection and ordinary damage-removal restrictions remain authoritative.

### owner:524 Fleet Support Base

Location enhancement, sponsored on an own location. Rotate the enhancement, not its location, and publicly select zero to four individual normal-damage tokens across any combination of own fleets. The budget is four total, not four for each fleet. Explicit zero allocation is legal, including when there are no damaged fleets. This is the card's own rotation effect, not the ordinary paid repair action: it adds no one-influence-per-point payment and does not rotate repaired fleets. Respect native repair prohibitions and per-turn repair caps; remove only actual available normal damage. Severe damage and historical damage received remain unchanged. The source is always an enhancement, even though its name contains Fleet.

### owner:624 Healing Artifact

Unique faction enhancement. Select a ready own non-Ambassador Inner Circle character to neutralize, then publicly choose any number of existing severe-damage tokens from other in-play cards to transfer to that character. Zero is explicit and still pays the rotation/neutralization costs. Normal damage is not moved. Preserve the exact source, recipient, donor entries and token counts through both decisions; reject changed entries or unavailable tokens before committing costs. Native neutralization consequences apply to the selected character. The recipient must still be its original in-play entry after the neutralization cost; otherwise no token movement is applied to a departed/reentered card. Existing severe tokens are conserved by direct movement, without creating an attack, resistance calculation or new attack target. Removal restrictions remain native.

### owner:781 Lazarenn

Rotate to select a character and remove all removable normal damage, one severe damage, or zero/one/two severe damage from a Non-Aligned recipient. The Non-Aligned condition uses current race, not a substring in the card name. Native healing floors and restrictions apply. Removing severe damage does not itself unneutralize the recipient. The controller uses the effect without a fixed influence fee; another player takes an action and applies five influence, then uses the same rotation and recipient choices as if controlling Lazarenn. Public admission and execution share that price, including a fresh affordability check at completion. Actual control/ownership is not transferred. A rotated/neutralized or otherwise unavailable Lazarenn cannot be reused by paying the fee.

### owner:995 Nhuk/Vrek

Repeated ordinary actions without a rotation cost, including while already rotated. Choose any Pak'ma'ra character, including a neutralized or already healthy one, using the existing authoritative species predicate. Select an own discard-pile character whose current discard entry came from play and whose exact gameplay identity is not currently in play. Remove that original entry from the game, then fully heal and unneutralize the chosen recipient through native operations. Preserve the recipient's historical same-turn action ban and rotation state; healing does not ready. Distinct eligible Limited copies may pay on later actions. A hand discard or a card that returned to hand and was then discarded is not valid current from-play provenance. Native entry generations protect both the payment and recipient. Normal-damage floors still limit healing.

## Shared hooks, choices and compatibility

`ActivatedBehavior.medicalService` and typed `medicalService` operations supply generation-bound `medical-service` continuations for recipient/mode, discarded-character payment and exact token allocation. The server stores a temporary `medicalSelection` payload; source departure and new entry clear it. All costs and mutable references are revalidated before payment. Choices are public, serializable, chooser-authorized semantic lists. Multi-token selections require the normal client confirmation; no client sends a privileged direct engine effect. `otherPlayerInfluenceCost` is shared by public action preview and actual payment. All prior fields default to their existing behavior.

`discardedFromPlay` records provenance at the actual in-play-to-discard boundary independently of optional discard-response sources. Leaving the discard entry resets it; old snapshots without this evidence do not fabricate eligible payments. Discard and removal still use native ordering, original ownership, identity bans and responses.

Bloodied uses the existing effect-text payment receipt, a scoped face-up receipt, native neutralization/removal receipts and a direct normal-damage assignment. No full-match snapshot is restored. Healing Artifact's movement has no new attack attribution; normal character healing, severe point removal, fleet repair and non-healing token movement remain separate operations.

`normalDamageTaken` now records actual protected normal damage received during the current turn and resets on a new entry. No Escape checks this history against current base Military. This fixes its named Fleet Support Base composition: reducing current damage below half does not erase this-turn receipt, while damage only received on a prior turn is insufficient. Explicit printed-Military changes also affect the base threshold. The older No Escape primitive fixture now sets up actual damage through the native damage hook rather than assigning a number without history. No assertion was weakened or sampling reduced.

## Validation and remaining work

60 native legal/illegal, quantity, current/base, source/recipient/payment, lifecycle, authority, snapshot and event-reversal tests pass. Five MatchSession tests pass, including real token multi-selection and confirmation. All 50 exact-printing five-layer matrix checks pass. The named No Escape primitive regression also passes. Typecheck has zero diagnostics; both default-deck tests pass. Coverage, triage, blocked inventory and backlog regenerate successfully. An exact comparison against the prebatch owner pool preserves all raw fields across 1729 printings and changes only these five behavior references, coverage states and coverage notes. Current pool is 1082 enabled / 634 blocked / 13 overlay-linked. The full regression passes: **27,652 tests in 327 files**, including **18,825 five-layer matrix cases**, with zero failures or skips (765.54 seconds). `git diff --check` passes. Commands: `npx vitest run --maxWorkers=2 --minWorkers=1 --reporter=default --reporter=json`, `npm run typecheck`, `npm run test:decks`, `npm run triage:cards`, `npm run coverage:cards`, `npm run inventory:blocked`, `npm run backlog:cards`. Existing work is preserved and no commit, push or deployment was performed. No commit, push, deployment or other-chat messaging is authorized.
