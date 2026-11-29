# Admin deck builder implementation plan

An admin can create a Babylon 5 deck, save an unfinished draft, and publish a playable version. A signed-in player can then choose that version for either side of computer practice or for an eligible human or computer seat at a private table. Publication takes effect on the running server. A match keeps the cards and opening its players selected, even if an admin later revises or archives the deck.

## First playable slice

An admin opens **Administration → Deck library**, copies the bundled Human diplomacy deck, gives it a distinctive title, swaps one non-opening card for another enabled printing, and saves. After restarting the server, the admin reopens the draft and publishes it. A regular player opens computer practice, selects that title against the Narn starter, and starts a game. Verify the actual submitted quantities, ambassador and opening in the engine. Repeat with the custom deck on the computer side. This one flow exercises persistence, authorization, validation, discovery and real setup before the editor grows.

## Where the feature connects

- **Library.** Eleven bundled lists live in [seed.json](../tools/default-decks/seed.json). [practice-decks.ts](../apps/server/src/practice-decks.ts) imports them directly, maps exact printings to enabled definitions, creates practice games and caches summaries for the process lifetime. The repository's [default deck schema](../tools/default-decks/schema.sql) and [importer](../tools/default-decks/library.mjs) serve the curation workflow. The schema makes faction unique, and the importer enforces editorial conventions such as exactly 60 cards. Players should be able to choose between several admin decks for the same faction.
- **Selection.** [main.ts](../apps/client/src/main.ts) fetches `GET /practice/decks` for practice and the multiplayer picker. Practice retains the first list it loads. The [gateway](../apps/server/src/gateway.ts) also resolves IDs when players host, join, change decks, add computers and lock the roster. [Faction seating](../apps/server/src/faction-seating.ts) caches faction and ambassador claims by ID. Changing only the listing endpoint would produce decks players can see but cannot start.
- **Rules and recovery.** [The engine](../packages/engine-kernel/src/engine.ts) already handles deck admission and opening selection as separate steps. [The match store](../apps/server/src/store.ts) saves engine snapshots and seat setup metadata. Extend these boundaries so a restored seat can finish setup with its selected list. The [tutorial](../apps/server/src/tutorial.ts) uses specific bundled IDs and the visual demo samples the seed directly.

## 1. Store drafts and published versions

Keep bundled decks under source control. Add an admin-authored SQLite library and expose both sources through one server lookup. Use a server-generated ID namespace for custom decks. A curated deck can be copied into a new custom draft. This keeps the existing starter IDs, tutorial, seed command and reproducible evaluation inputs stable.

- **Logical deck row.** Store a stable ID, one editable draft payload, an edit counter, the current published revision if present, archive state, and creator/editor account IDs and timestamps. Saving a draft after publication leaves the current revision playable. Multiple decks may share a race, designation, ambassador or title. Identify them by ID throughout.
- **Published revision row.** Store the deck ID, monotonic revision, versioned recipe payload, publisher and time. Use a unique deck/revision key and a foreign key to the logical deck. Immutable recipes allow a seat to refer to the exact version it selected. Publish by checking the expected edit counter, inserting the revision and updating the current pointer in one transaction. Make a retry of the same draft version return its original result. Archive removes the deck from new selections and retains its revisions.
- **Recipe.** Persist title, description, ruleset, format, starting race, designations, required package IDs, exact printing IDs and positive whole-number quantities, primary ambassador, optional secondary ambassador and ordered opening printing IDs. Opening slots refer to copies already counted in the list. Copy any existing contextual substitution policy when cloning a bundled deck and show its effect in the editor. Names, artwork, effective definitions, eligibility and totals come from the catalog and rules. Store the versioned recipe as one validated payload per row so saving a list and its opening is atomic.
- **Deployment.** Introduce `DECK_DB_PATH` with an ignored writable local default and Docker default `/data/decks.sqlite`. Run a versioned, transactional migration when opening the database. Back up and restore this file with the match database. Surface a storage failure at startup or on save so a blank replacement library cannot silently mask lost data. An empty first installation should immediately offer the bundled decks. Exercise a redeploy with the same volume.

