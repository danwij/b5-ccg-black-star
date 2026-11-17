# Blocked / not-yet-implemented cards

Owner printings that are not playable under `published-original-v1` stay **`blocked`** (or overlay-linked as `normalized`). They are browsable; deck readiness must reject them.

Latest reviewed batch: [twenty agenda, final-action and response cards](agendas-rounds-twenty.md), with dated sources, native/restarted choices, actual sampled peers and regression coverage. Monitored Deal remains blocked for a separate broad-rules review.

## Current inventory

The machine-readable listing is regenerated with triage:

```bash
npm run triage:cards
```

Open **[generated/blocked-cards.md](generated/blocked-cards.md)** for:

- Totals (enabled / blocked / overlay-linked)
- Counts by primary type and triage bucket
- Counts by blocked-reason prefix
- Sample rows (name, type, behavior proposal if any, coverage note)

## How to use it

Start with the [mechanism backlog](generated/card-backlog.md) for the initial assessed batch and suggested implementation order. Its [machine-readable export](../tools/import/out/card-backlog.json) records assessed work packages and every remaining unreviewed blocked printing. Refresh it with `npm run backlog:cards` after triage. Planning classifications do not change card coverage.

1. Pick a **bucket** or short-text cluster that matches an existing EffectOp / behavior flag.
   - `capture-control` means real transfer language (`gain/take control`, `capture`, `steal`), not ordinary “you control …” permission text.
   - Contingencies need a typed `ContingencyBehavior` (host + trigger + ops); empty/optional text alone is not enough for real printings.
2. Implement the hook + discriminating fixtures ([card-testing.md](card-testing.md)).
3. Expand triage matchers only for text that is fully enforced.
4. Re-run `npm run triage:cards` and confirm the card moves from blocked → enabled with a real `behaviorRefsByRuleset` id.

Do not clear a blocked note by enabling a silent no-op.

## Decision-gate notes

Resolved decisions (D01 staged modifiers, D02 aftermath default target, D05 distinct elimination, D06 mercenary tie, D07 tournament) are **not** re-tagged on blocked cards and must not appear as `Blocked pending D0x`. No open decision gates currently soft-block enablement.

### Reviewed source conflict: Shadow War Fleet

Owner:1339 remains blocked: its printed marked-conflict support permission conflicts
with R2:p108:e6, while R4 also indexes inconsistent support guidance. See
[the participation batch source review](participation-growth-five.md#sources-and-scoped-decisions).
The batch enables Forced Commitment instead; no speculative Shadow War Fleet
semantics or printing overlay was added.


## Ongoing permissions batch

The [twenty-printing batch](ongoing-permissions-twenty.md) adds mage fleets, character services, ongoing economy and conflict rewards to the original ruleset. Exact printing identities and retained validation evidence are listed in its worksheets.


## Responses and lifetimes batch

The [twenty-printing batch](responses-and-lifetimes-twenty.md) enables twenty original-rules cards with exact printing guards, native command fixtures, restarted choices and five-layer interaction coverage.


## Choices and lasting effects batch

The [twenty-printing batch](choices-and-lasting-effects-twenty.md) adds exact printing guards, native command/restart fixtures, client choices, independent rulings cases and all five matrix layers.
