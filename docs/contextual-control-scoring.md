# Contextual control scoring — policy 0.43.0

This pass adds computer-player evaluation for Pain, Drakh Entire, Gestalt and
Concentrated Effort. It changes planning and scoring, not the authoritative card
rules. The agent consumes chooser-authorized native consequence quotes; it does
not execute privileged effects or read actual opposing hands or future draws.

## Current-position benefits

For every card, a catalog weight is only a preference coefficient. The decision
to spend a card, influence or an action must depend on its legal benefit in the
current position and the alternatives being given up. An unsupported consequence
must remain a coverage gap rather than receive a fixed positive play bonus.
This pass adds that evaluation for the four cards below; it does not establish
complete contextual coverage of every implemented card.

- **Pain:** simulate the event and a currently legal granted rotation. Compare
  committed margins, available participation, legal public attack threats,
  sponsorship opportunities, actual influence payment and payer rotation damage.
  Re-evaluate the granted action and its target after the event actually resolves.
  A target at equal highest ability is ineligible under the native predicate.
- **Drakh Entire:** evaluate legal boosts and Inner Circle exchanges, including
  actual Chaos payments, sponsorship, entry generation, sponsor rotation and
  compulsory Chaos transfers. An exchange gains value when it changes useful
  held recruitment, power or live-conflict prospects. A stat increase without a
  useful current consequence receives no automatic bonus. Newly available
  assistant roles continue to use the existing native assistance policy; this
  pass does not solve an arbitrary sequence of future assistance actions.
- **Gestalt:** compare native attack packet damage before and after the event,
  including eligible non-Corps opposing teeps and benefits to foreign members.
  Legal public threats are possibilities, not guaranteed attacks. Damage
  allocation uses current ownership, board value, native neutralization threshold
  and amounts already assigned within the still-pending packet. Unsupported
  non-normal damage packets receive no allocation estimate.
- **Concentrated Effort:** compare the best held-conflict plans within the native
  next-turn declaration allowance before and after the event. Check known
  next-turn bans, existing extra allowances, actual declaration branches, costs,
  native participation eligibility and visible rival opposition. Expire known
  native end-turn effects. Do not invent draws, readiness, healing or successful
  rewards. The forecast conservatively uses surviving currently available
  participants; it is not a full next-turn rollout.

Committed margin changes are distinct from possible future participation. One
ready character's alternatives are not summed across conflicts. Threat estimates
match each attacker and victim once, and alternative recruitment opportunities
are not counted as several simultaneous sponsorships. Current costs, scarce
Chaos and lost readiness count against benefits. Utility coefficients map these
measured consequences to preferences; there is no unconditional positive score
for possessing or playing one of these cards.

## Bounds and information limits

Speculative control previews explore at most twelve native follow-up plans across
up to three sponsors, eight live conflicts, eight held recruits and thirty-two
public attack threats. Optional Pain menus stage one candidate per payer, up to
three payers, using native current participation, attack threats and payment to
order those candidates. Once an action is chosen, its target menu shares one
redacted reconstruction and baseline across every offered native target; it does
not stop at the speculative twelve-plan limit. Public Chaos choices quote at
most eight alternatives through one shared baseline. These bounds restrict
speculative work, not legal actions or game entities. Each candidate world is
independently cloned. Outcomes are withheld on concealed boards or unsupported
mandatory continuations. These search limits can miss better optional plans;
they do not establish optimal play.

Derived stat indexes live only within synchronous read phases. Control previews
reserve native damage packet IDs in a local counter, then advance the world's
counter after the read scope ends. Legality, power and damage can therefore share
one read scope without mutation. Rule effects execute outside it. Current target
validation shares one read scope, and settled
native feature measurements are reused without recalculating the same outcome.
Modifier removal and control changes receive new read scopes. No mutable stat
cache persists across commands or speculative worlds.

Control quotes carry only the power/victory comparison consumed by their scorer;
they do not calculate or copy unused faction-wide ability and mark totals.
Participation-cap and sustained-resistance candidate sources share indexes within
the existing read-only scope. The native effect checks still determine whether
each candidate applies, including cancellation, generation and source departure.
Replacement and aftermath quotes retain their broader outcome measurements.

Native planning traverses public response windows only when their sole option is
decline; it never chooses among counters or inspects unknown response hands.
This is a public hypothetical continuation, not a promise that an opponent lacks
a counter. Deferred native sponsorship actions and their Chaos transfers finish
before the next planned action. Other players' meaningful choices remain
boundaries.

The future-conflict forecast explores at most six held declaration candidates,
up to four public target choices, two participating bodies per candidate and a
4096-node allocation search covering at most three conflicts. It uses half the
largest currently legal visible rival opposition as a stress estimate and
discounts future utility. It supports simple positive native influence/power
conflict rewards, excludes shared participants, and declines when there is no
additional feasible plan. These are deliberately limited estimates, not optimal
play or guaranteed future legality after opponents change the board.

## Telemetry and regressions

The new follow-up and held-recruitment metadata is chooser-only, including when
the target menu itself is public. Other players and spectators receive the
public choices without those private plans. Regressions exercise exchange and
Pain menus from all recipient views.

Ranked options may explicitly identify modeled/unmodeled coverage. The collector
uses that field first and recognizes legacy unmodeled labels anywhere in the
reason. Unsupported generic event effects and agenda comparisons are labelled
explicitly. A modeled but unaffordable replacement is explicitly distinguished
from an unsupported replacement, despite their shared legacy reason text. Drakh
exchanges are attributed to their source card. Both comparative
variants use the same collector, so revised counts are not mistaken for gameplay
changes.

`packages/rules-fixtures/src/heuristic-context-control.test.ts` covers positive
and negative contexts, native payments and effects, rival collateral, duplicate
allowances, expiring boosts, disjoint participants, queued damage, concealment,
hidden-hand invariance, restart and snapshot isolation. Existing complex
replacement and Lords/aftermath regressions cover the shared planning boundary.
The experiment under `.b5-experiments/context-control-2026-11-04/` retains frozen
sources, validation logs, seeds, CPU profiles and sampled heap/RSS measurements.

## Deck knowledge and event opportunities — policy 0.44.0

Every seat observation now carries a reusable deck-knowledge resource. Own
composition is the submitted list minus distinct authorized cards known outside
the deck, counted by ownership rather than control. Unaccounted movements or
extra cards produce explicit uncertainty and conservative count bounds; the
estimator never reconciles those gaps by reading actual hidden definitions.
`remainingDeckKnowledge`, `deckKnowledgeFor` and `firstEligibleProbabilities`
are shared helpers. Conscription and mark-search planning consume this resource.

Native top-card inspection, ordering and bottom-placement effects record only
the inspecting seat's disclosed positions. Public top-card reveals can inform
all seats. Positions survive snapshots, shift down after a top draw,
and are invalidated by shuffles or unobserved deck changes. Main-deck order
assignments pass through one invalidation boundary. Other players' observations
do not contain private inspections, and spectators receive no seat knowledge.
This is conservative positional memory, not a complete opponent-hand inference
system. General unknown deck changes can discard otherwise inferable positions.

Conscription evaluates the native eligibility predicate after its real power and
unrest costs. It materializes hypothetical eligible entries from known remaining
definitions, never from the actual draw pile. Without positional knowledge, the
first eligible definition is weighted by remaining eligible copies. Known top or
bottom positions condition that distribution; unseen positions are estimated as
a random permutation of the remaining composition. Target alternatives are our choices
within one outcome, not extra probability mass. The scorer averages outcomes
rather than selecting the best hidden card. Actual placement menus re-evaluate
the identity disclosed by the native entry prompt and quote every offered target.

Block Progress compares native reachable transfer rewards, public Babylon
transfers and authorized known transfer events before/after its rule. Mixed
rewards retain their unblocked parts. News of Galactic Import compares known
next-turn card/printed declarations for all seats, including our own lost income
and publicly known rival threats. Neither predicts actual opposing hands or
future draws. Native declaration planning stops after its own declaration;
opponents' unknown choices are not silently completed. Future declarations pass
through native reveal/initial-support processing. Conflicts blanked at reveal
contribute no effect-text reward, including already revealed live conflicts.

These bounded estimates use immediate power, permanent income, victory status,
unrest, payments, currently legal participation and visible opposition. They do
not grant a fixed positive card bonus. Winning-position losses are penalized
symmetrically with gains. Mutually exclusive plans contribute one alternative
per seat, and immediate/future use of the same opportunity is not summed.

Bounds: at most 24 eligible Conscription definitions, eight speculative placement
alternatives per definition, two known future declarations per Conscription
outcome, four per seat for News, and eight live conflicts. Unsupported native
entry/mandatory continuations or uncertain composition withhold the optional
quote. Forecasts cover simple native currency/transfer rewards and selected pure
mark/turn-rule operations, not every strategic consequence of every conflict.
They expire known end-turn effects but do not invent readying, healing, new draws
or a guaranteed win. Broader long-term recruit utility remains outside this pass.

The engine omits the unused knowledge resource while constructing a redacted
rules snapshot; ordinary seat/agent observations include it. Transfer alternatives
reuse one immutable before-power measurement. All rule effects and hypothetical
entries still execute through native methods and isolated state copies.

Policy 0.45.0 adds native opportunity quotes for War Footing and Saboteurs.
War Footing executes sponsorship in an isolated public planning world, prices
lost incumbent power and sponsor readiness, and compares reachable current war
income through the same native margin-reward helper used by resolution. It also
compares natively legal held fleet recruitment before/after entry. Fleet utility
uses the existing contextual fleet estimate with the resulting agenda, rather
than a character recruitment bonus. A second Limited copy is valuable only when
it offers a useful, affordable recruitment option with a remaining sponsor.
Rival-owned Limited copies remain blocked by native identity rules.

Saboteurs executes native sponsorship and activation for legal current conflict
targets. Native unrest-derived opposition, altered participation capacity and
reachable simple rewards determine its value. Recruitment, sponsor choice,
activation and target selection share the same quote. Losing our own reward or
spending a needed sponsor can outweigh rival denial; zero/insufficient unrest
adds no fixed positive activation bonus.

These are bounded current-board estimates: up to eight sponsorship alternatives,
eight live conflicts and eight activation targets per sponsor. Unsupported
incumbent agenda mechanisms or native continuations withhold the quote. Saboteurs
requires a supported native reward opportunity for its chosen target; it does
not invent utility for complex capture/damage/inspection effects. War Footing
currently prices held legal fleet options and current war income, not hypothetical
future wars or draws. Foregone future value of unsupported agenda engines stays
unmodeled, so those replacements are preserved. Quotes remain chooser-only;
concealed boards are withheld and private opposing hands/draw order are unused.
Imperial Telepaths draw-and-bottom expectation scoring remains the next pass.

Policy 0.46.0 adds Imperial Telepaths recruitment, activation and mandatory
bottom-card scoring. Native sponsorship and activation apply costs/readiness in
an isolated redacted world. A query-only draw boundary records the native
requested draw/bottom counts without reading an unknown pile. Real gameplay
still executes its existing draw/sacrifice/forfeit and bottom-card handlers.

`drawPairProbabilities` uses the seat's exact remaining composition and observed
positions to enumerate two draws without replacement. Fixed observations outside
the first two positions are deducted from the unknown pool as well. Every pair's
probability mass is retained. Hand utility after retaining the best legal count
is averaged across pairs; the model never selects the best unknown draw.

Native sponsorship prices, identity availability, ordinary-event legality and
next-turn declaration eligibility qualify successor hand options. The ordinary
card-declaration predicate is extracted unchanged for shared use. Current simple
character support is qualified by native participation legality in a read-only
conditional body projection, including current legal supporting capacity.
Prospective recruits are not fully entered/resolved; estimates do not promise
entry-trigger outcomes or every future card interaction. Basic Diplomacy,
Intrigue and Psi bodies use current role demand and diminishing existing capacity;
fleets use the existing contextual fleet estimate. Simple currency events and
simple income conflicts have reviewed utility estimates. Complex text, marks,
ambassador roles and unmodeled Leadership/Military character plans remain
unsupported. Native identity-blocked cards have no current play-option utility.

Other unsupported cards already held are protected from speculative bottoming.
Unsupported future draws contribute zero to the conservative current-option
estimate while retaining their probability mass. Private original-hand provenance
survives the native continuation/restart so actual bottom selection follows this
same policy after the two cards become known. Duplicate modeled options provide
one retained alternative; bottom selection recomputes marginal loss so it does
not discard both useful copies as if each were redundant. The chosen bottom set
is ordered with its more useful cards first, since native earlier choices will
be drawn sooner. Own known bottom positions are retained across successive
placements and snapshots; another player's observations remain private.

Deck exhaustion is priced as unsafe rather than assumed free sacrifice/card
advantage. An empty hand keeps zero of the two drawn cards and earns no filtering
bonus. Recruitment prices the first feasible filter after native entry, rather
than granting a fixed repeatable-engine bonus. The bounded estimate withholds
uncertain composition, concealed boards, unsupported mandatory continuations or
more than 64 remaining definitions. It considers at most eight sponsorship plans,
eight current conflicts and 4096 ordered definition pairs. Generic future discard
resources, complete card synergies and long-term timing are outside this pass.


