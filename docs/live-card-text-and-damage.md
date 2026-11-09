# Live granted text, conflict damage and action-menu attention

Profile: `published-original-v1`. Reviewed 9 November 2026.

## Granted text

Drakh Entire already bestowed its assistant role through `effectiveTraits`, and the
ordinary assistant commands already consumed that role. The match face only
displayed persistent `acquiredTraits`, so continuous bestowed text was invisible.
Match faces now show the authoritative current traits absent from the printing's
bold text. Normalized query aliases (generic Assistant and Species Ambassador)
are omitted. The catalog printing remains immutable. Older recordings without
effective traits retain their acquired-text display. Hidden cards expose no grants.

The audit covers all enabled explicit text-grant cards and the corresponding
host-trait primitive: Attache (104), Drakh Entire (406), Executive Aide (467),
Greed (601), Join the Corps (736), Newton's Third Law (994), Quartermaster (1181),
Rising Star (1255), The Rangers (1505), and Xenophobia (1709). Native fixtures
cover paid attachments, actual assistance, permanent Nightwatch acquisition,
source blanking/removal, hand visibility where explicitly allowed, and save/load.
The Rangers' ISA grant explicitly reaches cards outside play. Merely being allowed
to act as an assistant (Kirrin and Archaeologist D. Taylor) does not bestow a title.

The corpus also contains Elizabeth Lochley (439), Our Own People First (1050),
and Ranger Training (1201). These remain blocked; their full card effects are not
implemented. This change does not claim they are playable or enable partial effects.
No coverage mapping or raw card text changes.

Authority: supplied exact card text; specification §6.5 and the blanking section;
R1 Psi Corps v1.3b (10 March 2000), “Your Ambassador's Assistant” and “Boldface”;
the dated R2 role/blanking decisions already recorded in
`drakh-completion-five.md`, `assistant-batch.md`, and the home-assistant fixtures.
RE's Engine functional changes remain outside this profile. No new historical
erratum or ruling is inferred from display text.

## Conflict damage

Counterintelligence says “Your characters” and “when attacked.” Its faction scope
already checked the recipient's controller against the faction that activated it.
Two actual defects were found: the reduction also affected return damage to an
attacker, and participation eligibility ignored entry generations and canceled
actions. The shared participant-half-damage calculation now respects attack
direction and live participation. Fleet leaders do not qualify as character
participants; out-of-play recipients cannot retain protection.

The oracle is the supplied Counterintelligence printing plus R1 “ACTION: Rotate
to Attack,” “Damage,” and “Neutralization”: ordinary damage reduces abilities;
accumulated damage is compared against the greatest pre-damage ability, and
excess becomes severe damage when neutralization occurs. No neutralization
formula was changed.

The [R2 packet mirror](https://obj.vassalengine.org/images/b/b1/Rulings.pdf) was
checked on 9 November 2026; its searchable text has no Counterintelligence or
Spin Doctors entry. The published-errata mirror was inaccessible, so fresh R3
verification is not claimed. The local RE contains no named correction for these
cards. R4 was consulted as an index only, preserving the project's source precedence.

Native regressions prove faction isolation, rounded-up incoming half damage,
full return damage, entry/cancellation boundaries, and snapshot continuation.
An exact Brakiri Merchant (165) at its printed 2 Diplomacy is neutralized by an
opposing 3-Diplomacy attacker even when the attacker's faction has
Counterintelligence; the Merchant receives one severe damage and projects zero
Diplomacy. The reported remote survival has not been reproduced from those facts
alone; the remote match state or replay is needed to identify additional effects.

Follow-up: the attacker was identified as Rimush (1252). A native Drakh conversion
using the actual Rimush printing, followed by its attack on the actual Brakiri
Merchant, reproduces the expected exchange with Counterintelligence active for
Rimush's faction: the Merchant is neutralized with one severe damage and projects
zero Diplomacy; Rimush receives two normal damage and projects one Diplomacy.
Both public card projections are asserted. Thus either card can display a value
of one, with different meanings. A face-up Merchant retaining one Diplomacy still
requires the remote state to diagnose. The additional test and related regressions
passed 139 checks in batch `2026-11-09T19-39-40-097Z-batch-20124`; no further
production rule changes were necessary.

## Minimized action menu

The recipient's routine action opportunity marks the collapsed action control
for attention. Both the 3D GUI and lightweight 2D canvas pulse its gold border;
expanding the menu or ending the recipient's opportunity removes the pulse.
Reduced motion keeps a steady gold border. 3D uses the existing render loop;
2D owns and cancels a single animation frame without restarting the global ticker.
The cue does not submit actions, change selection or reopen a collapsed panel.

Browser acceptance: started an isolated local server/client, opened a manual lab,
observed the gold “Your action” control, then passed and observed its disappearance
when Narn became the chooser. The remote password-protected game was untouched.

## Validation fixtures

The final workspace was created with `experiment:workspace --assets`, because the
unfiltered catalog audits read artwork filenames and rulebook inputs. The original
focused workspace's asset-free full run retained its failures as evidence.

Before carrying in candidate code, the asset-complete workspace reproduced 22
failures on the untouched baseline (batch `2026-11-09T19-04-09-973Z-batch-84796`).
Repairs keep the intended assertions: resolve priced generic event references via
`getBehavior`, verify Popular Support's actual printing cost, fund The Great Maker
and Psi World sufficiently for their legal-use fixtures, match replay standing to
the shared support/opposition/required-margin display, and compare projected
tutorial area centers rather than camera-dependent left edges. No gameplay rule
or event price was relaxed to make these tests pass.

The Burnt Out reversal fixture later exposed the same obsolete generic-event
lookup. Its resolved-behavior correction passes all 33 tests in that file.

The final focused batch passed 717 tests in 23 files, including the selected
card-matrix subjects and all new regressions
(`2026-11-09T19-06-02-208Z-batch-89648`). Full validation evidence, candidate hashes
and the workspace's original source/dependency manifest are retained under
`.b5-experiments/granted-text-damage-action-final/validation/`.

Final acceptance: **35,331 tests passed across 631 files**, with zero failures or
skips, including **22,223 card-matrix checks**. TypeScript and the six Node deck
library checks passed. `npm run build -w @b5/client` passed, and the built lobby
was verified in the internal browser at `http://localhost:8787/`.

The unfiltered gate is
`.test-results/2026-11-09T19-16-41-402Z-full-79684/summary.json` within the final
validation workspace. The source integration audit and candidate hashes are
`.test-results/integration-audit.json` and `.test-results/candidate-manifest.json`.
The earlier asset-free failure, untouched-baseline failures and interrupted rerun
are retained separately; they are not represented as successful validation.
