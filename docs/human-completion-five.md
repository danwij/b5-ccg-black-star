# Human completion five

Status: COMPLETE. Exactly five previously blocked, in-deck owner printings are enabled in published-original-v1: owner:64 Alliance, owner:735 John Sheridan, owner:1088 Personal Protection, owner:1473 Test Their Mettle and owner:1553 Trade Pact. Pool: 1177 enabled /539 blocked /13 linked before; 1182 enabled /534 blocked /13 linked after. No unfinished work in this batch. No commit, push or deployment; no second batch started.

## Existing-deck priority

Selection came from the actual shipped tools/default-decks/seed.json and the matching eleven saved lists in default-decks.sqlite, opened read-only. The saved match has fixture card IDs and adds no owner-printing blockers. No deck list or database changed. These five were all five remaining blockers in human-diplomacy, which now has none.

- owner:64 Alliance: human-diplomacy, human-home-politics, narn-home-peace, non-aligned-coalition.
- owner:735 John Sheridan: human-diplomacy, human-home-politics.
- owner:1088 Personal Protection: drakh-pawns, human-diplomacy, human-home-politics.
- owner:1473 Test Their Mettle: human-diplomacy, human-home-politics, narn-home-peace, non-aligned-coalition.
- owner:1553 Trade Pact: human-diplomacy, human-home-politics, narn-home-peace, non-aligned-coalition.

## Sources and behavior worksheet

Use the supplied immutable printing text, R1 original rules for states, marks, declarations/initiation, resolution, application and damage, and the reviewed R2 collection in packages/card-catalog/data/rulings-r2.json. Exact additional locators: R2:p7:e2-e5; p57:e11-e12; p58:e1-e4; p126:e10. The collection's compilation date is not a publication date for each individual ruling.

Alliance: target another race only at mutual directed tension one and without an existing Alliance. Create a grouped race-wide state. Its immediate influence goes to the two selected conflict partners, using both pre-resolution effective ratings before either gain (one per five of the other partner's rating). These are conflict gains, eligible for native homeworld handling. If the races go to war, end the grouped state once and compute both partners' losses from current ratings before either loss. The physical conflict discards after its aftermath window; the diplomatic state survives its source. Group IDs prevent duplicate state benefits or war penalties when several factions share a race.

John Sheridan: optional named Sinclair replacement and ordinary sponsorship both work. A foreign player can replace Sinclair from hand while Sinclair's faction retains control and the ambassador position; any next-card surcharge is paid by the playing seat. A new physical mark type adds exactly one per grant, so two new marks become three. Existing printed/possessed types, conversion, restoration and symbolic agenda marks do not generate this bonus. Bestowed physical attachments use the same acquisition boundary. The additional mark persists if its bestowing attachment leaves; reversible grants record the actual amount. The rotating action reserves three influence per prior action plus rotation taxes, then uses the ordinary hand-conflict legality, costs and target choices in a serializable immediate-initiation frame. Only hand cards qualify. Illegal or unaffordable actions are not offered, and the action label shows its extra influence cost.

Personal Protection: sponsor on a controlled character and publicly choose the protected character. Bind protected and protector entry generations. A ready, non-neutralized protector mandatorily receives an actual attack packet in a Diplomacy conflict without rotating or paying a rotation tax. Multiple applicable protectors expose a mandatory choice without a decline. Self-protection leaves the packet unchanged rather than stripping attacked-recipient modifiers. Use the existing simultaneous exchange and resistance pipeline; return damage still comes from the original combatant. Blanking, departure and stale entries disable protection. Attachment movement and reversal rebind the protector generation without changing the chosen protected entry. Enhancement-discard reversal restores the stored link. Authorized observations and the existing canvas inspector show the protected character; hidden source views and departed/re-entered targets expose no private identity.

Test Their Mettle: target another faction of another race. The target chooses at initiation whether Military can support/oppose. Characters of the two races apply double actual Diplomacy only during resolution. On success, the initiator gains one and the target loses one at margin five; on failure, exchange recipients. Native result-capability queries expose both possible influence recipients and losses to other rules, including Intervention Force and Universal Policeman. The physical source discards after its aftermath window.

Trade Pact: require another race, mutual directed tension at most three and no existing Free Trade state. Share the resolution-only racial Diplomacy multiplier. Success creates a race-wide Free Trade state granting every faction of both races one actual rating point per distinct active state (R2:p126:e10). Relation ratingBonus metadata and the diplomaticRatingBonus reconciliation ledger make the point immediately spendable, public, and effective for rating gates, initiative and power. This is a state modifier, not a gain event or recurring income. Live effective-rating reads account for pending reconciliation. Pump, Ready entry and treaty creation/war teardown reconcile actual rating. Commerce Raiding, Civil War dormancy, reactivation and repeated reconciliation do not accumulate points. The discarded source does not end the state.

## Validation

- Full regression: 30,720 tests in 375 files passed, zero failures or skips.
- All five matrix layers: 20,796 cases passed, including all 86 cases belonging to these five printings.
- Targeted matrix: all 130 cases for the new five plus affected owner:708 Intervention Force and owner:1597 Universal Policeman passed.
- Native card fixtures: 49 passed; five semantic MatchSession cases passed. Together with 50 attachment and six existing public-card choice regressions, all 110 focused checks passed.
- Compiler and both default-deck tests passed.
- Exact-five audit passed across all 1729 definitions: only the selected five changed coverage/behavior fields; raw text, identity, artwork, printing metadata, prior enabled cards and external provenance remained unchanged. Every selected printing is in a pre-existing deck.

The full-matrix declaration fixture explicitly sets its intended Human cursor. Existing Intervention Force and Universal Policeman oracles now include the new exchanged result's printed influence-loss capability; assertions remain strict. Validation caught and corrected those integration expectations before the final run. The final complete run includes the actual spendable rating ledger, source cleanup, authorized protection display, generation/reversal lifecycle and shared declaration validation.

## Next invocation and preserved work

The next candidate group, recorded in docs/generated/card-backlog.md, is owner:1692 William Morgan Clark (the sole human-home-politics blocker), owner:287 Councilor Na'Far and owner:1613 Va'Kal (narn-home-peace), and owner:557 Fulcrum of Power plus owner:1077 Peaceful Unification (non-aligned-coalition). Those five could complete three more existing decks, subject to source review. They have not been implemented in this invocation.

The earlier deck-war list is superseded planning. Inspection-verdicts-five is deferred because none of its printings occurs in an existing deck: owner:327, owner:1006, owner:1103, owner:482 and owner:1395 remain blocked with no coverage mappings. Preserve their unvalidated partial hooks and prior planning baselines for later work. They are not an unfinished active batch under the in-deck priority. Prior user commits and tracked validation artifacts remain intact.
