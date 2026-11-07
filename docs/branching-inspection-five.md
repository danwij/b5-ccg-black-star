# Branching inspection five

Implemented 2026-10-25 for `published-original-v1`: Change of Direction (`owner:223`), My Good Friend! (`owner:955`), Stealing Secrets (`owner:1399`), Survey In Force (`owner:1435`), and Well of Forever (`owner:1679`). Exact ID and complete normalized text guards map only these five printings. All 20,001 tests across 205 test files pass, including all 14,069 five-layer matrix cases.

## Evidence

The owner's complete effective text, printed costs and card types are authoritative inputs. Change of Direction costs 5 influence in addition to requiring four Shadow Marks. Stealing Secrets is a **Psi** conflict; Survey In Force is **Military**. The foundation initially used an Intrigue placeholder for Stealing Secrets; whole-card intake corrected it before owner enablement.

Named searches of the implementation specification, reviewed clarifications/decisions and local RE found no further named override for these five. R1 (Psi Corps v1.3b, 2000-03-10), Agendas and Action Round agenda rules near lines 797–820 and 1116–1124, distinguish sponsorship and replacement, remove replaced agendas, and preserve Major/hidden restrictions. R2:p5:e6 (2000-06-09) preserves sponsorship requirements during replacement; p5:e8 (1999-09-10) distinguishes removal and Limited bans; p5:e12 (1998-12-22) classifies replacement as sponsorship. R2:p1:e8 (2000-05-19) preserves normal rotation requirements for ordinary agenda replacement; an Event-granted entry is resolved through its own effect permission, not a second ordinary Action. R1 Cards With No Printed Cost near lines 1689–1701 preserves undefined cost distinctly from zero. Its deck-search clause near line 1794 requires reshuffle unless instructed otherwise; the Shuffle glossary near line 1951 excludes discards.

The R2 named subject/related-card scan finds `R2:p138:e6` (2001-02-27) for Well of Forever: Legacy/Crusade restrictions are not race/faction restrictions. Citizen G'Kar, We Can't Allow That and similar racial permissions do not bypass this restriction. Those counterpart printings are not enabled by this work. R3 was checked earlier on 2026-10-25 and remained inaccessible; no unseen erratum is asserted.

## Behavior worksheets

### Change of Direction

Typed Event requires four faction Shadow Marks, applies its printed 5 influence and accepts only an active target with unrest at least 3. The shared target menu and pre-payment validation use current unrest; a stale target fails before spending or disclosure. The initiator privately reviews the target's current hand, then may choose a legal agenda or decline. The target retains ownership and receives control.

Candidate entry rechecks hand zone, key, generation, current sponsor requirements, race, identity and Major restrictions, plus the target's actual agenda entries. A printed play cost remains payable by the beneficiary; the Event's effect is an entry permission rather than a second ordinary Action. Source departure after accepted inspection does not cancel the effect. Agenda entry is sponsorship/replacement; the shared native replacement helper removes the old agenda, bans Limited/Unique replacements as appropriate and transfers only attachments which explicitly transfer on agenda replacement. A replacement is face-up. Printed Shadow/Vorlon grants follow native agenda sponsorship. Accepted private knowledge has the existing REV03 event-reversal exclusion.

### My Good Friend!

Typed Event publicly reveals the actual ordered top prefix through its first character. A public quantity choice restores 0 through the lesser of that character's **printed** cost and actual applied influence. It restores spent influence without increasing rating. A zero bound needs no choice. Undefined cost remains undefined in the definition; no positive restoration is available, while independent take/discard instructions still complete. An empty/no-character deck does not create a draw or draw-exhaustion forfeiture.

The character enters hand with a fresh public hand-reveal receipt; it is taken, not drawn. Other revealed prefix entries enter the native owner-ordered discard batch. Exact prefix identities, keys and generations are rechecked at the quantity decision, and the unseen suffix remains unchanged. Native command replay handles discard ordering. The printed **cannot be reversed** condition is separate from Irrevocable and cancellation immunity: the registry does not set `irrevocable`, and the Event is excluded by native reversible-play policy.

