# Validation performed on the Cursor skills package

Date: 16 October 2026. Package version: 1.0.

## Structure and metadata

- All ten skills passed the skill-creation workflow's frontmatter/name validation.
- The collection validator checked 48 source files, local references, Python syntax, JSON templates, code-fence closure and consistent project-contract copies.
- Eight utility tests passed, including malformed/duplicate benchmark input, non-finite latencies, fault accounting, manifest separation, zero-decision records, missing references and invalid skill names.
- The archive builder checked ZIP integrity, safe relative entry names and every listed file's SHA-256 digest. The bundled validator was also run against the exported `.cursor/skills` layout.

The utilities use only the Python standard library. These checks validate this package's structure and tools; they do not establish historical rules correctness or a working game.

## Bounded skill exercises

Two independent coding-agent tasks used the skills with small raw implementation prototypes and no parent conversation. Their test code is temporary evaluation material and is not part of the installable skills.

| Exercise | Observed result | Scope limit |
| --- | --- | --- |
| Rules-engine combat prototype | Corrected damage-threshold double subtraction and sequential return damage; 17 regression tests passed, including boundary cases, invalid-operation rejection and snapshot/replay | Scalar ordinary-damage model only; not a complete game, modifier system or card pool |
| Computer-seat adapter prototype | Removed whole-state/hidden-hand access, used complete legal choices, checked capabilities and stale decisions, and added authoritative-validator integration; 19 contract tests passed | Synthetic decision schema and fake host; no strategic opponent, full-game integration or process sandbox |

These exercises give evidence that the relevant instructions can guide useful implementation behavior. They do not certify every skill, every model, or the actual game. Future code changes still need independent source-backed tests.

## Checks not performed

- Cursor itself was not launched, so discovery, slash-menu activation and editor behavior must be verified after installation in the user's Cursor version.
- No complete Babylon 5 browser game, live multiplayer service or computer opponent was built or benchmarked for this task.
- No UI screenshots, device/browser performance runs, full-card adjudication audit or strategic-strength evaluation were performed.
- The supplied card collection was not inspected; import and per-card coverage remain implementation work.

The specification baseline includes unresolved historical questions. The skills require narrow tracked decisions and supported-pool gating instead of silently inventing answers.
