---
name: b5-ruleset-architect
description: "Design modular Babylon 5 CCG rulesets, formats, expansion mechanisms and versioned card semantics. Use for lobby rules selection, original versus fan editions, optional rules, package composition, policy interfaces, or save/replay compatibility."
---

# B5 ruleset architect

Read [the project contract](references/project-contract.md) and [the compatibility cases](references/compatibility-cases.md). Inspect current policy boundaries and save manifests before proposing new abstractions.

## Separate the selectable axes

Model edition/ruleset, format, optional mechanism and legal card pool independently. Define coherent reviewed presets. Do not treat adding Crusade cards as selecting an entirely different rules edition, or mix selected Engine changes into an original-game preset without naming the deviation.

Classify each change as data configuration, an extension to a declared mechanism, a replacement policy, or a card-semantics override. Use a parameter only when the mechanism is otherwise unchanged. Use explicit policy implementations for different turn flow, civil-war handling, timing or victory semantics.

## Compose deterministically

Declare package ID/version/hash, engine API range, state schema, dependencies, conflicts, supported cards/formats and required client/agent capabilities. Assign one final owner to each mechanism. Reject multiple conflicting replacements unless a reviewed compatibility package resolves them. Never let import order or object spread decide rule precedence.

Keep policy implementations pure and deterministic. Validate phase graph reachability, legal decision schemas, dependency cycles and explicit override targets. Expose semantic phase/action/zone descriptors to the canvas instead of hard-coded round numbers and labels.

Freeze the fully resolved manifest at match start. Revalidate decks and clear ready acknowledgments when lobby settings change. Include manifest, engine and effective-card versions in events, snapshots and replay headers. Retain matching executable packages for active saves.

## Preserve historical behavior

Separate serialization migration from rule migration. Prove a migration preserves replay outcomes and recipient observations; do not update an old game's rules merely because its JSON now parses. Resume with its original package or a reviewed compatible adapter. Never fall back silently to the currently installed default.

Require bot and client capability declarations. A generic choice widget may support a new module; a missing mandatory choice type is a start-time compatibility failure. A bot's legal API compatibility does not prove it understands a different victory condition strategically.

## Validate the boundary

Build fixtures for each shipped preset and important supported combinations. Include forbidden combinations, changed deck validation, conflict policy overrides, original save resumed after a newer package release, and an edition-specific card behavior override. Compare semantic outcomes and visibility, not just package names.

Prefer the narrowest useful interface; do not create a plugin hook for every line of code. Report which policies/data changed, compatibility guarantees, affected saves/cards, and the tests proving the selected configuration actually changes behavior.