### Stealing Secrets

Ordinary native Psi declaration may target any active player, including the initiator. A win uses trusted `revealCardType` to publicly disclose every actual deck/hand agenda and then shuffle the actual target deck through the seeded native pipeline. Duplicate printings are shown separately. Nothing is drawn, moved to hand or mixed in from discard. Nonmatching hand identities and deck order remain concealed.

Publicly revealed hand cards use secret-key-scoped receipts: the owner's `hand` collection and other recipients' public `cards` collection avoid duplicate owner display. Deck identities remain in the public log, while reshuffle refreshes secret keys. The same trusted operation supports other card types/zones and marks Event uses as information-irreversible separately from irrevocability.

### Survey In Force

Native Military declaration targets another active player. After success, the initiator privately inspects the full hand and chooses one currently playable location if any exist. The choice is mandatory when entry is possible, and preserves a real selection when there are several locations. Free entry ignores affordability and ordinary sponsor rotation, retains race/identity/printed entry requirements, and rechecks the exact inspected key/generation/hand owner.

The location enters under its owner's control with native `putIntoPlay`, rather than `sponsor`, at the actual Resolution reward boundary. Sponsorship-only triggers and discounts are not silently applied. No eligible location still permits inspection and resumes the parent aftermath boundary. Accepted effect continuations do not depend on the conflict source remaining in play.

### Well of Forever

Native multi-side conflict requires two Destiny Marks. A hard, current Legacy/Crusade **character** admission gate precedes racial/faction permissions; ordinary characters and fleets cannot participate. Participation offers only the participant's unique positive highest current ability, rejecting ties and source-ability prohibitions. The accepted source ability is recorded like other native participation; its current value is recalculated at resolution. It does not receive Visions in Time's doubling or attack immunity.

`chooseSupportedSide` adds a serializable supported-player decision before rotation. Any active player may receive the character's support. The unique leading side gains one influence using the existing native receipt; a tie/zero support grants no reward. That side's player, including a non-initiator, may select any active hand or decline inspection, then may select one inspected discard or decline. Current exact hand identities are checked, real discard receipts are retained and the original aftermath boundary resumes after the final choice. Generic preferences can decline optional opportunities; focused/client fixtures explicitly retain them to test actual choices.

## Shared hooks

- `revealCardType`: filtered public hand/deck disclosure and optional seeded shuffle, with no nonmatching hand leak.
- `revealUntilCharacterRestore`: ordered public prefix, bounded influence choice and native ordered discard continuation.
- `inspectHandForEntry` / `inspectionReward: free-location`: accepted private review followed by rechecked beneficiary-owned entry.
- `removePriorAgendasForReplacement`: shared by ordinary sponsorship and Event-granted replacement, preserving native identity bans and authorized transfers.
- `participantAnyTraits`, `singleHighestParticipation`, `chooseSupportedSide`, `uniqueLeadingHandDiscard`: strict admission, source permission, side choice and winner-owned optional reward, independent of initiator outcome.

The participation-upgrade matrix oracle now recognizes hard trait admission when synthesizing an opposing conflict; production rules are not weakened to make the sample pass.

## Validation

Focused engine/client acceptance passes **61 tests**: 41 whole-card engine cases, 15 public-reveal foundation cases and 5 semantic client cases. The five-layer matrix selection passes **320 exact-printing cases**, sampling all ten counterpart card types. Legal/illegal use, mandatory versus optional choices, quantity boundaries, invalid/stale entries, private projections, native entry methods, unique-side ties and snapshot recovery are covered. The full run passes all 20,001 tests across 205 test files, including 14,069 five-layer matrix cases. Typecheck retains 260 existing diagnostics, with none in added files or changed lines. Whitespace validation passes.

Triage, owner coverage and blocked inventory are regenerated. Coverage is 802 enabled / 914 blocked / 13 overlay-linked out of 1,729 owner printings. The exact-five raw-field audit passes: only behavior refs, coverage state and coverage notes changed for these five printings. No raw text, art, identity, printed abilities or printed costs changed. The user authorized committing this completed batch before continuing to the next five.