## 2. Define what “playable” means

Save structurally valid incomplete drafts. An admin can save a 20-card list, missing opening slots or a known unsupported printing and return later. Reject malformed payloads, impossible numeric values, unknown references on input, and excessive request sizes before writing. Preserve an existing recipe for inspection if a later catalog release removes one of its references.

1. Resolve the supported ruleset, format and modules through the package registry. For the first release, offer `published-original-v1` and `original-constructed`, including already-supported faction designations and modules. Derive the effective setup from the trusted registry and verify that the requested designations survive normalization.
2. Resolve each exact printing through the practice resolver. Aggregate alternate printings by engine identity for copy limits. Show the affected printing or field when a card is unknown, disabled or incompatible. For a contextual recipe, validate each distinct reachable resolved list, including its fallback and opening. Preserve the final opponent-dependent resolution at roster lock.
3. Run the same deck validation and setup commands used to start a match against a compatible reference seat in a disposable engine. The normal constructed minimum is 45 including setup cards, and the ordinary limit is three per identity. The chosen ambassador, three different opening types under the standard opening, ambassador-specific exceptions and Non-Aligned secondary selection belong to the engine. The bundled decks' 60-card target, conflict mix and singleton preferences are editorial. See [construction and setup rules](../Babylon5_CCG_Canvas_Rules_Implementation_Spec.md#4-deck-construction-and-setup-rules).
4. Require an opening the saved recipe can actually execute. If a special setup requires an additional player choice, admit it only where the live setup flow can complete it. Use the current authority's result and flag any rule discrepancy separately. For example, the specification allows same-species Non-Aligned secondaries where permitted, while the current TypeScript opening path requires different species. The builder should report the live rejection and avoid introducing a third interpretation.
5. Return field-level issues with a stable code, affected printing or opening slot, and a readable correction. Local counters can respond immediately. Server validation decides publication. Recheck compatibility against the current catalog and final seat lineup at game creation. If content support changes after deployment, flag the published deck as unavailable with a reason and keep its saved recipe editable.

## 3. UI design

### Navigation and deck library

An admin enters through **Administration → Deck library**. A regular player encounters published decks inside **Practice** and **Private table**. The editor has four directly accessible sections: **Details**, **Cards**, **Opening**, and **Review**. A new deck opens on Details with the title focused. A copy or existing draft opens on Cards. Moving between sections keeps the working draft, filters, list positions and selected printing. The admin can save from any section.

The library opens on **Active decks**. Put **New deck** above a searchable list, with filters for faction and status and a separate **Archived** view. Search title or ambassador. Each row leads with the deck title, then ambassador, faction designation, card count and status. Show a small ambassador portrait when available. Keep sorting stable while the admin is browsing. On return from the editor, restore the search and focus the deck they just edited.

- A **Draft** opens for editing. A **Published** row identifies the live revision. If a saved draft differs, display both facts together, for example “Published v2 · Draft changes.” The local “Unsaved changes” indicator belongs inside the editor.
- A **Bundled** row opens a read-only preview with **Make a copy**. Copying opens a working draft with a suggested editable title and all card and opening selections. Its first successful save creates the independent record. Custom decks can also be copied.
- Put **Archive** in the custom deck's actions menu. Confirm with the deck title and the consequence for new selections and existing seats. An archived row shows the retained recipe and revision and offers **Make a copy**. On cancel, return focus to the actions menu. On success, announce the outcome and move focus to the next row.
- With zero custom decks, the bundled rows and **New deck** still provide a starting point. With zero search results, show **Clear filters**. On a failed library request, show **Retry** and retain the query. Distinguish a failed load from an empty library.