## Counterintelligence, Quadrant 14 and incumbent agenda comparisons (0.47.0)

Counterintelligence forecasts use native recruitment, activation, legal Intrigue
conflict targets, attack packets, damage rounding and neutralization thresholds.
Only visible, currently legal attacks provide demonstrated protection value.
Existing half-damage effects do not become quarter damage. Entry, activation,
payment and lost defensive readiness are priced at each sponsor/target boundary.
No useful current protection means no fixed recruitment or activation bonus.

Quadrant 14 compares native fleet sponsorship prices before and after adding one
construction token. Savings stop at zero cost, and one token's value is assigned
to one prospective purchase rather than every fleet in hand. Useful held fleets
and the authorized remaining deck resource qualify the saving. Future estimates
use exact composition and conditioned two-draw probabilities without replacement;
unsupported outcomes retain probability mass. Inspected positions may change the
estimate, while actual unobserved order and opposing hands cannot. Up to 24 future
fleet definitions are evaluated; larger pools receive no speculative future-fleet
credit. Future prices are conditional estimates using existing healthy sponsors,
not promises of readiness or native entry-trigger outcomes. Rotation preserves a
sole available defender against an exposed conflict targeting the location.

War Footing now compares Warriors Council, The Path to Peace, Courtly Intrigue,
The Conspiracy Deepens, A Rising Power and Total War as well as the earlier
passive fleet/power agendas. Native before/after measurements include current
power, character abilities/marks as they affect legal participation, attacks,
resistance and useful held recruitment. Comparisons include bounded currently
exposed income opportunities and two known held next-turn declarations, without
inventing draws, healing or readying. A Rising Power's legal five support is
actually activated in the isolated forecast. Existing supported income plans are
not charged a second time through the lost-capacity score.

The native Total War/War Footing reward execution and contested predicate are
shared with resolution without changing their rules. Actual opposing commitments
qualify contested income; automatic opposition alone does not. A visible legal
opposer can supply one native conditional contested branch, with an explicit 50%
participation estimate. This is a policy assumption, not a prediction of player
intent. Only one best income alternative per seat is credited. Unmodeled council
vote opportunities, hidden/major agendas, concealed boards and unsupported native
continuations retain conservative preservation behavior.

All private plan metadata is chooser-only. Fixtures cover native execution,
restarts, unchanged authoritative state/RNG, hidden-state invariance, defensive
opportunity cost, cost caps and conditioning on legitimately inspected cards.

Validation and profiling evidence is recorded in `tools/import/CARD_EVIDENCE.md`
under the 2026-11-04 Counterintelligence/Quadrant 14 entry. The functional checks
pass; repeated native agenda forecasts add a measured cost in the unchanged-trace
case and remain an optimization target.


## Read-scoped forecast optimization (unchanged 0.47.0 policy)

Recruitment queries now share native derived-value and sponsorship-cost indexes
while reading the same fixed planning world. Hypothetical future-card insertions
suspend any enclosing cache, create a fresh read scope, then remove the temporary
instance and invalidate the enclosing scope before returning. Neither the cache
nor speculative cards survive into later commands or mutations.

Economy/protection and agenda comparisons skip the control snapshot's older
character-recruitment list because their separate native recruitment query already
provides the required data. Existing control-card callers retain that list.
Conflict reward forecasts share the same read-only indexes across strength and
participation queries and reuse the already computed legal opposition choices for
the conditional Total War branch. Native activation, participation, payment and
reward mutations execute outside the read scopes. No candidates, decision bounds,
scoring weights, forecasts or native legality checks are removed.

The policy version remains 0.47.0 because the decisions are intended to remain
identical. Frozen runtime hashes distinguish this optimization. Differential
fixtures compare complete private plan metadata against the pre-optimization
engine; paired match traces and per-card telemetry check behavior more broadly.


## Narn character actions (0.48.0)

Narn Agitator activation now compares native before/after power, current conflict
income, legal participation, attack damage and neutralization. The native effect
boosts matching copies in every faction; rival gains are priced with their real
current outcomes rather than counted as our development. Rotating the source can
lose its own participation, attacks or ready-character agenda power. Those changes
are included in the same native world comparison. No useful current benefit earns
no activation bonus, and the native sustained-action lifecycle is unchanged.

At the Ready-round sustain boundary, native per-target ability differences and
neutralization risk qualify the estimate. The bot uses its held conflicts and
exact known remaining composition to estimate future role demand, discounts
unaffected existing capacity, excludes the source's own unusable boost and prices
rival copies with their public role history/capacity. Foreign hands and unknown
deck order are not consulted. This is a bounded role-demand estimate, not a full
joint optimization of every sustain choice or a guaranteed future conflict.

Kha'Mak activation compares actual discounted recruitment routes with native
purchases of the same characters without activation. It considers up to four
held characters whose native affordable price or eligibility improves, with two
legal low-cost sponsorship alternatives each. Native entry, costs, sponsor
rotation, power/rating changes, current income, attacks and losses qualify the
purchase; unsupported mandatory entry continuations withhold the route. One
coupon is assigned to one useful purchase, with its native zero-cost floor and
expiry. Existing discounts, unready sponsors, rivals' opportunities, Kha'Mak's
lost eight Diplomacy and the influence-ten investment policy are included.

This pass deliberately requires demonstrated current purchase value rather than
assigning every recruit a static body value or assuming unknown future draws.
The bot can draw first, then reconsider the coupon against its actual hand.
Long-term recruit value, new leadership assignments, complex unmodeled rewards
and broad future combinations remain outside this bounded forecast.

The action menu shares one authorized baseline between eligible character
alternatives, with a fresh mutable clone for every native branch. The context is
local to that menu and is not retained across commands. Individual/batched,
reordered and post-mutation fixtures compare complete metadata and authoritative
state. Control snapshots omit margin work whose native income forecast already
provides the same consumed information. Attack forecasts and authoritative
legality remain intact. Private character plans are stripped from non-chooser
observations; the sustain descriptor contains only publicly derived target data.

For reviewed primitive non-war currency rewards, the opportunity descriptor also
reports the already committed native margin before optional future support. The
character comparison gives immediate threshold crossings a tempo preference over
an outcome that still needs another supporting action. Complex conditional
rewards and war rewards do not receive that shortcut.

A useful Kha'Mak route is ranked against the actual weighted immediate purchase
option plus its demonstrated incremental native gain. This makes banking an
improving coupon compete with buying immediately, without assigning the coupon a
second generic recruit bonus. End-to-end fixtures require the bot to choose the
activation, then choose and execute the discounted purchase. Other legal actions
can still take priority when they have greater current value.


## Preserve-action readying (0.49.0)

Shal Mayan and Hour of the Wolf now compare bounded native ready-action worlds
against the unchanged authorized baseline. Targets use native Inner Circle,
readiness, payment and prohibition checks. Native preserve-action dispositions
keep prior effects/participation and apply the actual no-repeat conflict guard;
the bot does not add an imagined second contribution to the same conflict.

The private control descriptor adds a `ready` kind and current income plans.
The score compares native power/victory thresholds, one best current income
alternative per seat, other conflict capacities, attack consequences and newly
available recruitment against actual event/ability costs and source readiness.
Income-plan conflicts are excluded from the separate capacity score to avoid
double counting. Recruitment uses `planningRecruitments` with full native
eligibility/identity/affordability, rather than a sponsor-only cost quote. Below
ten influence, those follow-ups retain the existing influence-investment gate.
No fixed positive readying bonus is assigned. Opponent benefits and Shal's lost
opportunities count against the action.

Each source quote shares its baseline across up to eight targets; target menus
re-evaluate the selected target using the same native evaluator. No legal target
is removed. Forecasts use isolated redacted states; no actual foreign hand or
future draw order enters them. Unsupported extra ready-cost choices, concealed
boards and native mandatory continuations withhold optional positive forecasts.
Influence-building, healing and arbitrary subsequent activated-ability chains
are not rolled out as readying follow-ups. Imagined draws remain outside the
bounded current board/held recruitment forecast. The authoritative ready-action
rules and human choices are unchanged.


## Ready forecast reuse (0.49.0, behavior-preserving optimization)

Action menus and ready-target menus now establish a synchronous, actor-specific
read scope. Eligible readying alternatives lazily share one authorized native
baseline and its control, recruitment and current-income measurements. Every
native action/target outcome still receives an independent mutable clone. Both
actor and exact MatchState identity must match before reuse, so a temporary
Engine probe cannot inherit a baseline for a different state. Nested scopes
restore their parent; `finally` clears the scope on normal return and errors.
No baseline or private observation is cached across menus or commands.

Within a settled hypothetical world, ready consequence queries share the
existing derived-stat read indexes. Native effects run outside those scopes;
control measurement only advances its damage-packet identity counter, which is
not a derived-stat dependency. Measurements retain their original native query
order and all conflict, attack and recruitment checks. Candidate limits, target
order, private descriptor fields, scoring weights and agent version are unchanged.

Regressions compare complete independent/shared descriptors, reordered sources
and target reads, full action menus, independent consequence queries, freshness
after damage/rotation/prohibitions/payment/removal/generation changes, nested
actor isolation, exception cleanup and Engine probes with another state. The
paired evaluation additionally requires identical traces, winners, turns and
complete per-card telemetry against the frozen pre-optimization 0.49.0 engine.


## Ambassador offers (0.50.0)

What Do You Want? and Who Are You? now receive chooser-only native forecasts
for the actual faction ambassadors. Each forecast resolves every combination
of eligible remaining responses, up to four responders; a response includes
all public acceptances already recorded. The computer compares its acceptance
and refusal by their worst remaining rival outcome, then selects its preferred
own response. It never assumes that rivals cooperate. Native power, rating,
rotation costs and opportunity loss, damage/neutralization/removal, mark amounts
and elder influence determine the quote. Current victory eligibility uses the
native winner calculation, including Elder Races Triumph, rather than a generic
elder threshold. This is current eligibility, not a promised future victory.

Mark-development demand uses held cards and the observer's remaining-deck
knowledge. Known top cards condition the next draw; other disclosed positions
are excluded from the unknown-top pool. Uncertain composition gets no fabricated
submitted-deck demand. No static positive mark-event bonus is added.

Foreign announced events are resolved with their disclosed identity and actor,
reusing an already public instance. No private instance attributes, foreign hand
contents or future deck order enter the quote. All outcomes use isolated worlds
and the complete native play path. Native public response windows can be declined;
unsupported mandatory continuations, concealed boards, faction elimination or
more than four eligible responders withhold the entire quote. Unsupported root
plays and legacy unquoted acceptances are conservatively unmodeled; legal human
options remain available. No cross-menu forecast cache is retained.

The native offer resolver previously paid a rotation surcharge explicitly and
then called rotateCard, which paid it again. It now pays once through rotateCard
and records the actual ordinary/temporary influence delta for reversal. Personal
Enemies says to apply one influence to rotate its ambassador; no local erratum
adds a second charge. Tests cover exact-budget payment, two stacked surcharges,
temporary influence, reversal, and Stim Addiction's native neutralization.
The native winner-candidate calculation was extracted verbatim; end-turn return,
Shadow War, expiry and turn-advance timing remain in checkVictory.


## Response-scenario preparation reuse (0.50.0, behavior-preserving optimization)

Ambassador-offer action and response menus now establish a synchronous,
actor-specific preparation scope. Duplicate event copies can reuse one authorized
baseline, its power/assets/payment measurements and initial native victory
eligibility. Accept and decline retain independent exhaustive scenario loops,
while sharing that baseline. A foreign event's materialized announcement is
reused only for its exact source and event actor. Both observer identity and
exact MatchState identity must match; nested scopes restore their parent and
finally clears the scope on normal return or error. No world or private
observation is cached across menus or commands.

Baseline and settled-outcome read-only measurements use the existing derived-stat
indexes. All native play, validation, payment, rotation and follow-up effects run
on independent scenario clones, outside their read scopes. Once every outcome
measurement has been copied into the descriptor, its isolated world is consumed
by the final native victory probe instead of cloning the whole table again.
The initial baseline still receives an independent victory clone. A fresh Engine
wrapper resets execution context for each probe. No consumed world is reused by
another scenario or by live play; returned descriptor arrays do not alias the
shared initial victory list.

Forty new tests compare complete scoped and independent descriptors, event copies
and both mark families in reversed order, complete action menus, both foreign
response choices, nested/exception cleanup, actor/MatchState isolation, freshness
after rotation/payment/marks/elder/removal/generation changes, output isolation,
and consumed versus independent native victory probes. The latter cover native
victory, Shadow War, temporary elder influence, surcharge payment, neutralization
and unsupported end-turn returns. Existing scoring weights, response subsets,
unsupported fallbacks and agent version remain unchanged.


## The Long Night and Vorlons Ascendent (0.51.0)

These two aftermaths now quote native consequences for their legal marked
supporters. The root menu considers up to eight targets; after choosing the
card, every native target remains available and its individual quote is
recomputed. The computer compares actual faction mark totals, current agenda
power and rating, native victory eligibility, actual resource payment and
native damage/neutralization/removal. Elder influence uses the existing native
fixed +1 operation, even if the character's mark gain is prevented. Native
permanent elder influence, its lock and Elder Races Triumph determine eligibility;
there is no invented elder threshold or static positive mark/elder bonus.

