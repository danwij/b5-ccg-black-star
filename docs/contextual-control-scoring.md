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