### Editor layout

Use the same dark surfaces, type styles, warm focus outline and card artwork as the catalog and practice screens. The deck title and current task have visual priority. Group edition, count and implementation status beside the cards they describe. Pair selection, errors and availability colors with a label or icon. Use real titles during layout work, including “League of Non-Aligned Worlds — Fulcrum Coalition.”

Desktop Cards view, shown partway through editing a copy of the Human starter:

```text
‹ Deck library     Earth Alliance — Diplomatic Corps        Unsaved changes
Details      [Cards]      Opening      Review
───────────────────────────────────────────────────────────────────────────
Card catalog                            Deck list                59 cards
[Name or effect text           ]        Group by type
[Filters]   Enabled for this ruleset    A Rising Power    Opening  [−] 1 [+]
                                        Affirmation of Peace       [−] 2 [+]
Diplomatic Corps        #365   [Add]     Alliance                   [−] 2 [+]
Diplomatic Advantage    #362   [Add]     …
───────────────────────────────────────────────────────────────────────────
Human · Original constructed                         [Save draft] [Review]
```

Compact layout, with the deck list active:

```text
‹ Library    Diplomatic Corps
Unsaved changes
Details    [Cards]    Opening    Review
[Catalog]  [Deck · 59]
────────────────────────────────────
A Rising Power              Opening
Printing #16             [−] 1 [+]
Affirmation of Peace
Printing #38             [−] 2 [+]
────────────────────────────────────
59 cards                [Save draft]
```

Use the two-pane layout when a readable catalog and deck list fit side by side. Start with the catalog's existing 900 CSS-pixel breakpoint and verify fit at enlarged text sizes. On narrower displays, **Catalog / Deck** switches the Cards workspace. Keep independent scroll positions and the deck count visible in both. Use a scrollable full-width sheet for filters and an overlay for inspection. At low viewport heights, let the header compact and the footer reflow above the mobile keyboard. The focused field, last result and save action must all be reachable.

### Details and card editing

**Details.** Present title, short description, starting race and designation first. Below, show the supported ruleset and format by their display names, then applicable modules with a brief description of their effect on setup. Use labeled fields and registry-backed choices. Show which title and description players will see. Race or module changes trigger a readiness check and flag affected selections in place. Preserve the original cards and opening so the admin can repair them.