Held mark-prerequisite progress and a probability-weighted next-draw estimate
use the observer's known remaining composition. Disclosed top cards condition
the estimate; other fixed positions are deducted from the unknown-top pool.
Exhausted copies and uncertain composition receive no fabricated submitted-deck
demand. Progress is a resource/prerequisite estimate, not a promise that all of
a successor card's targets, entry triggers or later timing will be available.

During resolution, only already committed strength counts toward reviewed direct
currency rewards on other unresolved conflicts. The native opportunity engine's
current committed margin replaces its possible Action Round contributions, and
optional agenda activations, new participation, public action chains and
hypothetical attacks receive no credit. Complex rewards and arbitrary future
leadership/resistance plans are outside this pass. Already resolved conflicts
are not resolved a second time. This distinguishes Morden's real increase to a
later committed Intrigue contribution from an imagined extra participation.

Forecasts use isolated authorized worlds and the full native aftermath resolver.
The final winner probe consumes only the fully measured isolated outcome; it
retains the preceding optimization. Actual unknown foreign hands and future
deck order are never used. Quotes are chooser-only. Concealed boards, off-table
targets, unknown end-turn returns and unsupported mandatory continuations withhold
positive forecasts. Off-table support records are conservatively outside the
forecast even if the older native target enumerator still offers them; this
pass does not change authoritative target rules. No card enablement, ruleset,
printed text, costs, target generation or native mark effects change.

Forty new regressions cover native command resolution, useful and useless mark
gains, held/remaining/disclosed/exhausted demand, agenda power, own and rival
elder victory, Shadow War's loss of standard eligibility, fixed elder gifts
with prevented marks, permanent versus temporary elder influence, the native
elder lock, target choice and root bounds, off-table freshness, restart/isolation,
chooser privacy, hidden-state invariance and committed-only resolution scoring.


## Participant ability aftermaths (0.52.0)

Combat Experience, Learning Experience and Older but Wiser now use chooser-only
native consequence quotes for the engine's assigned participant. No new target
choice is invented. The native aftermath resolver determines the permanent
ability change, prevented increases, coupled effects such as VaKal's Intrigue
gain, current power/rating, losses and native victory eligibility. A raw ability
point supplies no fixed positive score.

Current rewards use already committed strength, including existing fleet leaders.
A new committed-only mode in the native public-opportunity query suppresses
hypothetical support/opposition, optional agenda activations and contested-entry
branches. Native war-agenda rewards remain available; already successful
uncontested wars are not priced as newly enabled rewards. Existing query callers
retain their original behavior. Reviewed direct-currency/war reward previews are
bounded to eight current conflicts and withhold unsupported native continuations.

A conditional future estimate runs native end-turn expiry and Ready on an
independent authorized world, stopping before declarations or foreign hand reads.
Only a standard, un-forfeited single free draw with sufficient known deck reserves
is modeled. Outstanding draw obligations, unfinished conflicts, unknown end-turn
returns and meaningful Ready choices withhold this estimate. Ready hand access is
forbidden in this query, so incoming/unknown-hand-dependent Ready effects also
withhold it. No hidden opponent draw, build, sponsorship, healing choice or card
play is assumed. Native automatic Ready effects still execute where supported.

Future plans consider up to four native held declarations and two existing fleets.
A leadership follow-up must be an offered native action **after declaration**;
known extra rotation-payment branches are conservatively withheld. Native
ready-based power/rating lost by leading is included, and branches inflicting
rotation damage or removal are withheld. Current public
opposition and native participation predicates qualify the forecast. It is an
option under the surviving current table and retained known hand, not a promised
next turn. Complex rewards outside the existing direct-currency/war opportunity
model, including unsupported legacy declaration/reward choices, receive no future
credit. General sponsorship improvements and arbitrary multi-action chains are
outside this pass.

The same estimate can use up to eight eligible next-draw conflict definitions from
exact remaining composition. Each hypothetical known definition is materialized
before native Ready, then declared through the real own-seat boundary. Known top
positions condition its probability; other disclosed positions are deducted from
the unknown-top pool. Exhausted or uncertain resources add no guessed benefit;
unsupported definitions retain their probability mass without extra credit.
The better conditional held/expected resource improvement is discounted by half
and bounded; alternative declarations/leadership uses are compared, not summed.
Every mutable scenario remains independent, and the final victory probe consumes
only its fully measured isolated outcome. No persistent cache is added.

Sixty-five regressions cover actual commands, inert upgrades, committed margins,
native leadership, no extra resolution action, held/remaining/disclosed/exhausted
resources, draw forfeits and multiple mandatory draws, draw-before-Ready ordering,
native ready skips/payment/sustain boundaries, prevented increases, native target
assignment, restart/privacy/hidden-state invariance, uncontested war rewards,
A Rising Power, VaKal and declaration-before-lead ordering. Card rules, enablement,
printings and actual human options remain unchanged.

### Two-point participant gains (policy 0.53.0)

Exercises of the Mind (`owner:468`, `aftermath.part-psi-2`) and Into Their Own
(`owner:709`, `aftermath.part-assistant-dip-2`) now use the same native contextual
quote as the three permanent participant improvements above. The forecast runs
native aftermath legality/recipient assignment and settlement, then compares
current power/rating, victory eligibility, committed later rewards and bounded
conditional Ready/known-resource plans. There is no intrinsic two-point stat
bonus. Into Their Own requires the native effective assistant trait; it does not
make every participant an eligible target. Native Psi substitution at resolution
can make Exercises of the Mind useful in an otherwise Diplomacy conflict, while
ordinary Diplomacy strength receives no Psi benefit. Nowhere but Down prevents
the quote from claiming a blocked improvement.

The existing conservative scope remains: unsupported inspection rewards, complex
Psi continuations, future sponsorship and arbitrary multi-action chains receive
no invented reward. The quote measures the actual native outcome rather than
changing these cards' native rules, target selection or enabling status. Missing
safe quotes for these two cards now explicitly report unmodeled coverage.
Twenty-one additional regressions exercise native commands, ability gain lifetime,
useful versus inert/already-sufficient margins, assistant target
eligibility, resolution Psi substitution, Ready skips, prevention, snapshot
restart, hidden-state invariance and chooser-only forecast metadata.

Exercises of the Mind stays attached and supplies +2 current Psi while its
text is active and the host has Psi. The Psi Corps rulebook v1.3b
(10 March 2000, pp. 13 and 18) defines lasting aftermaths and their discard
with the host. The rulings on Dust (7 December 1999, R2 p. 35) and Vorlon
Enhancement (9 April 2000, R2 p. 134) distinguish loss of underlying Psi
from a bonus to existing Psi. The forecast also measures lasting changes from
attachments when evaluating next-turn plans.

### Direct influence aftermaths (policy 0.54.0)

Loss of Face (`owner:831`), What Were You Thinking? (`owner:1682`) and Twisting
the Knife (`owner:1571`) now expose chooser-only native currency-outcome quotes.
An authorized reconstructed world executes the existing aftermath through the
native settlement path and measures real influence/rating, power, payment,
victory eligibility and own asset losses. Only supported public response-decline
continuations settle; unresolved choices or a concealed table withhold the quote.
No printed amount is assumed to be an actual change: native influence floors,
zero-support conditions, initiator identity and required conflict reward history
remain authoritative. An absent quote explicitly reports unmodeled coverage.

The scorer prices actual deltas and changes in native victory eligibility,
penalizes own collateral and payment, and charges the usual card opportunity.
A positive own influence gain before ten receives a conservation penalty unless
the native result wins immediately. This preserves Twisting the Knife at nine
rather than treating reaching ten with the card as meeting the user's preference
to save such gains until ten. At ten the same legal gain can be useful. The quote
does not predict unknown future hands or assign new future-card benefits.
Twenty-nine regressions distinguish beneficial play, a floored loss, self-harm,
actual rival victory denial, destroyed own victory eligibility, missing/reversed
or unrelated reward history, early conservation/immediate finish, snapshot
isolation and authorized observation boundaries. Native card rules and default
decks are unchanged.

### Public event-negation continuations (policy 0.55.0)

Conscription, News of Galactic Import and Block Progress now compare bounded
native public negation response trees before evaluating their effect. The saved
home-deck seed exposed a concrete missing continuation: a ready public Ja'Doc
caused the old settlement helper to withhold Conscription and News quotes.
This was not a failure of their visibility guard or an effect exception.

The new helper resolves the offered native `card-play-negation` select options
in independent authorized worlds, then reuses the existing event consequence
query. Each reply retains its own actual influence payment, rating/power change,
unrest, entry outcome and known opportunities. A negated Conscription gets a
native no-entry case, rather than a fabricated recruit distribution. Native
Sharrukin loss/apply alternatives remain distinct. Response decisions precede
unknown recruit identities; only the later, legitimately revealed placement is
optimized separately for each identity. The scorer maximizes our choices and
conservatively minimizes rival choices, without assuming their consent or
assigning an unsupported response probability.

Enumeration is limited to 64 nodes, depth eight and eight offered replies per
node. Every reply must be supported, otherwise the whole quote is withheld.
Negation sources must be current, in play and face up in the reconstructed world;
private cards and unsupported confirmation/other continuations remain outside
the estimate. Default live rules, response preferences and native choices are
unchanged. Quotes remain chooser-only. These estimates still omit arbitrary
future actions and do not assign a separate fixed bonus to discarding a negator.
Thirty-one regressions cover full native decline/negate commands, both public
negators, own versus rival choice, successive responders, response-before-draw
ordering, native payments, rotated/hidden sources, state/RNG isolation, snapshot
restart, hidden-hand/order invariance and recipient projection boundaries.

### Negation after ambassador acceptance (policy 0.56.0)

What Do You Want? and Who Are You? now retain public native card-negation replies
inside each modeled ambassador-acceptance scenario. The acceptance choices are
made before the native negation window; their effects are applied only if the
event survives. A negated case therefore grants no marks, increases no elder
influence and charges no unexecuted ambassador rotation or rotation surcharge.
Actual native negation payments, lost assets, power/rating and victory eligibility
remain in the measured outcome.

The shared public-response traversal is generic across event-opportunity and
mark-offer DTOs. Our later negation choices use max and rivals use conservative
min, within the existing own-acceptance/rival-acceptance comparison. Native
settlement remains authoritative; default live choices and rules are unchanged.
The existing synchronous ambassador context remains shared across event copies;
response settlements are independent. No cross-command cache was introduced and
no performance optimization is claimed from code sharing alone.

The whole acceptance/negation forest shares a 64-node budget; depth eight, eight
replies per native node and at most four remaining eligible ambassadors remain
bounds. One visible negator with four ready ambassadors has all sixteen
acceptance combinations represented. If every reply cannot be covered, the
entire quote is withheld. Private/hidden sources and unsupported confirmation
flows remain outside the forecast. Old flat quote cases remain accepted. Entire
nested forecasts are chooser-only, including a foreign event's announced-identity
response view. Twenty-four additional regressions cover full native allowed and
negated commands, uncharged canceled rotations, own/rival choices, successive
responders, foreign announcements, all sixteen combinations, budget withholding,
snapshot/RNG isolation and hidden-hand/order/projection boundaries.

### Identical canceled-world read reuse (policy 0.56.1)

The mark-offer forest now reuses final native measurements only when canceled
settlements have exactly the same complete serialized isolated MatchState within
that one quote. Context (actor, mark, catalog, manifest and baseline) is fixed for
the quote. Different influence payments, histories, generations, pending work or
other serialized state changes cannot collide. Successful plays are not cached.
All native reply execution still occurs, and none of the real choices or adverse
branches is removed. A cache hit skips only repeated power/rating/loss/victory
reads on an otherwise disposable identical world.

The local cache holds at most four entries and 524,288 total serialized characters
(about 1 MiB of UTF-16 key storage), plus the small measured DTOs. Larger keys are
not retained. It stores no Engine objects, survives no command, and is never
returned to an observer. Four new regressions prove reuse of a repeated Ja'Doc
cancellation, freshness on another quote, and distinct Sharrukin loss/apply
outcomes. The two-player fixture needs five final measurements instead of eight
for Ja'Doc, and six instead of twelve for rotated Sharrukin. Total new mark tests
are 28. The earlier unoptimized sources/results are retained separately from
final-v2; timing/memory improvements remain measurement claims only after reruns.

### Concentrated Effort replies and Total War agenda comparison (policy 0.57.0)

Concentrated Effort now settles native public negation responses before comparing
conditional held conflict plans. It reuses the bounded public reply tree and
maximizes our choices/minimizes rival choices. Each leaf measures actual actor
payment, power/rating changes and own asset losses; canceled events retain their
native payment and gain no extra slot. Known bans, existing allowances, disjoint
participants, affordable declaration costs and conservative visible opposition
still qualify the extra plan. No native Ready, unknown draw or speculative new
participation is invented. Unsupported after-action choices or private/over-budget
responses still withhold a safe quote. Legacy flat next-conflict quotes remain
accepted. Ten new tests include native decline/negate commands, lost own negators,
Sharrukin payment alternatives, isolation and recipient boundaries.

