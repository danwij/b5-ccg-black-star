# Documentation

| Doc | Topic |
| --- | --- |
| [card-mechanics.md](card-mechanics.md) | How owner text becomes enforceable card behavior (pipeline, coverage, behaviors, enabling cards) |
| [card-testing.md](card-testing.md) | Five-layer per-card matrix + sampled type-interaction (optional full sweep) |
| [blocked-cards.md](blocked-cards.md) | Index of not-yet-implemented owner cards |
| [generated/blocked-cards.md](generated/blocked-cards.md) | Regenerated blocked inventory (from `npm run triage:cards`) |
| [babylonjs-table-prototype-plan.md](babylonjs-table-prototype-plan.md) | Visual 3D table demo. Launch with `npm run dev:server` and `npm run dev:client`, then choose **3D Table Preview**. It does not apply gameplay rules. |

Product rules and milestones live in `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md` at the repo root.

Primary historical rules text for adjudication: [`rule_books/`](../rule_books/README.md) (`1. B5r13.md` = R1, `2. Enginechanges.md` = RE).

Planned multiplayer format: [Race against race](same-race-team-play-plan.md), two players per race with combined power. It covers house rules, server, match screen and computer players. The rules, server, lobby and match screen are built; computer players help their partner but do not yet win clearly more often.