**Find a card.** Reuse the [catalog's search and filters](../apps/client/src/catalog-filters.ts) and [card inspector](../apps/client/src/card-inspector.ts). Start with eligible printings for the selected ruleset, with **Include unsupported** available for draft planning. Let admins search name or effect text and filter by type, race or edition. Show active filters, the result count, and a clear action. Each result shows name, edition or printing ID, primary type, copies already in this deck and an **Add** control. Duplicate names appear as distinct printings. Selecting the face or name opens inspection. Selecting **Add** adds exactly one copy, updates both panes and leaves the same result in focus for repeated entry.

**Edit quantities.** Group the deck list by primary type and show group totals. Give each row **Decrease**, count and **Increase** controls. Decreasing the last copy removes the row and gives a nearby **Undo removal** action until the next deck edit. Undo restores the previous quantity and opening assignment together. A removal that affects the opening leaves a labeled unresolved slot with **Choose replacement**. Update the total immediately. Surface a fourth copy across two printings as one identity-level issue linking both rows; an admin can still save that working draft.

**Inspect.** Show the chosen printing's artwork, edition, readable rules text and applicable implementation or errata detail. Include the deck quantity and an explicit add action when opened from the builder. Close returns to the same printing and scroll position. A missing image falls back to name, type, edition and text, with editing controls still usable. Keep the existing game's card search usable independently of the editor.

### Opening selection

Organize the screen by where cards go at setup. **Starts in play** contains the primary ambassador. **Starts in hand** contains the ordered opening cards and, when applicable, a separately labeled secondary species ambassador. For the Human starter the preview shows Jeffrey Sinclair in play, with Susan Ivanova, A Rising Power and Not Meant to Be in hand. For the bundled Non-Aligned deck, show Kalika Qwal'mizra in play and Lethke Zum Bartrado in the secondary hand slot. This distinction helps the admin verify setup at a glance.

Selecting an empty slot or **Replace** opens a chooser drawn from the current deck. Show exact printing, primary type and copies available after other opening assignments. Lead with eligible choices, and provide the engine's reason for a rejected choice where available. A selection fills the slot and returns focus there. Provide **Clear** and, for ordered hand slots, **Move earlier / later**. Changing slots never increases the deck count. If the deck lacks a candidate, **Find cards for this slot** opens the catalog with the relevant filter; returning restores the slot being filled. Explicitly choose any newly added card for that slot.

Derive slot counts and exceptions from the supported setup. On a race or ambassador change, preserve compatible assignments, label incompatible ones, and list surplus assignments for explicit removal. When cloning a recipe with contextual substitutions, show the base card, opponent-race condition and fallback, with a matchup preview for both outcomes. For the first release this policy is inherited and inspectable. If an edit invalidates it, identify the referenced printing and offer to restore it or explicitly remove the substitution.

### Review, save and publication

**Review** shows the player-facing title, description, faction, ambassador, opening and full deck count. Follow with the selected rules packages and a readiness result for this exact edit. Group issues under Details, Cards or Opening. Make each issue actionable. For example, “44 cards. Original constructed requires 45. **Go to Cards**” and “A Rising Power is assigned to the opening and has no copy in the deck. **Fix opening**.” Returning to Review after a correction restores the issue list position. Separate pairing-specific restrictions from defects that block publication.

- **Editing.** Show “Unsaved changes” when the local recipe differs from the saved one. **Save draft** accepts an incomplete recipe. While saving, show “Saving…”, suppress duplicate submissions and preserve edits made after the request began. On acknowledgement, show the last saved time. On failure, retain the working draft and offer **Retry save**. Leaving with unsaved edits offers **Save and leave**, **Discard edits**, or **Keep editing**.
- **Validation.** Mark readiness as “Checking…” or “Check required” when the recipe changes. Apply a result only if it matches the current edit. Keep the last known issues identifiable as stale while a new check runs. A validation service failure offers **Retry check** and leaves draft saving available when storage works.
- **Publishing.** On Review, show who will be able to select the deck and which revision is currently live. For a valid unsaved recipe, offer **Save and publish**. For a valid saved draft, offer **Publish deck** or **Publish update**. Publish the exact saved edit that was reviewed. If saving succeeds and publishing fails, show “Draft saved. Publication failed” and offer a publication retry. Success shows the committed revision and **Back to library**. A subsequent edit immediately marks the draft as changed while preserving the live label.
- **Conflicts and interruptions.** On a stale save, keep the local edits and offer **Save as new deck** or **Reload saved draft**, confirming before discarding work. If a publish response is lost, reconcile against the stored revision before reporting the result. If the login expires, prompt for sign-in and preserve the in-memory edit where the session flow allows. A role change disables further admin actions and returns the user to an authorized view.

### Player deck selection

In practice, give **Your deck** and **Computer deck** their own **Choose deck** action. In the private lobby, keep the existing seat ownership and host controls. Open the searchable deck chooser from the relevant seat and name that seat in the heading. Retain familiar ambassador artwork and deck inspection. Put the deck title in searchable, readable text beside the artwork so two decks featuring Jeffrey Sinclair can be distinguished. Use faction, designation, card count, description and opening in the detail view. If two entries still look identical, expose a short stable identifier in their detail views.

Highlighting a deck opens its preview. **Use deck** commits the choice; **Cancel** restores the previous selection. Filter by faction or title and support the catalog growing beyond one page. Explain unavailable pairings beside the affected seat or choice, for example “Human is already selected for the other practice seat.” In a private table, use the server's faction-position and ambassador rules for that roster. If a seat change fails, retain its accepted deck, explain the reason and offer current choices. An already seated deck continues to display its pinned title if archived. A stale uncommitted choice prompts **Refresh choices** and requires the player to choose the replacement. Switching a deck retains the selected computer profile.

### Input, accessibility and UI acceptance

Use canvas for layout and painting and native inputs for caret, selection, paste and IME. Mirror interactive controls into the game's accessibility bridge. Keep reading order aligned with the layout: navigation, active workspace, contextual actions, then save or review. Name quantity controls with the card and printing, for example “Increase Affirmation of Peace, printing 38, currently two.” Announce saves, errors and quantity changes once. Keep a visible focus outline, and move focus to a sensible neighbor when its row disappears.

Tab moves between control groups. Arrow keys navigate focused results or deck rows; Enter inspects a focused card or activates a focused button. Escape closes the topmost inspector, filter or chooser and restores its invoking control. Suspend shortcuts during native text editing and IME composition. Use tap and explicit controls throughout, with a proposed 44 CSS-pixel minimum touch target. A pan or canceled touch scrolls without adding a card. Restore focus, selection and scroll by stable IDs across filtering, resize and redraw. Retain text labels at high zoom and make status changes legible with reduced motion.

Run these walkthroughs through the actual UI during implementation:

1. **New deck on desktop.** Build from empty, save below 45, leave, reopen and finish. Find an exact printing by effect text, inspect its edition, add it repeatedly and remove its last copy. Verify list quantities, type subtotals, total and focus after every action.
2. **Opening repair on a phone.** Copy the Human starter, remove its single A Rising Power, follow the opening error, then undo or replace it. Repeat with the Non-Aligned secondary slot. At a representative 360 × 640 viewport, with the keyboard open and after rotation, exercise search, replacement, save and return to the same row.
3. **Keyboard and assistive technology.** Copy, edit, repair and publish without a pointer. Verify an actual screen reader can distinguish same-name printings and both practice seats. At 200% zoom, check the longest deck title, a wrapped validation message, the inspector close control and every footer action. Repeat with missing artwork and a canceled touch gesture.
4. **Two-admin recovery.** Edit the same saved deck in two sessions. Preserve the second admin's local changes on conflict. Interrupt a save and a publish separately, retry, and verify the displayed draft and live revision against storage. Apply a delayed validation response after another edit and verify it cannot enable publication.
5. **Player discovery.** Publish two decks with the same ambassador. A regular player finds the intended deck, inspects its opening, changes their mind and cancels, then chooses it for practice and an eligible lobby seat. Archive it while another player has the chooser open. Verify the stale-choice message and the already-seated player's retained selection.

Implement the editor's draft, dirty state, selected printing, active opening slot and validation version independently of canvas objects so the same transitions drive desktop, compact layout and accessibility controls. Reuse the existing [catalog screen](../apps/client/src/catalog-screen.ts), [administration entry](../apps/client/src/admin-ui.ts), [practice setup](../apps/client/src/practice-setup-screen.ts) and [lobby picker](../apps/client/src/lobby-faction-picker.ts) at their respective entry points. Render visible catalog results first and release offscreen card textures using the existing catalog patterns. Independently test state transitions and hit areas, then verify the walkthroughs in a browser with realistic library and catalog sizes.

## 4. Connect publishing to actual play

**Admin API.** Add admin-only library/list/detail, draft creation and update, validation, publication and archive operations under `/admin/decks`. Include the expected draft version on changes. Return a conflict for stale writes and validation issues for an unpublishable recipe. Register both the exact path and descendants in [access-control.ts](../apps/server/src/access-control.ts), where unclassified routes default to signed-in user access. Apply the existing session and origin checks, bound request bodies and recheck admin membership before committing a write.

**Player API.** Preserve the [PracticeDeckSummary](../packages/protocol/src/index.ts) contract. Return bundled entries plus each currently published custom revision through `GET /practice/decks`. Use the immutable custom revision's selection ID in the existing string `id` field. The logical ID belongs to the admin editor. This lets existing practice and lobby messages carry an exact choice without requiring another lookup by title or selecting the latest revision implicitly. Player responses contain catalog summaries and existing availability reasons. Drafts, edit histories and admin account IDs stay private.

**Freshness.** Replace the process-lifetime summary cache with invalidation on committed publication or archive and on catalog/rules changes. Key faction-claim caches by immutable selection ID. Refresh practice on entry and preserve selection by ID across refreshes. Refresh deck choices for connected pregame lobbies on library changes so the lobby's advertised choices and the picker agree. A client selecting an already superseded or archived version as a new choice receives a refreshable error.

**Match setup.** Resolve the same selection ID for both practice seats, private host/join, human deck changes, adding or changing computer seats, and roster lock. Retain the accepted revision for an already seated player when the library changes. At lock, resolve contextual slots against all other seats, compose the final manifest, check faction positions and ambassador conflicts, and validate the combined setup before recording a playable match. Keep practice's distinct-race policy and multiplayer's faction-position rules. Preserve human opening confirmation and existing starter/manual setup paths. A failed pairing leaves the roster editable.

**Recovery and replay.** Save the selected revision, displayed title, resolved list and opening recipe with seat metadata as soon as match setup is persisted. This covers a restart after roster lock but before a human submits their deck. Once submitted, restore the authoritative snapshot and use frozen labels and list provenance for replay metadata. Older saves have no custom revision fields and must continue to load through their existing snapshot/legacy path. Match views and replay projections retain their current hand and draw-order privacy.

## Delivery order and release checks

1. **Library boundary and database.** Route the current practice and gateway lookups through the same library, add SQLite storage and migrations, and keep a memory-backed fixture for tests. Compare all eleven starter summaries, faction claims, deck multisets and openings against the present behavior. Save, close and reopen two custom drafts of the same faction.
2. **Publication and first real game.** Implement the admin API, validation, publication and player listing. Exercise the first playable slice through HTTP and the gateway using a temporary on-disk database. Test anonymous and regular-user requests, malformed input, stale edits, repeated publication and failed writes. A failed publication must leave the previous playable revision intact.
3. **Editor and discovery.** Deliver create-from-empty and copy flows, search, quantities, opening, review, save, publish and archive. Test the actual admin and regular-player screens. Publish with practice already open, re-enter, and verify the new title can be selected without reloading the app. Check keyboard-only and phone-size flows.
4. **Multiplayer, restart and rollout.** Have one regular account host with a custom deck and another join with a compatible deck. Repeat with a custom computer seat. Cover conflicting factions, opening ambassador collisions, Non-Aligned setup, contextual fallbacks and an invalid final pairing. Select revision 1, publish revision 2, archive the deck, then start the already-seated game, restart during setup, finish setup and inspect the replay. Verify fresh selections reflect each change and the pinned game uses revision 1 throughout.
5. **Regression gate.** Extend the existing practice, contextual deck, multiplayer lobby, authorization, client picker and replay tests. Include a legal 45-card custom deck, 44 cards, four copies split across printings, an unsupported card, a missing opening copy and a card-specific opening exception. Exercise the supported TypeScript and Rust authority paths for any setup changes. Run `npm run test:decks`, focused Vitest suites and `npm run typecheck`, then the repository validation gate in a fresh editable validation workspace. Verify the production volume survives an image replacement and that restoring a backup preserves both published and draft data.

The feature is ready when an admin can build from an empty list, save and return after a restart, publish, and watch a regular player start both supported modes with the exact selected recipe. The first release assumes a shared admin-managed library. Player-owned decks, text import/export and balance ratings can be specified separately.