Total War now uses the native military-agenda consequence query used by War
Footing. Current supported war rewards, conditional held future wars, sponsorship
costs/rotations, actual power/rating changes, recruitment changes and current
control consequences are compared before/after native agenda replacement. Native
Total War income and target loss require a won contested war; visible legal
optional opposition is a conditional contested scenario, never certain income
from automatic opposition. Ambassador Diplomacy reduction, provided Doom and
lost incumbent benefits are applied by the existing engine, not guessed as stat
bonuses. Total War does not gain War Footing's additional Limited fleet capacity.
It receives no generic positive establishment bonus without a demonstrated payoff.

The same whitelist preserves hidden, major and unsupported incumbent mechanisms
and unmodeled council-vote opportunities. This does not claim complete agenda
valuation, future sponsorship chains or unknown conflict rewards. Fifteen new
Total War tests cover real sponsorship/rewards, no-op/uncontested wars, optional
contests, native loss floors, supported/unsupported incumbents, lost A Rising
Power, Limited capacity, snapshot/RNG isolation and hidden information. Default
card rules, decks and live choices remain unchanged.


### Coordinated Fire native joint attacks (policy 0.58.0)

Coordinated Fire now forecasts legal two-fleet/target/conflict plans through native event payment, public negation, attack registration and damage settlement. The outcome tree retains the defender's two return-damage choices; the initiating player prices the least favorable supported public reply. First strike, resistance, native damage conversion, neutralization and leader collateral come from the kernel. Scoring includes immediate power/rating changes, each seat's asset losses, paid rotations and native changes to committed conflict margins. This is a contextual action estimate, not a fixed printed-card weight.

Fleet selection chooses an entire ranked legal pair rather than independently choosing two attractive fleet options that might belong to different plans. Target and return-recipient choices refresh their own quotes. The return boundary rebuilds a narrowly checked joint-attack frame from redacted public cards, public attack histories and current commitments. It does not copy opaque continuations or change generic public-state field classifications. Additional context fields, hidden boards, unsupported meaningful responses, and incomplete settlements withhold the forecast. At most 16 joint attack candidates are considered; an excess withholds the quote instead of silently truncating candidate actions. Each candidate's public response traversal has the existing 64-node/depth-eight bounds. No hypothetical engine survives a menu query.

The 18 new fixtures compare forecasts with actual commands across first-strike combinations, resistance, collateral, negation costs, positive and negative contexts, whole-pair selection, target/return choices, restart, state/RNG isolation, hidden-state substitutions, private projection, opaque continuations and candidate bounds. Native card rules and the published card pool are unchanged.

The saved home-deck diagnostic confirms seven remaining War Footing offers were withheld by the council-vote preservation guard while Warriors Council and a known voting card were available. That comparison still needs a forecast of the lost vote; the guard remains. Diagnostic runs retain separate instrumented source manifests and profiles and are excluded from timing comparisons.

Validation and profiling evidence is retained in `.b5-experiments/remaining-four-2026-11-05/`. The frozen scoring build passed TypeScript, all four deck-library checks and **33,433 tests across 513 files**; focused coverage passed **711 tests across 21 files**. This isolated build preserves the earlier recorder-free harness and coherent dependency aliases; it does not claim validation of unrelated concurrent replay/UI edits. Source/test proofs and all frozen-manifest file hashes were verified; only the canonical engine/scorer/API and their physical aliases differ between timed builds.

Eight sequential, fully profiled games completed **6,946 commands with zero rejections** (10 ms CPU sampling, 1,536 MiB heap cap, 2,500-command/600-second game bounds). Paired workloads were standard seed 230501 rotation 0, home seed 5101 rotation 2, and control seed 5101 rotation 0; fresh candidates were standard 230541 rotation 1 and control 230543 rotation 2. Paired elapsed time was **156.884 to 159.312 seconds (+1.55%)**, CPU **177.875 to 180.656 seconds (+1.56%)**. Home and control traces are identical; the standard trace changed from 1,267 to 1,268 commands, with the same winner. All three paired winners match. The saved standard seed's Coordinated Fire source offers changed from **16 unmodeled/no plays** to **14 modeled/one play**. This demonstrates supported use and completion, not increased playing strength. Fresh candidates did not offer these four reviewed cards; this batch supplies no additional Saboteurs or Counterintelligence coverage.

Paired median sampled peaks were **145.63 to 164.18 MiB heap**, **329.29 to 332.16 MiB RSS**. The five candidate games peaked at **172.71 MiB heap / 371.35 MiB RSS**. Sparse process peaks depend on GC timing; these are not retained-memory or leak measurements. Command apply maxima were **686.84 to 906.33 ms**; the saved standard game's apply p95 was **309.53 to 306.93 ms**. The candidate maximum is seed 230501, turn 33, command ordinal 1165 (`oppose:inst-155:conflict-8468`), followed by menu construction. Approximate 10 ms CPU sampling attributes **459 ms** of that window to Coordinated Fire forecasts, including **320 ms** in control measurements (inclusive categories overlap). Across paired candidate games, Coordinated Fire forecasts account for approximately **3.24 sampled seconds**. Repeated participation measurements inside joint-attack forecasts are a measured optimization target; the low overall runtime change must not hide this tail. The exact window analysis is retained as `largest-command-samples.json`.


### Coordinated Fire participation-read reuse (policy 0.58.2)

Each Coordinated Fire control measurement now shares native participation-text eligibility between support/opposition checks and shares the native live-commitment list across cards in that conflict. The cache key distinguishes the card and conflict objects and ordinary-body versus leader checks. The list remains complete for both participant caps and G'Neb's leader restrictions. Every native branch, payment, return choice and final outcome still executes; the change only avoids repeated reads inside an unchanged world.

A synchronous `try/finally` scope owns these booleans and commitment references. It is dropped before any native action or next forecast world, including on exceptions. Ordinary command validation remains uncached. No serialized-state keys, retained Engines or cross-command invalidation scheme were added. The native command-replay benchmark verifies the complete resulting state and every player/spectator view, in addition to the existing isolation and hidden-state fixtures. Additional tests cover damage, rotation, neutralization, suppression, control, generation, departure, conversion and argument changes, plus G'Neb and Internal Disruptions.

A broader participation-option/ability memo prototype was not retained: the counterbalanced command benchmark showed a +0.60% median change, despite fewer helper calls. Its separate frozen source, tests, complete profiles and memory evidence are preserved as the first attempt. The retained implementation uses the smaller participation-text/commitment scope instead.


The saved turn-33/ordinal-1165 position was replayed in four fresh workers in old/new/new/old order, each with seven repetitions and the first excluded as warmup. Profiling remained enabled at 10 ms throughout, with a 1,536 MiB heap limit. All **28 resulting states and player/spectator views match exactly**, and all four profiles are complete. The 12 measured command times per version have medians **856.38 to 818.78 ms (-4.39%)**. Worker medians were 866.80/853.03 ms old and 825.53/815.21 ms new. This is a modest single-position improvement, not a claim that every command or match is 4.4% faster. Median sampled process peaks in this replay probe were **123.22 to 113.58 MiB heap**, **298.76 to 296.85 MiB RSS**; construction and serialization are included in process memory, and these are not retained-memory measurements.


Final match validation retained **10 games / 9,483 commands / zero rejections** and **10 complete 10 ms match profiles**, plus the four command-probe profiles. Three main paired workloads used standard seed 230501 rotation 0, home seed 5101 rotation 2 and control seed 5101 rotation 0. Fresh candidates used standard 230541 rotation 1 and control 230543 rotation 2. A further reversed new/old pair reran the standard 230501 workload. The 2,500-command/600-second limits and 1,536 MiB heap cap remained enabled. Tests and timing workers did not overlap, and timing workers ran sequentially. Source manifests, physical aliases, workspace/test proofs and raw profile integrity were verified. Only engine/scorer files and their aliases differ from 0.58.0 (the scorer change is its policy version). All paired command traces, card telemetry and winners match; both fresh candidates also match their retained 0.58.0 baseline semantics.

**No reliable end-to-end speedup is established.** The main saved standard pair was **83.386 to 153.072 seconds**. Unchanged projection/decision phases also increased about 1.8x; the profile contains no long sampling gap, and GC sampling accounts for only about 2.9 seconds versus 1.1 seconds old. The cause of this timing anomaly is unproven. It did not reproduce in the reversed pair: **83.855 old / 84.524 new seconds (+0.80%)**, CPU **93.453 / 92.312 seconds**. That pair's apply p95 was **307.54 / 315.28 ms**, maximum **947.92 / 882.79 ms**. All observations remain in the artifacts. Including the anomalous run, total paired elapsed time is **242.394 old / 317.209 new seconds (+30.86%)**. This batch aggregate must not be described as faster. The measured **4.39% improvement applies only to the counterbalanced repeated-command probe**.

Across all four paired observations, median sampled peaks were **156.48 to 156.70 MiB heap**, **370.09 to 367.16 MiB RSS**. Six candidate games peaked at **170.23 MiB heap / 385.52 MiB RSS**. These are sparse process peaks, not retained-memory/leak measurements. All forecast read scopes release their references on exit and exceptions. The final frozen scoring build passed **33,446 tests / 513 files**, TypeScript and four deck-library checks; focused validation passed **724 tests / 21 files**. Unrelated concurrent replay/UI work is outside that frozen validation claim.

Final artifacts: `results-final-v2/`, `repeat-targeted-v2/`, `comparison-final-v2.json`, `combined-final-v2.json`, `verification-final-v2.log`, `benchmark-comparison-v2.json`, source/test proofs and system samples. The optimization was subsequently committed as `e074b74` before the council-vote work below. Reverting the read scope and returning the participation-text body to its direct method removes the optimization without a match-state or replay migration.


### War Footing council-vote comparisons (policy 0.59.0)

War Footing and Total War now compare conditional native council-vote outcomes when replacing an agenda removes the chooser's vacant racial council seat. Ordinary racial seats, seats already represented by an ordinary faction and ISA membership do not acquire an invented lost-seat cost. Known sources are the chooser's held voting events and visible voting sources, including currently initiated, revealed and unblanked conflict rewards. Closed conflicts do not imply another future vote. Opponents' unknown hands and deck order are excluded.

For each supported source, native yes/no/abstain branches run both before and after replacement. The native implementation supplies weighted council totals, forced abstention, actual League ambassador tie breaks, rewards, conflict-income vetoes and redirection. The private conflict reward context is propagated to every speculative branch. A no-discard native vote now avoids an unnecessary hand lookup; votes that really discard still enforce the foreign-hand guard. No native vote rule or authoritative ballot choice is changed.

Scoring prices current power, influence and committed-conflict consequences. It subtracts the greatest possible loss of useful ballot leverage under matching other-player ballots. This is a conservative conditional opportunity bound, not an expected payout, cooperation probability, assertion that a held event will be played, or a future voting policy with knowledge of other ballots. A station-influence change without a current scored benefit receives no flat bonus. Ordinary agenda benefits, recruitment, payment and readiness still compete with this contextual cost. Total War shares the comparison.

The supported subset is deliberately bounded: at most three known vote sources, 512 nodes and 128 settled leaves per source across both worlds, depth 24 and at most 27 full other-ballot assignments. Order is collapsed only without strategic ballot controls, cancellation or ballot-reactive host text; all actual ballots and League continuations remain native. Five-voter forests exceeding the work bound, unresolved multi-side reward callers, ambiguous/shared activations, undeclared future conflicts, unsupported vote actions and hidden boards retain explicit unmodeled fallback. No partial/truncated forest is scored. Only baseline outcome rows are reused across sponsorship payments within one menu; no Engine or cross-command cache is retained. Conditional data stays within the existing chooser-private asset opportunity projection.

Regression fixtures cover native full event plays in both chair orders, native conflict reward resolution, weighted votes, forced abstention, League ties, ordinary/home/ISA eligibility, income vetoes/bans/redirection, meaningful unsupported controls, four-voter completeness, five-voter work limits, state/RNG isolation, restart, chooser privacy and hidden-state substitutions. Evidence artifacts live in `.b5-experiments/council-agendas-2026-11-05/`; the initial pilot and failed test-typecheck attempt are retained separately from the final validation build. Unrelated replay/UI work is excluded from this isolated frozen-build validation claim.


Final policy 0.59.0 validation passed **33,483 tests / 514 files**, TypeScript and all four deck-library checks. This includes **37 new council fixtures**; expanded focused validation passed **1,031 tests / 27 files**. The initial typecheck failure was a test-only narrowing issue after a native method populated `pending`; it was corrected before the final gate. Runtime sources and physical package aliases match the tested/frozen source hashes. Only engine, scorer and rules API files and their aliases differ from 0.58.2. The frozen harness excludes unrelated concurrent replay/UI edits.

