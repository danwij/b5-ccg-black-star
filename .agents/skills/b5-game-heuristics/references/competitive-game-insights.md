# Insights from other competitive games

Ideas that transfer to a multiplayer, hidden-information, engine-building card game, with where they come from and how they map to Babylon 5. Sources are named so they can be looked up; they were written from memory, so verify a detail before citing it. Each idea is a hypothesis for this game until measured here.

## Contents

- Strategy concepts from card games
- Decisions under hidden information
- Multiplayer and politics
- Building the evaluation
- Search
- Learning
- Measuring strength
- Making it a good opponent, not only a strong one

## Strategy concepts from card games

**Role assignment** (Magic; Mike Flores, "Who's the Beatdown?", 1999). In every matchup one side wins a long game and the other must end it sooner. Misjudging which one you are loses games with individually sound plays. *Here:* compare clocks. The seat with the shorter clock develops and protects; the seat with the longer one must deny, oppose and force conflicts. A single evaluation that ignores role plays the same game from both chairs.

**Tempo and card advantage** (Magic, Hearthstone). Two different resources: cards are options over the whole game, tempo is board effect per action spent now. Trading one for the other is the core decision. *Here:* influence spent and cards rotated are tempo; hand and deck reserve are card advantage. An action that costs a rival more readiness than it costs you is a tempo gain even with no Power change.

**The curve** (Magic, Hearthstone). Spending all of each turn's resources efficiently beats holding out for powerful plays. *Here:* influence unspent at the end of a turn with a modelled use available is a measurable leak; count it in traces.

**Engine versus payoff** (Dominion, Race for the Galaxy). Engine pieces are worth more early and almost nothing late; payoff pieces the reverse. The skill is switching at the right moment. *Here:* influence growth, recruitment and promotion are engine; agendas, conflict rewards and temporary Power are payoff. Taper their values by the clock rather than by turn number.

**Board state quadrants** (Magic limited theory, "quadrant theory"). Judge a card in four situations: developing, at parity, ahead, behind. Cards good only when ahead are worth less than they look. *Here:* a useful review question for any scored value: does it change with standing, and should it?

**Playing to your outs** (Magic, poker, bridge). When losing, find the sequence of events under which you still win and play as if it will happen, because every other line loses anyway. *Here:* when a rival's clock is shorter than yours and cannot be lengthened, prefer the line with any winning continuation over the line that loses most slowly.

**Overextension.** Committing more than is needed to win exposes more to a single answer. *Here:* commit to the rewarded margin and keep the rest ready; this project already measured the cost of ignoring it.

**Inevitability and denial.** If your plan wins eventually, your job is to stop the game ending; if not, to end it. *Here:* opposing a rival's finishing conflict is worth its effect on their clock, not its own reward.

## Decisions under hidden information

**Think in ranges** (poker). A rival holds a distribution of hands consistent with what they have done, not one hand. *Here:* weigh a rival's possible responses by the public card pool, cards seen, hand size and influence available, and by what their earlier choices make likely.

**Decisions, not results** (poker). A good decision can lose and a bad one can win. Judging by one game's outcome trains noise. *Here:* this is exactly why outcome-labelled training showed no gain; evaluate decisions by paired counterfactuals or many games.

**Price the commitment** (poker pot odds). Commit resources when the chance of winning times the prize exceeds the cost. *Here:* supporting a contested conflict is a bet: reward times the chance it holds after replies, against readiness and exposure spent.

**Information has value, and so does concealing it.** Acting later with more information is an advantage; revealing your plan early gives it away. *Here:* order actions so that committing comes after rivals have spent their readiness where the turn order allows, and value passing with resources held when rivals must act first.

**Strategy fusion and non-locality** (bridge; Frank and Basin, 1998; Long et al., 2010). Averaging the best move across sampled hidden worlds assumes you will know which world you are in later, so it overvalues waiting and never pays for information. It still works well when hidden information is revealed quickly and matters little to the immediate choice. *Here:* sampled-world rollouts are a reasonable teacher for tactical turns and a poor judge of bluffs and holds. Know which decision type you are evaluating.

**Information-set search** (Cowling, Powley and Whitehouse, "Information Set Monte Carlo Tree Search", 2012). Build one tree over what the player knows, sampling a different consistent world each iteration, so statistics are shared across worlds and fusion is reduced. *Here:* the natural next step after flat rollouts if they plateau.

## Multiplayer and politics

**Two-player search assumptions break** (Sturtevant and Korf; Schadd and Winands, "Best-Reply Search", 2011). Max-n assumes each rival maximizes only its own score; paranoid assumes all rivals unite against you; best-reply search lets only the most damaging rival move. Each is wrong in a different direction and each is cheap. *Here:* paranoid is too pessimistic at a ten-seat table and makes a passive player; modelling the single most dangerous reply is a sensible first approximation.

**Stop the leader, and the free-rider problem** (Diplomacy, Catan, Magic Commander). Everyone benefits when the leader is stopped and everyone prefers that someone else pays. Tables where nobody pays lose to the leader. *Here:* oppose when you are the seat best placed to do it or when nobody else can, and value the cost against the whole game lost, not against the conflict's reward.

