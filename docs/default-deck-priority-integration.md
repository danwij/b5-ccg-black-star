# Deck-priority integration, seed version 11

The fourteen newly enabled cards are now included in every deck identified by the review: 30 singleton inclusions across all eleven decks. Clark also receives two Contact with Shadows. All 32 swaps preserve each 60-card total, ambassador and opening. This is strategy integration, not a measured win-rate improvement.

The previous seed and source hashes, exact substitutions and revised strategies are recorded in [priority-integration.json](../tools/default-decks/priority-integration.json). The card rulings and computer-scoring notes remain the sources for card behavior.

- **human-diplomacy:** Emergency Repairs → Goods and Services (one copy); Debt of Gratitude → Now He's Ready (one copy); Popular Support → Something in the Air (one copy); Level the Playing Field → Power Brokers (one copy).
- **minbari-fleets:** Popular Support → Goods and Services (one copy); Approval of the Grey → Now He's Ready (one copy).
- **narn-war:** Emergency Repairs → Goods and Services (one copy).
- **centauri-shadows:** Hacker → Security Training (one copy); Emergency Repairs → Dark Legacy (one copy).
- **non-aligned-coalition:** Carpe Diem → Rule By the Masses (one copy); Popular Support → League Spokesbeing (one copy); Emergency Repairs → Goods and Services (one copy); Debt of Gratitude → Now He's Ready (one copy); Security Detail → United We Stand (one copy); Popular Support → Something in the Air (one copy).
- **psi-corps-control:** Ego Boost → Drop Your Barriers (one copy); Commercial Telepaths → Reprogramming Team (one copy).
- **drakh-pawns:** Personal Protection → Security Training (one copy); Ego Boost → Drop Your Barriers (one copy).
- **human-home-politics:** Hacker → Security Training (one copy); Mister Welles → Presidential Coup (one copy); Carpe Diem → Contact with Shadows (one copy); Counterintelligence → Contact with Shadows (one copy).
- **minbari-home-warriors:** Support Fleet → Alyt (one copy); Emergency Repairs → Goods and Services (one copy).
- **centauri-home-intrigue:** Hacker → Security Training (one copy); Level the Playing Field → Power Brokers (one copy); Level the Playing Field → Team Player (one copy).
- **narn-home-peace:** Emergency Repairs → Goods and Services (one copy); Debt of Gratitude → Now He's Ready (one copy); Carpe Diem → Something in the Air (one copy); Level the Playing Field → Power Brokers (one copy).

The Minbari diplomacy list did not contain the proposed Emergency Repairs or Debt of Gratitude slots. Its substitutions instead remove Popular Support and one Approval of the Grey; one Approval remains for Grey Council members.

Clark's two Contact with Shadows provide three marks with his starting mark even without Senator Young. The deck still needs four actual Inner Circle characters before Presidential Coup, and retains its opening. The Coup raises Human unrest and the contacts raise global Shadow influence.

Refa retains Knowledge is Power for Team Player. The discount costs ambassador readiness and reduces his abilities by unrest, so the rest of the court must still supply a credible five-point winning margin. Power Brokers separately costs influence rating and can be used by other players.

The Non-Aligned plan is Fulcrum → Rule By the Masses → Safety in Numbers. League Spokesbeing requires another species ambassador already promoted; the former ambassador remains in the Inner Circle. Preserve Rule By the Masses for repeated promotions while its Babylon 5 gate permits, rather than removing it prematurely for draws.

Psi Corps retains Black Omega Squadron, one Commercial Telepaths and two Ego Boost for Lindstrom. Reprogramming Team is a late option with both its eight-influence sponsorship and eight-influence transfer cost. Drakh instead receives a non-Corps sustained Psi enhancement and Intrigue guardian protection.

Goods and Services funds promotions and fleet repairs, not ordinary recruitment or conflict declarations, and does not itself heal damage. Now He's Ready is a retained, conditional promotion whose ordinary-influence buyout should be paid only when worthwhile. Something in the Air needs low tensions and benefits the partner too.

## Validation

All five construction/persistence checks, TypeScript and **173 affected tests / 20 files** pass. All eleven unmodified saved lists pass native admission and opening setup. The persisted SQLite library matches the seed exactly, is version 11, and passes integrity/foreign-key checks.

Twenty-two sequential profiled runs (both seat orders, seeds 233–243) each reach a 160-decision bound: **3,520 accepted controller commands / zero rejections**. All 22 CPU profiles and the readiness profile are complete; phase timings, sampled heap/RSS peaks and checkpoints, configuration, frozen source/dependencies and replays are retained in `.test-results/deck-priority-integration-run-1793964356989`. Runtime and seed hashes match the evaluated source. This is bounded integration evidence, not completed-game or win-rate evidence.

These short matches selected Rule By the Masses and Goods and Services root actions; they did not demonstrate strategic use of every new card. The native/scoring fixtures cover those other card interactions. `card-coverage.json` distinguishes offered menus from selected root actions.

The revised draw sequence invalidated the old assumption that both fleets appear in a single short diagnostic fixture. Two deterministic cases now jointly cover both authorized seats; all scoring assertions remain, and normal versus traced decisions/final states match in each case. Four complete comparison profiles are retained in `.test-results/deck-priority-integration-diagnostics-final-1793964708842`. This is a noninterference check, not a timing comparison.

All **27 final profiles** are complete, with none missing or partial. Earlier preparation and exploratory results are preserved separately: the first generated runner failed before profiling and produced no CPU profile; the first regression run found the outdated fleet fixture. Details and exact paths are recorded in `priority-integration.json`.