The final batch ran **eight sequential games / 6,960 commands / zero rejections / eight complete CPU profiles**, sampled every 10 ms. Each fresh worker retained the 1,536 MiB heap cap and 2,500-command/600-second limits. No timing workers overlapped each other or tests. Paired cases were home 5101 rotation 2, standard 5101 rotation 0 (reversed new/old order) and standard 230501 rotation 0. Fresh candidate home games used 230551 rotation 0 and 230557 rotation 2. Every paired command trace and winner matched. In the saved home game, War Footing's **68 offers changed from seven unmodeled to zero**, with all seven now explicitly tagged as conditional council-leverage comparisons. No War Footing play was selected in that position. The fresh 230557 game supplied 44 modeled War Footing offers, but none needed a conditional council comparison; 230551 supplied no War Footing offers. Standard controls retained 147 modeled Total War offers without a lost-seat scenario. These games establish coverage and completion for the observed gap, not greater playing strength or blanket voting coverage.

Paired elapsed time was **316.946 to 316.616 seconds (-0.10%)**, CPU **338.937 to 336.001 seconds (-0.87%)**. The affected home pair was 108.003 to 108.610 seconds (+0.56%); standard pairs were 41.150 to 40.834 and 167.793 to 167.173 seconds. This is effectively flat in this batch, not an established speed improvement. Approximate inclusive CPU sampling attributes **0.450 seconds** of the affected candidate home game to council comparisons, including 0.334 seconds in native ballot enumeration; inclusive categories overlap. All work bounds and fallback guards remained enabled.

Paired median sampled peaks were **175.07 to 169.26 MiB heap**, **369.26 to 362.79 MiB RSS**. All five final candidates peaked at **173.10 MiB heap / 371.66 MiB RSS**. These sparse process peaks depend on GC timing and do not establish retained memory or leak behavior. Maximum command application was **1813.40 to 1828.27 ms**; the larger standard pair's apply p95 was 647.32 to 631.92 ms, and the affected home pair's was 533.44 to 541.65 ms. The older pilot's unchanged baseline ran the same home trace in 57.138 seconds versus 108.003 in the final batch; projection, decision and command phases all slowed. The cause remains unproven, so cross-batch absolute timings must not be attributed to this scoring change. The final paired observations and the faster pilot are both retained.

The verifier checked all eight raw profiles, frozen manifests, source/test hashes, aliases, exact full-gate results and 148 in-game OS samples. OS sampling saw at least 28.05 GiB free memory and at most 23.96% aggregate CPU; these do not explain the timing drift or measure per-core throttling. Reproduction/evidence: `evaluate-final-v2.mjs`, `results-final-v2/`, `source-proof-final-v2.json`, `test-proof-final-v2.json`, `comparison-final-v2.json`, `verification-final-v2.log`, `evaluation-gate-final-v2.json` and `system-samples-final-v2.jsonl` under the experiment directory. Earlier diagnostics, pilot profiles and the failed test-typecheck attempt remain separate. The council implementation was committed as `31f7a25` before the following card work.


### Jeffrey Sinclair and known-empty Counterintelligence forecasts (policy 0.60.0)

Jeffrey Sinclair now receives a contextual comparison for the tension component of already declared, public war conflicts. Native activation supplies his rotation, influence taxes and current-turn protection. Each relevant war's native tension settlement runs in isolated before/after worlds; native power/rating and current conflict/opportunity consequences determine whether preventing the increases is useful. The calculation includes the readiness lost by rotating Jeffrey. It does not give a fixed value to an ambassador's ability or to a tension point. With no relevant declared war, an explicit small tagged result preserves readiness without preparing the expensive shared speculative baseline. More than eight relevant wars, concealed boards and unsupported native continuations retain the existing unmodeled fallback. The quote remains within the chooser-private character-opportunity field. No speculative Engines survive a menu query.

The prediction is deliberately a conditional declared-war component, not a complete future political policy. It does not assert that every war will resolve before the game ends, assume an unseen opposing card, or price every possible future tension-raising event, aftermath or activation. Positive fixtures cover protection against a rival's current power threshold; negative fixtures cover opposite directions, ordinary/closed conflicts, native caps, an already dominant other tension, existing protection, unavailable sources and no current war. Restart, state/RNG isolation, chooser privacy, hidden-state substitutions, actual native activation/resolution and bounded work are checked.

Counterintelligence's 18 unsupported observations in saved home seed 230557 rotation 2 were all known empty forecasts: the current conflicts offered no legal Intrigue target. The scorer now distinguishes an empty native `economyProtection` array (modeled no current payoff, preserve resources) from an absent forecast (unmodeled, retain fallback). Useful native mitigation scoring is unchanged. Three new counterexamples preserve this empty-versus-unavailable distinction, including a concealed board. The distinction also applies to the same construction forecast interface used by Quadrant 14.

During the rulebook check, a native direction error was found in ordinary war resolution. **R1, Babylon 5 CCG—Psi Corps v1.3b, 10 March 2000, War, printed p.24** (`rule_books/1. B5r13.md`, paragraph beginning “Whenever a War conflict is resolved”) specifies the **target's tension toward the initiator** increases, even when ordinary rewards differ. The implementation specification §9.1/War likewise calls for the target-tension increase; no contrary selected-profile Engine change was found. Previously `bumpWarTension` raised initiator-to-target. It now raises target-to-initiator using native political endpoints, so civil-war factions retain their directed faction IDs instead of a race self-loop. Jeffrey's Minbari-to-Human prevention therefore applies when the target is Minbari and the initiator is Human. The scorer calls this corrected native helper rather than reproducing the tension formula. Six new native tests distinguish both war outcomes, direction, cap, location targets, missing targets and civil-war endpoints. This is an authoritative rules correction, so saved-game traces may change independently of scorer cost.

The earlier council change was committed as `31f7a25` before this work. Experiment artifacts are retained under `.b5-experiments/sinclair-protection-2026-11-05/`. The original instrumented diagnosis completed both saved seeds with complete profiles. A preliminary scorer snapshot and its intentionally stopped full validation remain separate; the final source incorporates the rulebook correction. Frozen validation excludes unrelated concurrent replay/UI edits.


Final validation passed **33,513 tests / 516 files**, TypeScript and all four deck-library checks. Expanded focused validation passed **1,146 tests / 31 files**. Thirty new cases comprise 20 Jeffrey scenarios, three empty/unsafe/incomplete protection cases, six native war-direction fixtures and the opposite-direction Avert Incident counterexample. The existing Avert Incident war fixture was corrected to target-to-initiator direction after it was the sole failure in the preliminary full run; its blocked-increase assertion was preserved and the reverse direction now has its own positive-change assertion. The final empty-result path explicitly detects unfinished entry/activation continuations, so they remain absent/unsupported rather than being relabeled as known zero benefit. Earlier source/test attempts and their reports are retained separately; no preliminary run is counted as the final gate.

The final evaluation retained **10 games / 7,945 commands / zero rejections / 10 complete 10 ms CPU profiles**, including the eight-game main batch and a reversed old/new repeat of the home case. Workers ran sequentially, without tests overlapping, with a 1,536 MiB heap cap and 2,500-command/600-second limits. Saved paired cases were standard 5101 rotation 0, home 230557 rotation 2 (new/old main order) and standard 230501 rotation 0. Fresh candidates were standard 230561 rotation 1 and home 230563 rotation 0. All paired command traces and winners match; these command hashes do not prove unchanged full state after an authoritative rules correction. Sources, physical aliases, source/test hashes, the complete raw profiles and OS samples verified successfully. Only canonical engine/scorer/API files and their aliases differ from 0.59.0. Unrelated replay/UI edits remain outside this isolated scoring-build gate.

Jeffrey's card-level unsupported count across the two unique saved standard games fell **26 to five** (19 to zero at 5101; seven to five at 230501). The remaining five are **generic `lead:` fleet-leadership actions at turn 31**, confirmed by a separate instrumented 1,268-command run with zero rejections, a complete CPU profile and identical commands/cards/winners to the final uninstrumented-harness candidate. They are not withheld activation forecasts or hidden-board cases. Neither saved game nor the fresh standard game selected a Jeffrey activation; useful and redundant protection are exercised by the native fixtures, so these games do not establish a playing-strength improvement. The fresh standard game had 35 Jeffrey offers with zero unmodeled. Generic fleet-leadership scoring is a separate remaining policy gap.

Counterintelligence's saved home case changed **18 unmodeled to zero out of 27 offers**, preserving its one sponsorship and three activations. The known empty hand offer now says no current legal protection/construction opportunity; useful native attack mitigation remains available. The reversed repeat reproduces exactly each version's cards, accepted commands and winner. No additional Counterintelligence exposure occurred in the two fresh candidates. Repeated offers and repeats are correlated observations, not independent strength trials.

Across the four paired observations including the repeat, elapsed time was **217.402 to 231.051 seconds (+6.28%)**, CPU **243.967 to 256.923 seconds (+5.31%)**. The main batch alone was 181.188 to 194.930 seconds (+7.58%). Standard pairs were 43.324 to 41.642 and 89.253 to 89.523 seconds. The home main pair was **48.611 old / 63.765 new seconds (+31.18%)**; projection, telemetry ranking, decision and command phases all differed. Its reversed repeat was **36.214 old / 36.120 new seconds (-0.26%)**, with identical per-version command/card telemetry and complete profiles. Thus the isolated 31% gap did not reproduce; its cause remains unproven, and no general speedup or implementation-regression attribution is supported. The unchanged large standard baseline also ran in 167.793 seconds in the previous batch versus 89.253 now. Keep these observations rather than substituting the favorable repeat. Approximate inclusive CPU sampling in the saved standard games attributes no samples to the expensive Jeffrey `characterOpportunityPreview`; the cheap no-war path avoids preparing that baseline. Character-opportunity samples in the home games include existing other characters and cannot be attributed to Jeffrey.

Paired median sampled peaks were **168.07 to 175.68 MiB heap**, **353.06 to 358.94 MiB RSS**. The six validation candidates peaked at **181.87 MiB heap / 372.52 MiB RSS**. These are sparse process peaks influenced by GC, not retained-memory or leak measurements. Maximum paired command application was **940.27 to 1033.14 ms**. The larger standard pair's apply p95 was 325.82 to 329.88 ms. The local quotes and baseline contexts are released on return; no Engine is retained across menus or serialized into quote data.

Artifacts under the experiment directory: `candidate-source-final-v4/`, `results-final-v4/`, `repeat-home-final-v4/`, `comparison-final-v4.json`, `combined-final-v4.json`, source/test proofs, `evaluation-gate-final-v4.json`, `verification-final-v4.log`, `verification-repeat-final-v4.log`, raw CPU profiles, and both OS-sample streams. The separate guard diagnostic and its frozen manifest, config, log, profile and verification record are named `diagnostic-remaining-*-v4*` / `diagnostic-remaining-source-v4/`; it is excluded from timing comparisons. The initial diagnoses and superseded v2/v3 attempts remain retained. Policy 0.60.0 follows the requested `31f7a25` council-vote commit.


### Fleet leadership, Hedronn and Rathenn — policy 0.61.0 (2026-11-05)

Generic fleet-leading options now compare a native, isolated before/after action rather than a fixed leadership bonus. The quote includes current conflict opportunities, committed margins, ready capacity, native power/rating changes, attack threats, influence expenditure and the character readiness lost by leading. Native fleet characteristics determine whether leadership actually improves the fleet. Outside an active military conflict a limited contextual fleet-reserve term can recognize useful future military capacity, with the source readiness cost deducted. It does not manufacture a reward for an ignored leader ability. Alyt Neroon's leading discount is measured at native legal recruitment prices for actual held cards; an unavailable sponsorship or an empty hand is not credited as a future saving.

Hedronn compares native legal Minbari rotation targets against current conflict support/opposition, near-victory denial, attack danger and his own lost readiness. Rathenn compares the legal faction and signed tension alternatives through native directed-tension changes, power/rating consequences and current opportunities. Root actions, target choices and signed choices use the same forecast metadata. Mandatory choices retain their best legal ranking even when all outcomes are negative. These are current-action plans, not policies that see future hidden cards.

The native Hedronn menu previously offered self-rotation even though paying Hedronn's rotation cost made the rotate-target effect fail. The menu and validator now exclude that already-unexecutable self target, rotated/neutralized targets and actions with no executable target. The existing valid rotation rules are preserved. Lead legality remains native (R1 Lead Fleet and implementation specification section 6.5); this change does not grant leadership to an ineligible character.

Each menu prepares at most one shared authorized baseline for these plans. Speculative worlds derive from `replacementPlanningState`, not actual opponent hands, future deck order or match RNG. Quotes are chooser-only and stripped from other recipients' public choices. No speculative Engine is stored in a quote or retained across menus. More than 16 lead options withholds every lead quote rather than selecting a biased subset. Each activation forest has limits of 48 visited worlds, depth four and 16 settled outcomes. Unsupported meaningful/private/foreign choices, outstanding continuations, hidden boards or consumed RNG withhold the entire quote and retain unmodeled fallback. Native state changes are reevaluated on every projection; no persistent forecast cache is introduced.

Twenty-five new fixtures cover useful and redundant leading, ignored military, live leadership/control changes, actual leading recruitment prices, legality, complete-forest bounds, Hedronn target selection and lost readiness, Rathenn direction and signed power thresholds, mandatory negative choices, privacy, hidden-state substitutions, snapshot/restart stability, unfinished continuations and RNG-consuming outcomes. Existing development fixtures remain unchanged, including the ready-fleet support crossing. Positive native ready-capacity reward crossings are credited only when the native opportunity plans have not already credited that threshold.

