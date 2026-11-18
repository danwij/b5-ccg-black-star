# Final remaining card rules batch

Implemented and validated against master `c7fd967` on 18 November 2026. Monitored Deal (`owner:936`) and its associated Psi Arbitrators group (`owner:1148`) are explicitly excluded. The separate user-authored `docs/monitored-deal-plan.md` is outside this change.

## Selected physical printings

- Abandoned (`owner:23`)
- Coincidence (`owner:240`)
- Credit Chip (`owner:295`)
- Draal the Caretaker (`owner:402`)
- Interstellar Corporation (`owner:707`)
- Muddy the Waters (`owner:949`)
- Premonition (`owner:1128`)
- Prolonged Talks (`owner:1138`)
- Puppeteer (`owner:1171`)
- Racial Ties (`owner:1188`)
- Sworn to Shadows (`owner:1438`)
- The Messiah Effect (`owner:1497`)
- The Third Age (`owner:1511`)
- Unstuck in Time (`owner:1604`)
- Valarius (`owner:1614`)

## Source and owner decisions

The source stack is the original R1 v1.3b rulebook (10 March 2000), published-card errata in the local Enginechanges document (10 November 2006), the dated R2 rulings compilation (17 July 2001), and the later rulings index. Engine functional-rule changes are excluded. R2 SHA-256 is `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. R3 was unavailable during this review. The experiment retains individual source worksheets, publication/ruling dates, locators and exact raw selected definitions.

The owner approved Muddy the Waters replacing a conflict through the incoming card's normal requirements, costs and target choices. This is an owner-reviewed interpretation of an unresolved exchange rule, not a newly discovered official ruling.

The owner also approved edition-year approximation and individual promo mappings for missing copyright dates and requested copyright text on rendered cards. [The temporal and copyright worksheet](final-temporal-printings.md) distinguishes estimated metadata from verified scan transcription and describes the physical-printing rule.

The owner clarified Draal's target family as all nine Zathras character printings plus The Family Zathras group: Z'athras, Za'thras, Zat'hras, Zath'ras, Zathr'as, Zathra's, Zathras, Zathras', and Zathras Who Was. Draal can direct public actions legal for the target's actual controller, including support, opposition, attacks and printed activated abilities. The owner rejected sponsorship from another player's hidden hand: the permission does not authorize inspecting that hand or directing a private card choice. No private-holder sponsorship handoff is enabled. This is an explicit owner-reviewed boundary, not a newly discovered official ruling. Ordinary Zathras-character sponsorship discounts, replacement identities and the twelve-character limit retain their character-only scope.

## Shared engine boundaries

Foreign-character action permissions preserve physical ownership and control and distinguish director, action faction, actual acting character, payer and private-choice holder. Native action validation and continuation handling remain authoritative. Private grant frames and action histories are omitted from public reconstruction.

Payment applications retain the actual payer, ordinary/temporary/restricted funding, accepted future debts, action-scoped reductions and reversal provenance. Credit Chip discounts aggregate actual-character action costs. Corporation requires actual lender willingness. Internal payment references remain private, while accepted debt terms and finalized public event applications can be reconstructed.

Copied event effects use an entry-bound effective-definition/application snapshot. Physical identity, printed classification and copyright remain with the copying card. Stored Premonition cards, private replay windows and draft application contexts do not become public merely because their enhancement is visible.

Unstuck in Time separates physical ownership from generation-bound private-zone custody. Its placeholder has no abilities, effect text or actions and is protected from card effects. Exact replacement transfers attachments without transferring acquired extra marks. Valarius faction conversions use semantic fleet recipients rather than attaching one faction enhancement to several physical hosts.

Abandoned filters the source's applicability to the actual recipient. It does not globally blank the source for unrelated cards. Prolonged Talks records resolution totals and creates a distinct future conflict without carrying old participants or outcome flags.

## Validation and promotion

Implementation and validation use separate editable workspaces created with `npm run experiment:workspace`, with sealed shared dependencies and source assets. Each coordinated capture records file hashes before tests run. Tests use run-local temporary directories and replay databases. The raw database and artwork remain unchanged.

Native normal/restarted choices, illegal neighbors, generation/lifetime boundaries, independently expected costs and actual sampled counterpart roles are required before enablement. Each new mechanism must also fail when its effect is suppressed or a known-legal path is rejected, paired against a passing baseline. The final gate remains an unfiltered `npm run test:validate` after focused diagnostics and source restoration.

The final unfiltered `npm run test:validate -- --workers 4` passed: 50,102 tests passed, zero failed and zero pending. TypeScript, all seven deck-library tests and sealed-dependency verification also passed. The full run includes server authentication and storage tests with their required localhost and directory-link permissions. Its recorded duration is 22.07 minutes.

The integrated focused gate passed all 1,396 tests across 69 files, including the fifteen new subjects, four affected legacy matrix subjects, native normal/restart paths, privacy/reconstruction, copyright, server/storage, read-only query behavior and the regressions found during integration. Effect suppression produced 345 expected failures, and rejection of known legal actions produced 345. Every new card failed its native mechanism witness and actual sampled counterparts under both mutations. Original source bytes were restored and verified before the final full gate.

Integration preserves deterministic performer attribution after restore, validates private history before omitting it from plain public simulations, and keeps independent Unsung response payments separate from the original event application. Completed event records include paid sponsorship effects while retaining the source-event and entry budget distinction. Public rival forecasts use native participation without inspecting an opposing hand, and sponsorship previews include actual mandatory action fees.

The fixture audit reports 1,727 enabled definitions (1,714 owner printings plus 13 published definitions), with zero missing fixture references. Owner-pool status is 1,714 enabled, 13 overlay-linked and exactly two blocked: Monitored Deal and Psi Arbitrators.

Detailed configurations, source hashes, source worksheets, mutation edits/restoration hashes, replay databases and validation reports are retained in `.b5-experiments/final-fifteen-20261118`. `final-validation.json` links the final full, focused and mutation evidence. Finalization updates this documentation and removes one trailing blank line from the Zathras family helper; the remaining implementation bytes match the full-run manifest. The exact formatting difference and tested original are retained with the evidence. The separate user-authored Monitored Deal plan is preserved.
