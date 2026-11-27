# Card protection and preview status

The live engine projection now explains attack protection independently of marks,
printed abilities, tokens and received damage. A single muted blue shield occupies
the portrait's top-right slot. Pawn's existing seal moves to the slot below it
when both are present; the fabric treatment, ability stack, name, rules, bottom
marks and damage labels retain their own space.

The shield gives current flat resistance. A faint question-mark shield indicates
unmet or unknown conditions; a total with a plus indicates additional conditional
protection. Halving, immunity and caps remain separate source types instead of
being converted into a flat resistance total. Different simultaneous participation
contexts use their lowest known resistance, with differing protection marked as
conditional. Attacker-specific exceptions and reactions remain explicit caveats.

The preview has no explanatory status banner. Its existing scrollable rules/status
reader provides protection sources, amounts and conditions on demand.
The card name appears only on the face. Close shares the reader's control row,
and the preview has no Escape hint beneath the card.
The source trace follows the actual attack deductions for intrinsic resistance,
leaders, friendly auras, agendas (including Safety in Numbers), enhancements,
sustained actions and temporary grants. Legacy effects whose stored counter has
no source identity are labelled Temporary protection rather than inventing a card.
Hidden sources are not named; private Inner Circle inputs produce a conditional
explanation rather than revealing a derived numeric count.

While hovering a card, independent screen-space damage labels for other cards
are removed. During modal inspection all board damage labels are removed because
the inspector supplies its own status. Closing the preview reconstructs ordinary
board labels. Applicable effects supplied by other cards remain in the inspected
card's own public face and source explanation.

Forced Impairment's persistent attachment now refers to its agenda using the same
recipient-visible reference as the agenda itself, including when the agenda is
face-down. The internal attachment identity does not change. Attached cards take
precedence over retained conflict-area records and follow their host's displayed
faction when browsing opponents. Native regression coverage crosses cleanup,
Ready, snapshot restore, public/concealed parents and opponent switching.

The Psi Corps rulebook v1.3b (10 March 2000, p. 16) discards an enhancement
with the card it modifies. A conflict still resolves if its target leaves
play (R2 p. 20), so Forced Impairment checks the original target's current
entry before converting. The 28 December 2000 ruling on It Stops Here
(R2 p. 57) allows an existing second attachment to retain the card.

Blanked-text display is derived from the existing rules kernel's blanking check;
it does not substitute neutralization or raw suppression for effective blanking.
Effect text retains its original content and receives a strike on each wrapped
line. R1 v1.3b, glossary “Boldface,” explicitly preserves boldface text through
blanking; those traits remain unstruck. Live status, tokens, external resistance sources and flavour text
remain readable. The scrolling rules reader states that the text is blanked and
carries the same strikes.

Validation evidence is retained in the editable workspace
`.b5-experiments/resistance-shield-20261109b/validation`. The pre-blanking focused
gate passed 165 checks. Desktop and phone inspector layouts, active and conditional
shields, separate Pawn placement, and the source reader were checked in the
internal browser using a validation-only fixture and the production composer.
The phone evidence is `shield-phone.jpg`; the fixture HTML/JS are not shipped.

The full resistance/preview/attachment gate passed **35,363 tests in 636 files**,
with zero failures or skips, plus TypeScript and deck-library checks. Its summary
is `.test-results/2026-11-09T21-28-42-061Z-full-54780/summary.json`. Source hashes
before the later blanking addition are retained in
`.test-results/pre-blanking-source-hashes.json`.

The subsequent blanking addition passed a **157-check** focused batch across the
new metadata, inspector, resistance and attachment cases:
`.test-results/2026-11-09T21-49-21-214Z-batch-78724/summary.json`.
Final TypeScript checks passed. Visual review then identified Pixi's omission of
trailing empty wrapped lines from prefix measurements. The corrected strike
offset and its counterexample passed **29 checks** in `strike-alignment.log`.
The blanked face and reader were rechecked in the internal browser; evidence is
`shield-blanked.jpg` and `blanked-status-reader.jpg`. No damage or blanking rule
was changed by this display feature.
