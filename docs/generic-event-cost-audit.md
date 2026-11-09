# Generic event cost audit — 2026-11-09

Meditation's shared `event.draw-2` behavior incorrectly supplied a zero influence cost instead of the printing's 1. The same problem affected other shared event templates. The audit compared all 257 enabled owner event definitions with their executable base costs; it found 15 mismatches, all previously zero. After correction the same audit reports no mismatches. Costs expressed through targets, marks or effect text remain separate from this base-cost comparison.

Corrected prices:

- Accident: 3
- At Peak Performance: 4
- Contact with Shadows: 1
- Contact with Vorlons: 1
- Convincing Words: 2
- Decisive Tactics: 1
- Ego Boost: 1
- Hidden Safehouse: 2
- Internal Strife: 1
- Meditation: 1
- Popular Support: 1
- Psi World: 12
- The Great Maker: 5
- Underworld Connections: 1
- Unrecognized Data: 1

Owner-pool compilation now binds each pure shared event template to its printing's defined price using a priced behavior reference such as `event.draw-2@cost=1`. Every existing consumer resolves the same typed behavior, including affordability checks, action labels, payment, event history and computer-player observations. The underlying effect and base behavior identity remain unchanged. Explicitly free fixture templates retain their original zero price. A generic template with an undefined/invalid printed price cannot be enabled by treating it as free. Bespoke Psi World and The Great Maker receive their explicit printed prices directly; variable/target payments and card-specific exceptions are not overridden.

Evidence: R1, Babylon 5 CCG Psi Corps v1.3b, 10 March 2000, p4, “Influence Cost” identifies the amount required to bring a card into play; pp16/22 describe event play as an action. Owner printing IDs and effective text are preserved in the catalog. C01 distinguishes undefined from zero. Local published errata/Engine changes and the indexed R2 packet contain no cost-changing entry for Meditation; no Engine functional change is applied. No raw card text, artwork, identities or coverage counts were changed.

Regression coverage executes all 15 corrected cards through real command/choice paths, verifies their quotes and actual influence paid, and rejects each with one influence too little without gameplay mutation (a rejection idempotency receipt is expected). Meditation additionally verifies two cards drawn, one influence paid, discard movement and identical snapshot/replay recipient views. Paired tests preserve genuinely free event play at zero available influence, independently priced printings sharing one effect, and undefined costs. The five-layer matrix runs for all corrected printings; negation and owner-pool regressions exercise the shared payment pipeline.

Validation evidence is retained in `.b5-experiments/generic-event-costs-20261109/`, including the editable workspace, source manifest, complete 257-event audit, generated inventory, build/test logs and an authoritative internal-browser QA harness. This is a card/rules validation, not a computer-player match evaluation.

Final validation: production build and typecheck passed; workspace `test:batch` passed 255/255 tests (including all 15 printings' five-layer matrix), summary `.test-results/2026-11-09T12-00-44-846Z-batch-75812/summary.json`. In the internal browser, the actual engine offered “Play Meditation. Influence 1.” With one available influence, clicking that prompt reduced available influence from 1 to 0, increased applied influence from 3 to 4, reduced the deck from 44 to 42 cards, and left two cards in hand after Meditation entered discard. With zero available influence the action was absent; a direct attempted command was rejected, preserving gameplay. Command receipts and screenshots are retained with the experiment.
