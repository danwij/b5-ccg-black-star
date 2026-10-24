# Sponsor and promote action batch

Exact five printings under published-original-v1: Acolyte (owner:30), Affirm Alliance (owner:37), Crawling Chaos (owner:294), Hindsight (owner:643), and Seductive Arguments (owner:1311). Each printed sentence is implemented. Raw printing text, identity, cost, and artwork are unchanged.

## Sources

R1 sponsorship and promotion, influence application, and Drakh events (a Drakh event is playable only by a Drakh faction; Chaos Tokens sit on cards). R1 Double, etc. rounds a half up, matching the rest of this rules kernel, so Affirm Alliance discounts by the rounded-up half of the ambassador's current Diplomacy.

R2:p30:e7 (2000-02-19): Affirm Alliance rotates the ambassador and pays the character cost as one action. It is not split across turns.

R2:p105:e2–e4 (1999-11-28 and 1999-12-22): Seductive Arguments is the same action as the sponsorship or promotion, needs no Inner Circle rotation, and can be reversed by Not Meant to Be.

No named R2 entry was found for Acolyte, Crawling Chaos, or Hindsight. R3 published-card errata was not available as a live page; no unseen erratum is claimed.

## Behavior

Acolyte, while in play and unblanked, may discard one other hand card and rotate to reduce a Minbari character sponsorship or promotion by 2. The discount is optional when the action is affordable without it and required when it is the only way to pay. Several ready Acolytes can be used on the same action. The sponsor or promoter still rotates unless another printed permission says otherwise.

Affirm Alliance is that sponsorship or promotion. The ambassador rotates instead of another Inner Circle character. Current Diplomacy is halved, rounded up, and subtracted from the otherwise normal cost, including a foreign-character doubling. Other discounts still apply. The whole reduced cost is paid immediately.

Crawling Chaos discards a chosen number of Chaos Tokens from cards the Drakh player controls, including zero. The next sponsorship or promotion this turn is reduced by 2 for each token. Excess discount is lost. A later action is not discounted. The player may apply 3 influence to draw one card when the deck has a card and the payment is affordable.

Hindsight readies Inner Circle characters who rotated to sponsor or promote this turn. It does not ready characters rotated for another purpose, and it does not cancel the sponsored action. For the rest of the turn, ready supporting characters may sponsor and promote as Inner Circle characters. They do not gain build permission.

Seductive Arguments sponsors or promotes a character whose race is not the player's, including Neutral, at the cost used for a character of the player's own race. The foreign doubling is not charged. No other cost reduction applies, including banks, Acolyte, and a pending Crawling Chaos discount; positive surcharges such as an unrest play surcharge still apply. The unused Chaos discount remains for a later action. No character rotates.

Reversal of Affirm Alliance or Seductive Arguments returns the character and refunds the payment when that character is still in the zone this action put it in. A completed later sponsorship is not rewound when Crawling Chaos is reversed after its discount was used. Reversing an unused Chaos discount restores the tokens. Reversing Hindsight removes the supporting-character permission and rotates a readied character back only if that character has not rotated again.

## Validation

Dedicated fixtures: `phase4-sponsor-action.test.ts` (16), `sponsor-action-choice.test.ts` (1), and the shared probe in `sponsor-action-fixtures.ts`. They cover legal and illegal actions, the nearest wrong race or faction, current Diplomacy, sponsor versus promote, source blanking, snapshots, and event reversal.

Final validation on 2026-10-24: **17,941 / 17,941** full-suite tests passed, including **12,517** five-layer matrix cases. The five selected printings passed **111** matrix cases. Sponsorship authority and sponsorship-resource regressions passed with the dedicated tests. Triage now reports **762 enabled / 954 blocked / 13 overlay-linked / 1,729** owner printings. Exact coverage changes: owner:30, owner:37, owner:294, owner:643, and owner:1311.