**Kingmaking.** A seat that cannot win still decides who does. A player that attacks whoever last hurt it hands games to third parties. *Here:* target by who is closest to winning, and keep some retaliation so that attacking the bot is not free.

**Threat is capability, not appearance** (Commander "threat assessment"). The largest board is not always the nearest win; a quiet seat one agenda from victory is the threat. *Here:* rank rivals by clock, including temporary Power they could plausibly add, not by current Power alone.

**Appearing weak is a strategy.** Being visibly ahead draws opposition from the whole table. *Here:* a reason to prefer finishing from just below the threshold in one turn over sitting at the top for several, and a reason temporary Power is worth more held than shown.

**Cooperation needs a model of the partner** (Meta FAIR, Cicero for Diplomacy, 2022). Strong play among humans required predicting what others will actually do, not what is optimal for them. *Here:* never assume future cooperation in a forecast; value agreements by what the partner's incentives make likely.

## Building the evaluation

**Evaluate quiet positions** (chess: quiescence search and the horizon effect). Scoring in the middle of an exchange gives nonsense, and a fixed-depth search pushes bad news just beyond its horizon. *Here:* compare positions at settled checkpoints such as the end of conflict resolution or the victory check, never mid-conflict; a plan that ends before a declared conflict resolves has not been evaluated.

**Tapered evaluation** (chess engines). Blend an opening and an endgame evaluation by a phase measure instead of switching rules at a turn number. *Here:* blend development and conversion values by the shortest clock at the table.

**Material is a first approximation; mobility and safety correct it** (chess). *Here:* Power and influence are material. Ready cards, legal conflicts available, and cards exposed to damage are the corrections.

**Tune weights against outcomes in bulk** (chess; Peter Österlund's "Texel tuning"). Fit all evaluation weights at once to predict game results over many quiet positions, instead of adjusting one constant after watching one game. *Here:* viable once self-play is fast and positions are taken at settled checkpoints; it needs far more games than the project has run so far.

**Keep the evaluation explainable.** Engines that report why they prefer a move are debuggable; this project already records reasons with scores. Keep doing it: a reason that reads wrong is the fastest bug report there is.

## Search

**Selective depth beats uniform depth.** Search forcing lines (a conflict that must be answered, a finish) deeper and quiet development shallower.

**Order moves well.** Trying the heuristic's best options first is what makes a budgeted search useful when it is cut off; an anytime search must always hold a legal, sensible answer.

**Budget by decision importance.** Spend more time where the top options are close and the stakes are high, less where one option dominates.

**Cache and reuse.** Transposition tables in chess, shared statistics in MCTS. *Here:* fingerprint reuse already paid off; never carry derived state across a native command.

## Learning

**Search then distil** (Tesauro's TD-Gammon; AlphaZero; Anthony et al., "Thinking Fast and Slow", 2017). Use a slow strong player to label decisions, train a fast one to imitate it, use the fast one inside the slow one, repeat. *Here:* this is the agreed plan, and its gate is that search must first beat the heuristic.

**A handcrafted card-game AI can be learned from self-play at modest scale** (Keldon Jones's Race for the Galaxy AI). A small network trained by temporal-difference self-play on a complex engine-building card game produced an opponent strong players respect. *Here:* evidence the approach suits this genre, once the engine is fast enough and labels are per decision.

**Train against a population** (fictitious self-play; league training). A player trained against only its predecessor learns to beat that predecessor. *Here:* evaluate against a pool of past champions and varied decks.

**Depth-limited search with learned continuation values** (Brown and Sandholm, Pluribus, 2019). Strong six-player poker came from searching a few moves ahead and assuming rivals pick among a handful of continuation strategies. *Here:* a pointer for multiplayer search that does not need to solve the game.

## Measuring strength

**Common random numbers.** Play candidate and baseline on identical seeds, decks and seats and analyse the paired differences; variance drops sharply. This project already does it.

**Sequential testing** (chess engine testing, SPRT as used by Stockfish's Fishtest). Decide in advance the gain worth detecting and stop a test as soon as the evidence crosses a bound either way. It saves most of the games on clear wins and clear failures and prevents stopping when the number looks good.

**Many small verified gains.** Engine strength has historically come from hundreds of small accepted changes, each tested, and from rejecting plausible ideas that did not measure. Expect most ideas to fail.

**Non-transitivity.** In card games A beats B, B beats C and C beats A is normal. A single rating hides it; report by matchup.

**Separate deck strength from play strength.** A deck's win rate is not the player's skill. Compare players on the same decks, and compare decks with the same player.

## Making it a good opponent, not only a strong one

**Human-like mistakes, not random ones.** Weakening a bot by random blunders feels broken; weakening by shallower planning feels like a weaker human. *Here:* difficulty from budget.

**Legible intent.** People enjoy opponents whose plans they can read and answer. A player that pursues a visible plan and reacts to threats is better company than one that is marginally stronger and inscrutable.

**No information cheating, even slightly.** Players detect it and stop trusting the game. The information boundary is a feature of the product as well as a rule of the project.

**Consistency under repetition.** Humans find and farm any exploitable habit. Review recorded human games for lines the bot loses to every time; those matter more than its average strength.