Evidence is retained under `.b5-experiments/lead-control-2026-11-05/`. The policy-0.60 diagnostic runs confirmed Jeffrey's and Alyt's remaining lead gaps and Hedronn/Rathenn activation gaps with complete CPU profiles. The two-game pilot retained zero rejections and complete profiles; its saved Hedronn seed changed 727 to 737 commands and 34.337 to 39.471 seconds, with sampled peak heap 187.03 to 140.50 MiB and RSS 356.64 to 354.39 MiB. Behavior changed, so the pilot is not an identical-workload implementation-cost measurement. Superseded source/test attempts are retained. The v3 validation snapshot accidentally captured concurrent Crusade engine edits and is excluded from final scoring claims. Final v4 uses the type-checked v2 scoring runtime, the committed-margin scorer correction and the final 25 fixtures, excluding concurrent replay/UI/Crusade changes. Its source proof's `workspace` field identifies that original scoring snapshot (with the final workspace scorer correction), not the later concurrently edited engine. Tests are separately tied to their final workspace copies.

The first full sweep also exposed an existing Growth in Chaos regression: after raising zero Leadership, leading an already committed fleet was scored as zero benefit because potential ready capacity already crossed the threshold. The scorer now credits the actual committed-margin crossing as well as a potential crossing, without duplicating a threshold already covered by native opportunity plans. All 13 unchanged replacement-development fixtures pass in the focused repair run; the final focused/full gates include them.

Pilot CPU attribution (`pilot-helper-samples.json`) estimates 5.573 inclusive sampled seconds under the new `actionOpportunityOptions` path, including 3.116 seconds preparing the shared authorized context and 2.432 seconds under individual native action previews. These nested totals overlap and are approximate 10 ms samples. They establish a real forecast-computation cost; the pilot wall-time increase cannot be assigned entirely to changed play. The final batch uses the committed-margin repair and is reported separately.

The final isolated gate passed **33,538 tests / 517 files**, TypeScript and all four deck-library checks. Expanded focused validation passed **1,196 tests / 34 files**. Only the canonical engine/scorer/API files and their physical package aliases differ from the 0.60.0 runtime. The evaluator initially failed before creating a game because a saved-seed artifact path had been carried forward with the wrong experiment version; that launcher failure is retained separately as `evaluation-launch-failure-final-v4.log`. Correcting the input path required no game-code change or test rerun.


Final profiled validation completed **eight games / 7,242 commands / zero rejections / eight complete 10 ms CPU profiles**. All workers ran sequentially after tests, in fresh processes with the 1,536 MiB heap, 2,500-command and 600-second bounds. Saved pairs were standard 230501 rotation 0, home 230557 rotation 2 (new/old order) and standard 230561 rotation 1. Fresh candidates were standard 230571 rotation 0 and home 230573 rotation 1. Frozen runtime, physical aliases, source/test proofs, full gate, profile contents and OS samples verified. Each baseline reproduces its prior 0.60.0 accepted command trace, count and winner; all three new versions change play but retain the paired winner. Three saved self-play pairs and two fresh games do not establish playing strength.

The four target cards' saved-pair unsupported decisions fell **20 to zero**: Jeffrey **five to zero**, Alyt **four to zero**, Rathenn **one to zero** and Hedronn **ten to zero**. Rathenn now activates once in the saved standard game; the fresh standard game instead preserves him for opposition. Alyt's saved home case retains his replacement without forcing a lead; the fresh home game selects one Alyt lead and one opposition. Hedronn retains one sponsorship and two opposition actions in his saved game without selecting an activation. Useful and wasteful activation/target cases are therefore additionally demonstrated by the native fixtures, not inferred from an absent activation. Fresh exposure to Jeffrey/Rathenn/Alyt also has zero unsupported decisions. The large standard game selects ten total leads versus six in its baseline; the smaller standard game selects one in both versions. Repeated offers are correlated observations.

Paired elapsed time was **228.875 to 215.258 seconds (-5.95%)**, CPU **247.563 to 242.126 seconds (-2.20%)**, while commands increased **2,671 to 2,778**. Per-pair elapsed times were **171.746 to 151.586**, **37.773 to 40.261**, and **19.356 to 23.411 seconds**. The latter two are about **+6.59%** and **+20.95%**. These are changed workloads, not an implementation speedup. Sparse paired median peaks were **169.69 to 173.11 MiB heap**, **327.11 to 339.26 MiB RSS**. Across all five candidates, peak heap was **180.09 MiB** and RSS **386.08 MiB**. These process peaks are GC-sensitive, not retained-memory or leak measurements. Paired maximum command application was **2,014.44 to 1,055.96 ms**. Apply p95 by pair was **600.33 to 567.76**, **200.51 to 247.43**, and **83.17 to 114.52 ms**; these separate percentiles are not pooled. OS samples reached 47.34% total CPU and retained at least 22.54 GiB free memory; other process activity and timing variability remain possible.

The new computation has a measurable cost despite the lower aggregate wall time. Approximate inclusive CPU samples in the large candidate attribute **41.98 seconds** to `actionOpportunityOptions`, **31.80** to its native action previews and **10.40** to shared-context preparation (nested totals overlap). Within the new menu path, **30.06 sampled seconds** are under native `controlMeasure`, including participation/ability/attack measurements. This is the clearest next optimization target: reuse unchanged native capacity/threat work within one action menu while preserving state-specific effects, private boundaries and complete branch coverage. A persistent cross-menu cache was not introduced. Whole-game `cloneMatchData` sampled time is **12.35 old / 11.67 new seconds** in that pair, so the new path does not justify blaming a cloning regression. The smaller saved standard candidate attributes **3.11 seconds** to the new menu path, accounting for much of its additional **4.06 seconds**. Its accepted commands/count/winner match the earlier pilot candidate, which also ran slower (+14.95% before the committed-margin scorer repair); absolute times vary substantially. Keep both observations rather than averaging unlike revisions or claiming that all slowdown is natural changed play.

Final artifacts: `candidate-source-final-v4/`, `results-final-v4/`, `comparison-final-v4.json`, `source-proof-final-v4.json`, `test-proof-final-v4.json`, `evaluation-gate-final-v4.json`, `verification-final-v4.log`, `system-samples-final-v4.jsonl`, `trace-calibration-final-v4.json` and `large-lead-forecast-cost-final-v4.json`. Raw per-game results retain phases, memory/resource samples, seeds and configuration alongside the eight finalized CPU profiles. Earlier diagnoses, pilot, mixed-source v3 attempt and launcher failure remain separately retained and excluded from final timing totals. No missing or partial profile occurred in the final batch.


### Shared lead-forecast capacity and threat reads — 2026-11-05 (policy 0.61.0 unchanged)

Committed contextual fleet leadership/Hedronn/Rathenn scoring as `841c0fb` before this optimization. The previous large candidate spent approximately 30.06 inclusive sampled seconds under native `controlMeasure` inside the 41.98-second action-forecast path. The optimization keeps every candidate and native check; it shares repeated reads only inside a single immutable native measurement, not between hypothetical worlds or across actions.

Lead-action control measurements and the shared character-context baseline now enter the existing synchronous participation read scope. That scope lazily memoizes native participation ability values by card object, conflict object, role and source ability. This includes the native hypothetical ambassador-opposition context, which is distinct from ordinary support and other conflicts. It also measures the global presence of an active No Compromises restriction once per scope; faction marks, races and the native restriction itself still determine each result. Native attack enumeration shares only outgoing base damage and outgoing bonus by attacker and ability. Strife, opponent-dependent modifiers, resistance, packet effects and neutralization remain per target. Native damage-packet serials advance exactly as before.

Each measurement drops all Maps and flags through the existing `finally` cleanup. Mutations, source replacement/removal, new instances, control/leadership changes and new hypothetical worlds therefore receive fresh reads. No MatchState field, serialized cache, forecast limit, hidden-information boundary, heuristic weight, decision policy version or rules interpretation changed. Other ordinary native command checks execute without an active read scope. The optimized snapshot excludes concurrent replay/UI/Crusade/United Fleet implementation work.

Twenty-three new cases compare complete cached/uncached lead, Hedronn and Rathenn forecasts; capacities and individual target packets; native state and packet counters; role/ability/conflict separation for Peaceful Unification; No Compromises entry/suppression/departure; and cleanup after a packet-measurement exception. Mutation comparisons cover damage, rotation, neutralization, suppression, control, generation, departure, leadership, conversion, current arguments, resistance, marks, unrest, tension, attachments and replacement. Target-resistance differences remain observable while repeated ability/outgoing reads decrease. Existing leadership, replacement-development and coordinated-fire regressions remain included.

Artifacts are retained under `.b5-experiments/lead-forecast-measurements-2026-11-05/`. The baseline is the previously validated frozen 0.61.0 scoring source. `engine-optimized.ts` contains the isolated optimization over committed source; `optimization-review.diff` records its logical changes. Source/test proofs distinguish the isolated engine from concurrently edited workspace files. The first focused run passed 92 tests / four files and TypeScript; expanded validation passed 1,219 tests / 35 files. Final full-gate and profiled results follow below.

Final isolated validation passed **33,561 tests / 518 files**, TypeScript and all four deck-library checks. Expanded validation passed **1,219 tests / 35 files**. Before timing workers started, frozen-source verification confirmed that only the canonical engine and its matching package alias differ from baseline; the scorer, API, catalog, decks and recorder-free profiling harness are identical.


The profiled match batch completed **eight games / 7,349 commands / zero rejections / eight complete 10 ms CPU profiles**. Three baseline/optimized pairs replayed standard 230501 rotation 0, home 230557 rotation 2 (optimized first), and standard 230561 rotation 1. Candidate-only replays used standard 230571 rotation 0 and home 230573 rotation 1; these are previously exercised scenarios, not fresh holdouts. Every game reproduces the prior 0.61.0 command trace/hash, command count, final turn, winners and full card telemetry, including positive/unmodeled counts. The harness does not provide a terminal-state hash; complete fixture quote/state comparisons supply additional preservation evidence. Runtime, aliases, source/test proofs, full gate, profile contents and OS samples all verified.

The user confirmed concurrent work competing for CPU during this experiment. **Whole-match timing is provisional and does not establish a speedup or a regression.** Paired elapsed time was **257.286 to 331.568 seconds (+28.87%)**, process CPU **283.375 to 366.689 seconds (+29.40%)**, with **2,778 commands on each side**. Individual pairs were **190.417 to 229.111** (+20.32%), **43.708 to 79.915** (+82.84%), and **23.161 to 22.542 seconds** (-2.67%). Preserve all observations. CPU time discounts time when a process is not scheduled, but CPU frequency, shared caches/memory bandwidth, helper-thread work and GC still affect it; it is not a perfect hardware-independent correction. Sampling likewise does not remove contention. In the large pair, the new menu path sampled **57.23 to 62.38 seconds** while the whole game slowed more; No Compromises restriction checks sampled **5.32 to 1.90 seconds**. These component observations support reduced work but are not an uncontended whole-game estimate. OS CPU samples peaked at 54.59% across 20 logical processors with at least 23.74 GiB free memory; partial overall utilization does not imply an uncontended worker.

Paired median sampled peaks were **190.42 to 178.72 MiB heap**, **343.09 to 336.38 MiB RSS**. All five optimized workers peaked at **193.24 MiB heap / 394.30 MiB RSS**. In the large pair, heap fell **191.06 to 180.91 MiB** while RSS rose **384.71 to 394.30 MiB**. These are sparse, GC-sensitive process peaks under concurrent load, not retained-memory or leak measurements. Maximum paired command application was **1,851.75 to 2,161.11 ms**. Apply p95 by pair was **737.53 to 1,017.21**, **268.16 to 495.03**, and **109.23 to 97.59 ms**; retain them as observed rather than pooling percentiles or attributing contention to code.

To reduce scheduling drift, a second **same-process interleaved fixed-state benchmark** loads both frozen kernels in one worker, warms each mode/variant, and alternates six ABBA/BAAB quartets per mode. Each short block performs the same adaptively selected number of calls. The three modes measure capacities plus threats, threats with all margins already covered, and a complete lead forecast. The seeded synthetic board contains eight conflicts, 16 ready characters and four committed targets. Counters are measured in separate untimed passes; both variants produce byte-equivalent JSON outputs, and native state is unchanged after resetting only the deliberately reserved packet serial. Every temporary read scope is gone afterward. Explicit GC occurs outside measured blocks; its work and warmup/counter passes remain visible in the raw profile. The successful run retains **72 timed blocks and a ninth complete 10 ms CPU profile**, config, benchmark/helper source hashes, memory checkpoints and output/state hashes.

Deterministic native work per complete lead forecast fell from **1,568 to 404 actual participation-ability calculations (-74.23%)**, **594 to two global restriction scans (-99.66%)**, **64 to 16 outgoing base-damage calculations (-75%)**, and **544 to 264 uncached participation-text reads (-51.47%)**. The restriction predicate itself still runs 594 times: only its repeated global-presence scan is shared. These counts do not depend on available CPU time and demonstrate the intended optimization without weakening checks.

