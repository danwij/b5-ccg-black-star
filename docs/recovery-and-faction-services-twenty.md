# Twenty recovery and faction service cards

Implemented for `published-original-v1`, 16 November 2026. Twenty reviewed printings move from blocked to enabled: **1,479 → 1,499 enabled**, **237 → 217 blocked**, with 13 normalized printings. The source database, artwork and 1,729 raw printing definitions remain unchanged.

## Sources and decisions

The selected project specification and original-profile clarifications were checked with local R1, Psi Corps v1.3b (10 March 2000): sponsorship, marks, temporary influence, mercenaries, participation, attack damage, healing and aftermath windows. Local RE (10 November 2006) was checked separately for published errata and Engine-only changes. Full Mobilization was excluded from this batch because its published erratum needs its own overlay review. No Engine functional change is enabled.

R2 is the dated-rulings transcription of the compilation dated 17 July 2001; compilation date is not a ruling date. SHA-256: `3e054f5b18a8594b2ecdfb97b94ef3f1752d1bc541fa8ccddbfd107c82197779`. The selected original entries, including dates and later refinements, are retained under `.b5-experiments/recovery-and-faction-services-twenty-20261116/selected-rulings.json`. The [published errata page](https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata) was unavailable when checked; local RE remains the available published-errata cross-check. The [thematic packet](https://b5quest.pbworks.com/f/rulings.pdf) was checked as R4 index, including Reprisal's generated-conflict example, mercenary restrictions and Reparations' same-turn timing. R4 does not override a later dated ruling.

Reparations reacts to an individual actual gain of two or more, rather than adding unrelated smaller gain operations together. Develop Relationship's supporting role is independent of the side supported, as R2 specifically clarifies. R2:p128:e12 and p129:e1/e3 also require Underground Telepath's half-Psi conversion to compose with an explicitly permitted Intrigue option, including untyped Expelled and Starfire's non-Minbari permission. The shared ability-choice helper retains source ability, effective ability and half contribution without waiving faction or participation restrictions. Zero Psi is not created by a generic +1 bonus; Starfire's specific ability-setting result follows its own printed instruction.

## Behavior worksheets

### Finite services

#### N'Grath (`owner:958`)

Use the native influence bid window. Only the unique highest bidder directs one support or opposition action; ownership and controller remain unchanged. Nested ability and side choices carry the bidder's participation grant. Ties follow D06; the printed text also forbids promotion and attacking.

#### Brakir (`owner:163`)

Extend finite temporary influence allowances by one turn at activation; retain their per-turn spending capacity and extended initiative/sponsorship expiry. Source-bound indefinite allowances remain unchanged (R2:p14:e4/e5). The native location rules still restrict Military to defending its own location.

#### Facing Oblivion (`owner:491`)

Snapshot each character's Doom marks when the event is played and apply the fixed penalty through normal continuous modifiers. Any player may pay twice the current Doom total that turn to convert the event to a Global Enhancement. Conversion preserves the original penalty, and the effect then depends on that source entry and active text (R2:p40:e7).

#### Reprisal (`owner:1233`)

At the native aftermath window select an actual group which supplied conflict strength, generated the conflict, targeted a participant or the conflict, or currently modifies a participant through its active text. Return the group through the shared return service and prohibit sponsoring that identity next turn. Do not turn an unrelated group into a legal target.

#### Eye of the Storm (`owner:487`)

Derive the influence bonus from other active factions' current unrest. Choose automatic opposition at resolution while unrest is one; multi-sided conflicts use a side choice. Controlled-card targets qualify. Foreign events cannot change unrest. The later resolution-time choice supersedes the earlier initiation-time ruling (R2:p40:e5/e6).

### Character services

#### Natchok Var (`owner:975`)

Sponsorship requires unrest one. Enforce the prohibition on playing cards that could increase the controller's unrest. Rotate through a native action to take the first ability-increasing event from deck, then shuffle; this is a search, not a draw.

#### Luxuries of Homeworld (`owner:844`)

Attach to a supporting character and allow Inner Circle actions until neutralization. A later neutralization preserves the character for ordinary Inner Circle healing, then recovery intrinsically discards the enhancement even if Irrevocable. Attaching after neutralization misses that transition and grants no rescue (R2:p67:e3/e4).

#### Fighter Base (`owner:506`)

Permit squadron enhancements on an owned location through the shared attachment validator. A rotation transfers an actual attached squadron between that location and an owned fleet. Save both hosts and the squadron generations, and retain the exact completed attachment move. Cancellation ends ongoing actions; it does not rewind a completed transfer.

#### Cult of Personality (`owner:299`)

Attach after a win to an owned participating Inner Circle character with Destiny. Privately select a hand card; rotate Cult and sponsor through the real host's native sponsorship rules, permissions and discounts, even if the host already rotated. Retain assistant discounts for this delegated use (R2:p27:e4/e5). Discard Cult when the host is neutralized.

#### Homunculus (`owner:653`)

Place on an owned Techno-mage. Offer a private reveal when that character actually rotates to support, preserving the action actor separately from the host controller. The revealed contingency grants attack protection for the turn and three support at resolution. A successful conflict offers an optional return to the shuffled deck; stale entries cannot return.

### Faction services

#### Hunting the Blips (`owner:666`)

Rotate the agenda to create an additional Psi conflict against another player's Neutral teep. Diplomacy may oppose. A margin of at least five discards the current target; add one power only when its recorded start-of-turn Psi was at least ten. The ordinary declaration slot is untouched.

#### Infiltrate and Exploit (`owner:692`)

Apply five influence through the agenda's native Action Round action and select a goal: gain one influence, another faction loses one, or the current ambassador gains a permanent point in a chosen ability. Preserve native declaration permission and prepaid-cost rules. Save the selected goal on the generated conflict.

#### Starfire Wheel (`owner:1392`)

Only a Minbari faction initiates, targeting its non-Ambassador Minbari Inner Circle character. Non-Minbari characters use Intrigue instead of Diplomacy for participation; preserve ordinary attack and retaliation restrictions (R2:p113:e8/e9/e10). Reduce unrest at resolution, then raise target abilities to the highest printed ability on a win or remove the target on a loss.

#### Buy Favor (`owner:183`)

On a win choose a third active faction and transfer one influence from the target. Create the support-only obligation only after an actual gain, including prevention and floors. Bind it to the initiator's next qualifying conflict and enforce opposition, attack and homeworld-income restrictions (R2:p15:e6/e7).

#### Rabble Rousers (`owner:1184`)

Choose a race on sponsorship and rotate to grant a character loyal to the faction's race extra outgoing attack damage equal to current directional tension for one qualifying attack. This modifies damage, not the character's ability or incoming retaliation. Bind the grant to the native source action and turn, consuming it on the qualifying completed attack.

### Resolution services

#### Retributive Strike (`owner:1245`)

Use native event modes. Applying four grants owned Techno-mages positive ability choices in Military conflicts for the turn, preserving unrelated participation prohibitions. The damage mode selects an owned Techno-mage, any fleet and a nonnegative affordable payment; revalidate exact entries before payment, then deal the chosen amount to both through shared damage and receipt processing.

#### Refusal to Yield (`owner:1221`)

Attach to the faction after winning a physical-card conflict. Each qualifying turn optionally discard a non-Ambassador Inner Circle character; only actual departure enables the reward. Block all victory checks that turn and all Shadow War starts next turn, without ending a war already in progress. Save and restore the surrounding aftermath choice.

#### Reparations (`owner:1231`)

Play on another player's lost conflict which targeted the controller's faction or a controlled card this turn (R2:p98:e4/e5; R4 p48). One copy per target. Observe actual unreversed influence gains of at least two during resolution after attachment; optionally discard Reparations to transfer one influence. Each gain is a separate occurrence; declines preserve the card for later gains.

#### Fixed in Their Ways (`owner:521`)

Require one Vorlon mark to sponsor on the faction, then grant the ambassador one mark once. A mandatory fleet discard caused by a Shadow-requiring card grants one further mark in that turn, once per turn. Actual departures and causal source requirements govern the trigger. Replacing an ambassador never replays the sponsorship mark (R2:p42:e8).

#### Develop Relationship (`owner:359`)

Play on another player's supporting character that supported any side of a conflict the controller initiated. Grant one to its abilities while the attachment text is active, preserving generic zero-Psi rules. Promotion does not remove it. A later attack against the giver's characters or opposition to the giver's conflict discards the host (R2:p31:e3/e4).

## Validation and state

Four exact-print catalog suites reject altered names, costs and text. Native command and serialized-restart fixtures cover each card; matrix dispatch registers core, mechanism, spot, sampled type interaction and same-engine restore/replay checks. Faction allowance and faction-goal effects without card targets have no artificial counterpart type. Named R2 regressions and MatchSession choice submissions supplement the sample.

New continuation data keeps actor, source and target generations, hand keys and choice ownership. `cultSponsorship` is a private reconstruction boundary. Public state retains only revealed grants, obligations and public reaction history. The regenerated schema preserves all previously reviewed field classifications. Mutation and unfiltered validation results are recorded after the final source gate, with the original failed attempts retained in this run's experiment directory.

## Final validation

Unfiltered `npm run test:validate -- --workers 4`: **44,023 passed, zero failures and zero skips**, across 822 files. TypeScript, deck-library checks and all eight matrix shards passed. The final focused gate passed 104 checks. Effect suppression and rejection of a known legal path each failed all four representative mechanism probes and all 25 sampled interactions; candidate source hashes were restored. Full evidence: `validation/.test-results/2026-11-16T10-31-18-839Z-full-41476/summary.json` under `.b5-experiments/recovery-and-faction-services-twenty-20261116`. The immutable audit verifies exactly twenty coverage transitions and preserves all raw printings and the source database. Only this measured documentation paragraph was added after the gate.
