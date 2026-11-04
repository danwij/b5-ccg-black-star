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

Derived stat indexes live only within synchronous read phases. Native damage
packet ID allocation happens between those scopes, and rule effects execute
outside them. Current target validation shares one read scope, and settled
native feature measurements are reused without recalculating the same outcome.
Modifier removal and control changes receive new read scopes. No mutable stat
cache persists across commands or speculative worlds.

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