For complete lead forecasts, **all six interleaved quartets favored the optimization**: their paired wall ratios imply **8.77% to 18.69% improvement**, with **14.99% median paired reduction**. Separate unpaired per-block medians were **23.72 to 22.05 ms per forecast** (about 7.1%); these different aggregations must not be conflated. Capacities-plus-threats had a **22.10% median paired wall reduction**, again favorable in all six quartets. The threats-only mode remained noisy (**+3.98% median paired wall change**, mixed signs), despite base calculations falling 32 to eight. Process-CPU quartet ratios were also noisy: lead median -3.35%, capacities/threats -4.10%, threats-only -12.16%, with mixed CPU signs. The blocks reduce long-run drift, not all scheduling/frequency/GC interference. This is a fixed-board, operation-level improvement, not a measured universal match speedup. Shared-process heap/RSS includes both kernels; use the separate worker peaks for version memory comparisons.

Artifacts under `.b5-experiments/lead-forecast-measurements-2026-11-05/`: `candidate-source-final-v1/`, `results-final-v1/`, source/test proofs, `evaluation-gate-final-v1.json`, `comparison-final-v1.json`, `verification-final-v1.log`, OS samples and all eight match profiles; plus `interleaved-fixed-state.ts`, its config/provenance/result/comparison/checkpoint files, and `interleaved-fixed-state.cpuprofile`. The interleaved benchmark ran only after the match batch finished. For future sequential repeats, `node .b5-experiments/lead-forecast-measurements-2026-11-05/rerun-interleaved.mjs` verifies the retained benchmark hash, creates a fresh timestamped script/results directory, records launch/helper provenance and uses the same exposed-GC, 1,536 MiB and tsx flags. It preserves the original source and every original result. All nine profiles finalized successfully. These measurements were taken before committing the optimization, following scoring commit `841c0fb`.


### Mary Ann Cramer and Lord Valo — policy 0.62.0 (2026-11-05)

After the read-sharing optimization was committed as `7425a80`, the five distinct saved 0.61 games still reported Mary Ann Cramer (14 unsupported offers) and Lord Valo (eight). Their printed abilities now use the existing bounded native action-opportunity forecast and contextual utility rather than a fixed value for a tension point or mark. Mary compares whose directed tension to change, the destination faction and both signs. Valo compares legal controlled characters and removable marks, including both rotations, native power/rating changes, current conflict capacity/committed margins, attack threats and actual legal held-character/fleet recruitment costs. Losing a useful mark or an available sponsorship is a cost; removing an otherwise irrelevant mark has no assumed reward. No unseen cards or future draw order are used.

Action, target, destination, signed and mark-selection stages use native continuations. Before costs are paid, selected-stage forecasts rerun the selected action once in an isolated authorized world; they do not charge a rotation twice. Public choice labels stay public, while forecast metadata and held recruitment information remain chooser-private. Complete forests only are scored: Mary permits at most 32 settled outcomes and 96 action-choice nodes, covering all 24 direction/sign leaves at a four-player table. A five-seat 40-leaf forest is withheld as a whole. Other action forecasts retain 16 outcomes / 48 visited worlds, including Valo; all retain depth four. Unsupported meaningful, private/foreign or RNG-consuming continuations and concealed boards retain unmodeled fallback. All per-world native read sharing from the prior optimization remains in place; no forecast Engine survives a menu.

**Native tension correction.** `adjustTensionBetweenFactions` previously wrote faction-ID pairs even for ordinary different-race players, producing a parallel rating that ordinary race-tension checks could ignore. It now uses the existing political endpoints for different races, and distinct faction IDs for same-race pairs even before civil war. R1 v1.3b (10 March 2000), printed p.7 “Set Tension Tokens”, explicitly distinguishes each directed race rating; its Dual Races “Tension and Unrest” section on p.29 gives separate same-race faction ratings that can lead to civil war (p.30). Project specification sections 3/4.3 and enforced clarification C50 agree that tensions are directed and bounded 1–5. This is a storage/reader consistency correction, not an Engine-profile dual-race rewrite. The 2006 RE functional changes are not applied to `published-original-v1`. No Mary-specific entry was found in the July 2001 rulings packet or local published errata; the remote published-errata page was inaccessible during this check. New native command fixtures distinguish ordinary keys, unchanged reverse direction, same-player rejection, caps, existing protection, same-race factions outside civil war and civil-war endpoints. The scorer invokes the corrected native effect rather than reproducing tension arithmetic.

Valo's native removable-mark predicates remain authoritative. The [July 2001 rulings packet](https://obj.vassalengine.org/images/b/b1/Rulings.pdf#page=66), “Lord Valo” entries dated 2000-04-09 and 2000-02-25, supports removal opening Vorlon recruitment after Shadow marks are gone and treats removal as purging under Ulkesh Kosh's prohibition. Tests cover actual held marked recruitment opening, the native prohibition, differing mark utility, two rotation surcharges and the loss of useful power marks. There is no blanket bonus for removing Doom or preserving Destiny.

Thirty-six new cases cover complete four-player choices, useful/pointless/adverse tension changes, faction direction and key boundaries, Valo's target/mark selection, actual execution, legal mandatory negative choices, taxes, eligibility, oversized forests, snapshot/restart, privacy, hidden-state substitutions and meaningful/RNG continuation guards. The early focused run passed 84 tests / three files. Expanded final validation passed 1,255 tests / 36 files. An initial full gate stopped at a test-only TypeScript assertion that read metadata from the internal choice interface; the assertion was moved to the typed public projection. No game code changed for that repair, and the v1 attempt is retained separately.

The coherent final snapshot is `.b5-experiments/mary-valo-2026-11-05/candidate-source-final-v2/`, with source/test proofs, configuration, phase/memory checkpoints and raw CPU profiles retained alongside results. Only the canonical engine/scorer/API and their physical aliases differ from the frozen optimized 0.61 baseline. Concurrent replay/card implementation changes remain excluded from this scoring-build gate. Concurrent CPU work was explicitly confirmed by the user, so elapsed/CPU comparisons are descriptive and provisional; changed card use also changes match workloads. Timing workers run sequentially after tests, always with profiling enabled, 10 ms sampling, a 1,536 MiB heap cap and 2,500-command/600-second limits.

Final isolated validation passed **33,597 tests / 519 files**, TypeScript and all four deck-library checks. Expanded validation passed **1,255 tests / 36 files**. Final v2 runtime/test/alias hashes verified before the sequential match batch; the initial v1 type-check failure remains separate and supplies no final-gate or timing evidence.


Final evaluation completed **eight games / 7,603 commands / zero rejections / eight complete 10 ms CPU profiles**. Saved pairs were standard 230571 rotation 0, home 230573 rotation 1 (new/old order) and standard control 230501 rotation 0. Fresh candidates were standard 230577 rotation 2 and home 230579 rotation 0. Each baseline reproduces its prior optimized-0.61 command trace, count, final turn, winner and full card telemetry. All paired winners match. The standard target case and large control retain identical accepted command traces; the home target changes 1,129 to 1,141 commands. Frozen source, aliases, test proofs, full gate, raw profiles and OS samples verified successfully. No final profile is missing or partial.

Mary's saved unsupported card decisions fell **14 to zero** (13 at 230571 and one at 230573), and Valo's **eight to zero**. These are grouped card decisions, not a count of every individual unsupported action option. Mary retains her sponsorship without activating in the first standard game, then selects two activations plus one support in the home replay. The fresh home game supplies 32 Mary offers with zero unsupported and two more activations. Valo retains his sponsorship, opposition and support in the saved home game without activating; useful mark removal is established by the native conflict/recruitment fixtures, not by forcing a play. The fresh games supply no additional Valo exposure. Neither this limited self-play sample nor the matched winners establish improved playing strength. Remaining observed flags across the five distinct candidates are Lennan (six) and John Sheridan (four); this is not a full-pool audit.

Paired elapsed time was **247.385 to 281.364 seconds (+13.74%)**, CPU **276.111 to 311.422 seconds (+12.79%)**, with **3,152 to 3,164 commands**. Per-pair times were **28.456 to 34.185**, **83.008 to 113.765**, and **135.922 to 133.414 seconds**. Concurrent CPU work and changed play keep broad timing attribution provisional, but the new forecasts add real computational work. In the identical-trace Mary standard pair, inclusive sampled action-menu forecasting rises **3.27 to 9.30 seconds**, largely within native per-action previews (**2.29 to 8.32**); shared baseline preparation stays **0.98 seconds** in each version. Native control measurements rise **3.22 to 7.58 seconds**, cloning **2.31 to 3.50**. The new home menu-forecast path is **36.17 versus 8.90 sampled seconds**, with additional stage preparation **1.61 seconds**; this includes changed play and both new cards. The large control, which offers neither target card, remains close: **32.85 to 32.41 sampled seconds** in the menu path and **135.92 to 133.41 elapsed seconds**. Nested inclusive samples overlap and must not be summed. Repeated native measurements across the tension-direction scenarios are the next potential performance target; this batch does not introduce unsafe cross-world reuse.

Paired median sampled peaks were **166.06 to 165.66 MiB heap**, **361.19 to 360.43 MiB RSS**. All five candidates peaked at **179.90 MiB heap / 364.01 MiB RSS**. The identical-trace Mary pair's heap peak rose **158.25 to 165.66 MiB**, while RSS was **361.19 to 360.43 MiB**; keep that per-case increase alongside aggregate data. These are sparse, GC-sensitive worker peaks, not retained-memory/leak measurements. Maximum paired command application was **983.36 to 1,138.02 ms**; apply p95 by pair was **156.68 to 204.44**, **336.65 to 512.15**, and **508.83 to 499.64 ms**, without pooling percentiles. OS CPU samples peaked at 23.47% across 20 logical processors and free memory stayed above 28.06 GiB; these counters cannot certify that the worker had an uncontended core.

Retained artifacts: `candidate-source-final-v2/`, `results-final-v2/`, `comparison-final-v2.json`, source/test proofs, `evaluation-gate-final-v2.json`, `verification-final-v2.log`, `trace-calibration-final-v2.json`, `remaining-observed-gaps-final-v2.json`, all eight CPU profiles and OS samples under `.b5-experiments/mary-valo-2026-11-05/`. The source edits are separately preserved to distinguish this coherent scoring build from concurrent card/replay work. The v1 type-check attempt remains excluded from final timing totals. New implementation and evidence remain uncommitted after the previously requested `7425a80` optimization commit.


### Lennan and John Sheridan — policy 0.64.0 (2026-11-05)

The last two names in the preceding observed-offer audit now have contextual activation models. Lennan executes his native repair and discard in an authorized isolated world. The quote measures actual normal damage repaired, effective fleet abilities after losing his leadership, current military demand/reward thresholds, attack threats, power/ratings and all own assets removed by the discard. Rotated Lennan, current rather than printed Leadership, severe damage, native repair prohibitions and shared per-turn repair allowances retain their native behavior. Repair has no flat per-damage reward. A useful live reward can justify discarding him; a small repair that sacrifices more leadership does not.

John Sheridan uses the current native immediate-declaration path, rather than the older Sheridan Reborn helper or a next-turn extra-slot forecast. Root activation and mandatory owned-hand source / public faction-target stages compare native tax, rotation surcharges, surviving ready support, public opposition and conditional native conflict outcomes. Existing declared conflicts conservatively reserve every currently legal own supporter/opponent, including related fleet leaders. The new conflict gets only remaining support. A feasible greedy allocation then performs native support/opposition actions, including payments, rotations, damage and actual commitments. Resolution contributions come from the native kernel, including Trade Pact's racial diplomacy on both sides. It does not assume future draws/readiness, optimal global resource allocation or opponent cooperation. The existing half-of-strongest-visible-rival opposition estimate remains a heuristic, not a guaranteed outcome.

The conditional reward calls native conflict-card settlement with the measured hypothetical margin. It includes Affirmation of Power's loss and ten-margin rewards, current treaty benefits from Trade Pact/Alliance, and Affirmation of Peace's directed tension changes and council vote. Power comparisons use the same hypothetical resolution phase on both sides. Actual support costs and resulting damage/removal losses are charged separately. Public council ballots retain their native information order: maximize the actor's choices and minimize foreign choices, without knowing a future ballot or assuming cooperation. Pure currency/Babylon vote outcomes use the existing checked no-control/no-ballot-reactive-text subset; only there is choosing the first native order immaterial to the pass/fail bound. The entire ballot tree is withheld if incomplete or over 512 nodes / 128 leaves / depth 24. Each declaration forest retains 16 settled outcomes / 48 declaration-choice nodes / depth four, and each feasible side allocation permits at most 24 native participation options. These are quote bounds, not restrictions on legal game entities.

Other reward/timing schemas, meaningful unsupported or private continuations, random outcomes and concealed boards retain unmodeled fallback. No alternative is truncated to manufacture a complete quote. At a public target boundary, only the just-selected own conflict is exempted from the concealed-board guard while temporarily face down during native declaration. Unrelated face-down cards still withhold the quote. Only reviewed scalar declaration data and empty bookkeeping arrays are reconstructed. Forecasts remain chooser-private, never retain an Engine across decisions, inspect unrevealed opposing hands, use future draw order or consume authoritative RNG.

