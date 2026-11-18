# Remaining twenty-card batch â€” 18 November 2026

This batch implements twenty previously blocked owner printings. Monitored Deal remains blocked and is reserved for last. The other user changes and the separate Monitored Deal plan are outside this batch.

## Cards

- A World Gone Mad (`owner:22`)
- Alien Takeover (`owner:56`)
- Anarchy (`owner:71`)
- Captain Sheridan (`owner:199`)
- Changeling Net (`owner:226`)
- Come Join Us (`owner:249`)
- Conflicting Loyalties (`owner:262`)
- Defense Treaty (`owner:337`)
- Drone Fleet (`owner:414`)
- Fate Awaits (`owner:499`)
- Hidden Agent (`owner:633`)
- Interstellar Alliance (`owner:706`)
- Learn Their Weakness (`owner:784`)
- Mutual Defense (`owner:953`)
- Psychedelic Program (`owner:1159`)
- Reverse Engineering (`owner:1250`)
- Shadow of a Shadow (`owner:1340`)
- Strike at the Heart (`owner:1414`)
- We Think Alike (`owner:1675`)
- You Are Expendable (`owner:1712`)

## Rules and source decisions

The reviewed source stack is R1 v1.3b (10 March 2000), the dated R2 compilation (17 July 2001), and the published-card errata in the 10 November 2006 Engine document. Engine functional-rule changes are excluded. R2 SHA-256 is `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. The online published-card errata page was unavailable during review; the later thematic rulings index supplied no overriding card ruling.

The detailed worksheets are [copy and entry rules](copy-entry-six.md), [conflict control](conflict-control-seven.md), and [remaining tactics](remaining-tactics-seven.md). The experiment retains the dated source entries, raw selected metadata, baseline pool, source-edit history, purge audit, mutation patches, and validation output in `.b5-experiments/remaining-twenty-20261118b`.

Copied definitions are entry-local snapshots. Their physical printing IDs and artwork remain stable. Ordinary-text copying retains the character's printed identity, traits, marks and abilities. Named rotation costs retain their source-name requirement; copying Sebastian does not make a differently named character Sebastian. Full copies use the donor's printed title, type and rules. Drone Fleet retains its own family identity and Drakh loyalty while acquiring the donor's stated printed cost, Military, classification and text.

Reverse Engineering chooses the destination during the Conflict Round. It uses native attachment/faction targeting and the copied enhancement's current definition at resolution, and does not repeat sponsorship payments. A departing or replaced original enhancement or destination prevents that copy. Converted Defense Treaty copies choose fresh political parties. We Think Alike excludes Hidden Agendas before testing their requirements (R2:p50:e1-e2), records its declared agenda snapshot privately, preserves it after the donor leaves, obeys Major-agenda entry protection, and uses normal prior-agenda replacement choices and attachment transfers. Its sponsorship qualification is checked at declaration: applying the general targeting-timing ruling (R2:p11:e7) together with R2:p138:e3, losing an ordinary sponsor prerequisite does not cancel an already lawful copy. Benefit transfer uses current control and agenda-slot protections rather than repeating sponsorship. Copied permanent agenda power retains the actual source entry and printed race.

Changeling Net records the character's action separately from the enhancement's rotation. Both ongoing dependencies, entry generations and the attachment relationship must remain valid. Its sustained Sycophant text transfers the host only after the sustain decision. Shadow of a Shadow does not start a global Shadow War: its native sponsorship/replacement/reveal permission pays ten Chaos and all other requirements. Its private once-use history records the actor and the two physical cards, surviving returns and reentries.

Foreign-fleet permissions preserve physical owner/controller, ordinary action restrictions, native choices and payment. Conflict conversions and delayed contests use generation-bound effect receipts. They do not reverse a game by restoring a prior match snapshot.

Hidden Agent schedules watched declarations before the observer's choice and uses private inspection. A live directed cycle permits ordinary Decline, which requires no conflict choice and can unblock the dependency. It grants no cardless-declaration bypass. Games with no active Hidden Agent keep the ordinary declaration flow.

Fate Awaits replaces printed purge requirements, including forced effects, with complete doubled units. Choices of up to a number of base purge requirements are expanded after selection; explicit all/as-many-as-possible instructions clamp the resulting actual quantity to availability. Internal mark transfers/conversions and rulebook provider teardown retain their own quantities. Serialized allocations distinguish selected actual quantities from base units, and the native receipt uses the actual purge once. The experiment's `fate-purge-audit.json` classifies all 44 original direct call sites and the shared declarative paths.

## Shared regression checks

Outside-attack strength calculation retains the original synthetic return-damage commitment and attack-ability selection. Fixed purge-effect admission becomes stricter only when Fate Awaits actually expands that player's requirement; ordinary zero-mark effects retain their existing no-op targeting behavior. Shadow entry actions preserve The Rangers' existing waiver, and temporary Let the Galaxy Burn sponsorship previews use an isolated projection cache.

The expanded stratified counterpart sample is exercised with actual enhancement targets, distinct new hosts, native declarations, sponsorship prerequisites and event windows. Older subject assertions remain in place; no counterpart is remapped or skipped.

## Validation

The isolated editable workspace and test workspace were created with the repository's experiment CLI, including source assets. Shared dependencies remain sealed. The gate uses all enabled cards as the counterpart pool with the default five actual samples per interacting type. It includes native choices, illegal neighbors, entry/source lifetime checks, restarted choices, and same-engine snapshot/restore witnesses. Two combined mutation variants suppress real effects or reject known-legal actions; their paired baseline failures and exact source restoration are retained.

The existing two-match computer-player diagnostic exceeded its 60-second limit. Sequential CPU-profiled, frozen-source reproductions with fresh replay databases measured 31.51 seconds for the candidate and 29.08 seconds for master, with identical decisions and outcomes. One pair per source does not establish a stable performance change. A slower exploratory pair and the observed timeout justify a specific 120-second test budget; all assertions remain unchanged. Nine CPU profiles completed, with none partial or missing. Five exploratory attempts are excluded from the comparison, including two with incomplete frozen-module provenance. Full manifests, phase timings, memory, seeds, configuration and replay data are retained under the experiment. The accidental exploratory replay append was backed up and removed with all unrelated replay rows verified byte-identical. Validation workspaces now store test replays with each run.

Coordinated validation completed on 18 November 2026 against master `1d0a5042` and the patched Vite 6.4.6 dependencies: **49,461 full-suite tests passed**, with zero failed or pending tests. TypeScript, the deck-library checks and sealed-dependency verification passed. The focused gate passed **1,665 tests**. Both combined mutation variants were detected by a mechanism test and an actual sampled counterpart for **all 20 cards**, and the exact original source bytes were restored. Full validation took 24.53 minutes; per-stage timings and source provenance are retained in `.b5-experiments/remaining-twenty-20261118b`.

The resulting owner pool is **1,699 enabled / 17 blocked / 13 linked published aliases**. All twenty original printed metadata records are unchanged. Monitored Deal remains deferred; the separate user plan and Vite commit are preserved.