The initial policy-0.63 pilot passed 33,886 tests / 528 files, TypeScript and four deck checks, and completed five sequential profiled games / 5,177 commands / zero rejections. Both saved traces and winners matched baseline. Lennan's six grouped unsupported offers became zero, but Sheridan still had four grouped flags. A separate profiled authorized-observer replay found six actual unmodeled Sheridan activations involving Affirmation of Power, Affirmation of Peace, Trade Pact or Alliance; two offers were masked by another modeled action on the same character. This is why grouped card telemetry must not be treated as exhaustive option coverage. The broader native settlement/council extension above addresses those real offers. The initial five games and diagnostic remain separately labeled and are not final-build evidence.

Thirty-nine focused fixtures cover contextual positive/negative choices, native costs/repairs, per-turn repair caps, source/target stages, conservative reservation, real human-deck conflicts, treaty/racial-resolution behavior, loss/margin rewards, paid supporters, public council choices, mandatory negative choices, restart and hidden-state/RNG boundaries. The expanded card/mark/council check passes 112 tests / three files. Profiling compares a frozen integrated policy-0.62 baseline against policy 0.64, both based on `61c14b5` plus the preceding uncommitted Mary/Valo changes. Unlike the preceding isolated experiment, newly committed card families are included on both sides. Results, setup failures, source/test/fixture provenance and all raw profiles are retained under `.b5-experiments/lennan-sheridan-2026-11-05/`.


**Final validation and coverage.** Policy 0.64 passes **33,895 tests / 528 files**, TypeScript and four deck-library checks; the additional focused run passes **112 tests / three files**. The final five sequential games complete **5,177 commands / zero rejections / five complete 10 ms CPU profiles**. Both saved seeds reproduce their baseline trace hashes, command counts, turns and winners; the new seed completes 1,131 commands. Grouped unsupported offers change **Lennan six to zero / John Sheridan four to zero**, and none are reported across the three candidate games. A separate authorized-observer diagnostic repeats the final 664-command Sheridan game with the same trace and card telemetry, verifying **all six previously unmodeled activation offers are modeled** (turns 3, 4, 5, 6, 7 and 18). This distinguishes exact option coverage from grouped card telemetry. His maximum observed quote is 6,502 serialized bytes; the whole decision is 7,594 bytes. Diagnostics are excluded from timing/memory comparisons. These sampled games do not prove full-pool coverage or playing strength; useful activation is fixture-proven rather than forced into an unchanged match.

**Timing and memory.** Raw paired elapsed is **322.762 to 356.503 seconds (+10.45%)**, process CPU **347.250 to 382.407 seconds (+10.12%)**. The Sheridan pair is 41.00 to 68.36 seconds; the target-free long control is 281.76 to 288.14 seconds, versus roughly 150 seconds per version in the preceding pilot. Even unchanged old-source runs therefore show large timing drift. System CPU samples have a 16.27% median / 23.23% maximum over 20 logical processors, with at least 28.99 GiB free memory. Aggregate CPU utilization cannot correct for scheduling, frequency, cache or GC effects; the observed differences are not a causal 10.45% code-regression estimate.

Paired median sampled peaks are **173.93 to 152.07 MiB heap**, **379.02 to 358.61 MiB RSS**. All candidate games peak at **154.85 MiB heap / 363.93 MiB RSS**. The maximum apply-command observation is 1,872.36 to 1,851.71 ms; occasional spikes remain. These are sampled process peaks, not retained-heap/leak measurements or proof of a memory improvement. The initial and final runs' different GC peaks are retained separately.

**CPU-availability cross-check.** After the games and diagnostic finished, a separate 10 ms profiled fixed-board check ran **72 short ABBA/BAAB blocks** in one process with frozen old/new kernels, warmup, equal work per block, GC outside timing and memory checkpoints. Both versions use the same immutable-world read scope; neither baseline is deliberately deprived of the previous optimization. Native outputs match and state is unchanged after resetting reserved packet serials. Complete lead forecasts perform exactly **404 uncached participation-ability calculations, 264 uncached participation-text checks, 16 damage-base calculations and two global restriction scans** per variant. The median paired wall ratio is **0.9961** (essentially unchanged); individual ratios range 0.8730–1.0722 and the median CPU ratio is 1.0197. Other modes have mixed timings and identical counts. This does not demonstrate a universal speedup or eliminate every input-dependent regression, but it does not reproduce a broad slowdown in the unchanged lead path. Shared-process heap/RSS includes both kernels and must not be used as per-version match memory.

**Next optimization targets.** In the final long candidate game, inclusive sampled stack time is approximately **24.70 s in `calculateParticipation`, 47.65 s in `currentAbility`, 22.33 s in text-blanking checks, 10.77 s in fallback attachment scans and 17.94 s in `cloneMatchData`**, inside 288.14 s elapsed. These nested times overlap and cannot be added. The first target is memoizing repeated complete participation-eligibility reads inside an existing immutable forecast scope, keyed by card/conflict/role/payer/ability, with fresh results after every real or hypothetical mutation. Ability-value/global-scan sharing from the previous optimization already remains intact. Next inspect remaining unscoped text-blanking/attachment queries (notably play-negation offers, mark validation and shadow-war-threshold checks), then clone volume. Do not cache across native effects or skip legality checks. These are measured targets, not implemented or measured savings.

Sheridan's dedicated preview accounts for only about **0.12 sampled seconds** in its saved game; shared baseline preparation is separate. The saved games contain no council-tree sample, so their timing is not a latency bound for a future positive council forecast. The bounded council branch is fixture-covered. Maximum observed quote size and sampled peaks provide no reason to start a broad memory rewrite first.

Final artifacts: `candidate-source-final-v2/`, `baseline-source/`, `results-final-v2/`, `evaluation-gate-final-v2.json`, `verification-final-v2.json`, `verification-extras-final-v2.json`, `profile-detail-results-final-v2.json`, `diagnostic-john-final-v2.*`, `interleaved-final-v2.*`, raw profiles, phase/resource checkpoints and source/test/fixture hashes. All **seven final profiles** (five games, one diagnostic and one fixed-board check) finalized successfully. Initial policy-0.63 pilot/diagnostic results remain in their original files. Implementation and documentation are uncommitted.


### Participation permissions and ability checks — 2026-11-05

The preceding character-scoring changes were committed as `900a433`. This optimization keeps policy 0.64.0 and shares native ability-use permissions and contextual participation alternatives only inside the existing synchronous immutable forecast scope. Keys distinguish card and conflict object identity (including no conflict), attack/support/oppose, and source/effective ability. False permissions and empty alternatives are reused. Maps allocate lazily and disappear when the scope ends, including exceptions and nested different-state reads. Full participation eligibility, rotation-payer validation and command-time checks remain fresh. Different hypothetical cards/conflicts with the same ID do not alias. No cache survives a native mutation or decision, enters match snapshots, or exposes information from another seat.

The Futility participation-cost helper also skips `currentAbility` when there are zero live Futility constraints; it formerly computed the ability and multiplied by zero. Actual constraints still use current native ability, stack correctly and respond to damage/removal. An earlier attempt to memoize whole eligibility/strength checks showed no real reuse and was rejected; its failing work-reduction experiment is retained rather than presented as a successful optimization.

Reproduction and provenance are under `.b5-experiments/participation-eligibility-2026-11-05/`: baseline is the prior frozen policy-0.64 source, `candidate-source-final-v1/` is the permission/choice pilot, and `candidate-source-final-v2/` adds the zero-Futility fix. Frozen source manifests verify every captured file; the final baseline/candidate differ only in canonical and materialized-alias `engine.ts`. `optimization-only.patch` preserves the change independently of concurrent conflict-briefing work. Reproduce final workers from the repository root with `node .b5-experiments/participation-eligibility-2026-11-05/evaluate-final-v2.mjs`, selecting a fresh output directory for any rerun. Each worker invocation/spec is recorded in that script and `results-final-v2/config.json`.

The headless workload uses Node 26.11.1, Windows, an i7-12700KF / 20 logical processors, the same frozen catalog/rules packages and curated human-diplomacy/minbari-fleets/narn-war/centauri-shadows lineup, 1,536 MiB heap limit, 2,500-command cap, 600-second timeout and 10 ms CPU sampling. Saved seeds are 230571 and 230501 at rotation zero, plus fresh seed 230583 at rotation one. Five workers run sequentially after validation; case order alternates baseline/candidate. Browser rendering/input/GPU measurements are outside this experiment. Phase timings, memory checkpoints, OS CPU/free-memory samples, specs, source hashes and full CPU profiles are retained.

The final five games completed **5,177 commands / zero rejections**. Both saved pairs have identical trace hashes, card telemetry, command counts and winners; all five reproduce the prior policy-0.64 saved outcomes/telemetry. No grouped unmodeled-card flags appeared. This is semantic replay evidence, not a playing-strength or full-pool coverage claim.

Final saved elapsed times were **75.907 to 75.289 seconds** and **299.039 to 272.223 seconds**. Paired total elapsed was **374.946 to 347.512 seconds (-7.32%)**, process CPU **400.782 to 375.954 seconds (-6.19%)**. Fresh candidate: **194.430 seconds / 1,131 commands**. Native apply p95 was **410.35 to 406.88 ms** and **1,043.83 to 968.81 ms**, respectively; maximum paired apply was **2,102.07 to 1,850.71 ms**. These are separate distributions, not pooled percentiles. Attribution remains limited: the identical baseline 230571 took 45.328 seconds in the pilot versus 75.907 in the final batch. Final OS samples reached 62.07% CPU across 20 logical processors (median 17.73%); free memory stayed above 25.63 GiB. These counters do not establish an uncontended core, and no unprofiled runs were used.

A separately profiled same-process fixed-board check reduces timing drift with six warmup calls per variant/mode, equal adaptive work per block, six alternating ABBA/BAAB quartets per mode (**72 blocks**), explicit GC outside timed blocks and counters collected separately. The board has eight conflicts, 16 ready characters and four committed targets. Outputs match exactly; native snapshots match after restoring the pre-existing reserved packet serial. Full lead native permission bodies fall **1,252 to 420 (-66.45%)**, participation-choice bodies **908 to 528 (-41.85%)**. Whole eligibility calls remain **528**, numeric ability calculations **404**, text calculations **264**, damage bases **16**, and global restriction scans **two**: existing savings are preserved. Median grouped new/old lead ratios are **0.8678 elapsed / 0.8122 CPU**; capacity-and-threat measurements **0.8465 / 0.8852**. Threat-only elapsed is noisy/slightly worse (**1.0450**, CPU **0.8905**), so this does not demonstrate a uniform speedup across every query. All six lead elapsed quartets improved (ratios 0.7592–0.9416); two CPU quartets were slightly worse. The separate cache-only pilot also improved lead median elapsed/CPU (0.8883 / 0.8747), but is not an isolated measurement of the Futility delta.

On the long final pair, sampled inclusive native permission time falls **12.32 to 3.44 seconds** (new wrapper inclusive 3.94), Futility cost **8.93 to 0.15**, `calculateParticipation` **26.48 to 19.20**, `currentAbility` **48.73 to 39.59**, and control measurement **67.43 to 57.25**. Inclusive stack times overlap and must not be added. Remaining text blanking, attachment scans and cloning still consume samples; no savings beyond the measured change are claimed.

Memory has a tradeoff: paired median sampled heap peaks are **153.74 to 162.42 MiB (+8.68 MiB)**; RSS **368.41 to 368.56 MiB**. All final candidates peak at **173.92 MiB heap / 373.96 MiB RSS**. The long pair's heap peak rises 161.02 to 173.92 MiB while RSS stays 373.88 to 373.96 MiB. Short-lived maps are scoped rather than retained across turns. Shared-process post-GC lead medians are close (90.42 / 90.28 MiB), but both engines coexist in that process: this does not isolate per-version retention or prove absence of leaks. Sparse worker peaks also depend on GC timing; do not claim a memory reduction.

Final isolated optimization validation passes **33,926 tests / 529 files**, TypeScript and all four deck checks. Focused validation passes **54 tests / two files**, including 31 new permission/Futility tests. Coverage includes denied/empty results, all role/source/effective pairs, same-ID hypothetical identities, highest-ability choices, payer-specific legality, mutations between reads, native command rejection, nested different states and exception cleanup. Concurrent conflict-briefing changes appeared during the pilot; an attempted validation overlay combined its new engine with older companion types and failed TypeScript. That setup failure and the earlier test-fixture type failure remain separately retained. The corrected full gate uses the exact frozen optimization source. Integrated shared-workspace TypeScript plus **215 tests / 10 files** also pass, with source hashes unchanged throughout those checks; this is a targeted integration gate, not a claim that the concurrent feature's entire suite was run here. Concurrent edits remain intact.

`evaluation-gate-final-v2.json`, `verification-final-v2.json`, `interleaved-summary-final-v2.json`, `integration-check.json` and `final-audit.json` preserve gate/provenance/results. Both pilot and final batches have five complete match profiles plus one complete fixed-board profile: **all 12 profiles finalized; no timeout, missing or partial final profile**. Original pilot/prototype/setup artifacts are preserved. Rollback is to reverse only `optimization-only.patch` and remove the new permission test, preserving concurrent changes. The optimization, tests and evidence are recorded separately from concurrent work.
