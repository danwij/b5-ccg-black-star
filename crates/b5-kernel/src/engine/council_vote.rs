//! Ordinary Council ballots opened by the untargeted callVote operation.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::js_name,
};
use crate::model::{CardType, ContingencyTrigger, JsRecord, ZoneName, PendingChoice, VoteRoundAfter, VoteRoundKind, VoteRoundPhase, VoteRoundYesAmbassadors};
use serde::Deserialize;
use serde_json::{Map, Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ballot {
    order: Vec<String>,
    index: usize,
    votes: JsRecord<String>,
    isa: bool,
    league: bool,
    player_vote: bool,
    vote_round_id: String,
    ballot_seat: String,
    cancel_entries: Map<String, Value>,
}

const NO_ROUND: EngineError = EngineError::Invariant("a Council ballot without its round");
const OVERFLOW: EngineError = EngineError::Invariant("a Council vote total overflowed");

/// The controller of each bound seat's ballot, with the order the controls were given in.
type VoteControls = std::collections::BTreeMap<String, (String, usize)>;

/// Follow the controls from `seat`; in a circle the latest control decides.
fn vote_control<'a>(bindings: &'a VoteControls, seat: &'a str) -> &'a str {
    let mut chain = Vec::new();
    let mut current = seat;
    while let Some((actor, _)) = bindings.get(current) {
        if let Some(start) = chain.iter().position(|entry| *entry == current) {
            return chain.iter().skip(start).filter_map(|seat| bindings.get(*seat))
                .max_by_key(|(_, index)| *index).map_or(current, |(actor, _)| actor);
        }
        chain.push(current);
        current = actor;
    }
    current
}

impl Engine {
    pub(crate) fn payoff_ambassador(&self, actor: &str) -> EngineResult<Option<&crate::model::CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let Some(card) = self.ambassador_card(seat) else {
            return Ok(None);
        };
        if !self.in_play(card)
            || card.rotated
            || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(card, "vote-payoff")?
        {
            return Ok(None);
        }
        if card.controller_seat != actor {
            return Err(EngineError::Unsupported("payoffAmbassador: foreign rotation"));
        }
        if !self.can_rotate_card_for_cost(card)?
            || self.payment_spendable(seat)? < self.host_rotate_influence_cost(card)?
        {
            return Ok(None);
        }
        Ok(Some(card))
    }

    // ts: Engine.councilVoter
    pub(crate) fn council_voter(&self, seat: &crate::model::FactionState) -> EngineResult<bool> {
        if !matches!(seat.race.as_str(), "Human" | "Minbari" | "Centauri" | "Narn" | "Vorlon")
            || self.ambassador_card(seat).is_none()
            || self.leaders_world_sources(crate::model::CharacterBehaviorLeadersWorldCharacter::Citizen)?
                .iter().any(|source| source.controller_seat == seat.seat_id)
        {
            return Ok(false);
        }
        if !seat.home_faction && !seat.psi_corps {
            return Ok(true);
        }
        Ok(self.reader().active_agenda_policies(&seat.seat_id)?.iter()
            .any(|policy| policy.vacant_council_vote == Some(true))
            && !active_factions(&self.state).any(|other| {
                other.race == seat.race && !other.home_faction && !other.psi_corps
                    && self.ambassador_card(other).is_some()
            }))
    }

    fn recognition_targets(&self) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values().filter(|card| self.in_play(card)) {
            if self.def(card)?.primary_type == CardType::Location
                && !self.loyal_to(card, Some(&faction(&self.state,&card.controller_seat)?.race))?
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    pub(super) fn recognition_legal(
        &self, actor: &str, source: &crate::model::CardInstance, target: Option<&str>,
    ) -> EngineResult<bool> {
        if !self.in_play(source) || source.rotated || source.neutralized || self.host_text_blanked(source)?
            || self.action_banned(source,"council-call")? || !self.can_rotate_card_for_cost(source)?
            || self.payment_spendable(faction(&self.state,actor)?)? < self.host_rotate_influence_cost(source)?
        {
            return Ok(false);
        }
        Ok(self.recognition_targets()?.iter().any(|card| target.is_none_or(|id| id == card.id)))
    }

    pub(super) fn new_era_payer(
        &self, actor: &str, source: &crate::model::CardInstance,
    ) -> EngineResult<Option<String>> {
        if !self.in_play(source) || source.rotated || source.neutralized || self.host_text_blanked(source)?
            || self.action_banned(source,"council-call")? || !self.can_rotate_card_for_cost(source)?
            || self.opposable_military_conflicts().next().is_none()
        {
            return Ok(None);
        }
        let seat = faction(&self.state,actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else { return Ok(None) };
        if !self.search_cost_character_ready(actor,ambassador)?
            || self.action_banned(ambassador,"council-call")? || !self.can_rotate_card_for_cost(ambassador)?
            || self.payment_spendable(seat)?
                < self.host_rotate_influence_cost(source)? + self.host_rotate_influence_cost(ambassador)?
        {
            return Ok(None);
        }
        Ok(Some(ambassador.id.clone()))
    }

    pub(super) fn opposable_military_conflicts(&self) -> impl Iterator<Item = &crate::model::ConflictState> {
        self.state.conflicts.iter().filter(|conflict| {
            conflict.status == crate::model::ConflictStateStatus::Initiated
                && conflict.r#type == "military" && !conflict.multi_side
        })
    }

    pub(super) fn begin_council_host_call(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let invalid = || EngineError::Rejected("That council action is not legal.".to_owned());
        let source = self.state.instances.get(source_id).ok_or_else(invalid)?;
        let behavior = self.behavior(source)?;
        if behavior.as_ref().is_some_and(|behavior| behavior.id == "enhancement.a-new-era") {
            let ambassador = self.new_era_payer(actor,source)?.ok_or_else(invalid)?;
            return self.call_new_era_vote(actor,source_id,&ambassador);
        }
        if behavior.as_ref().is_some_and(|behavior| behavior.id == "enhancement.point-of-no-return") {
            let ambassador = self.point_of_no_return_payer(actor, source)?.ok_or_else(invalid)?;
            return self.call_point_of_no_return_vote(actor, source_id, &ambassador);
        }
        if !behavior.is_some_and(|behavior| behavior.id == "enhancement.diplomatic-recognition")
            || !self.recognition_legal(actor, source, None)?
        {
            return Err(invalid());
        }
        let targets = self.recognition_targets()?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in targets {
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            entries.insert(card.id.clone(),json!(card.entry_generation));
        }
        let choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"target","optional":false,"visibility":"public",
                "prompt":"Choose a foreign-loyal location.",
                "publicPrompt":format!("{} is choosing a location.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            literal(json!({
                "flow":"council-location","sourceId":source_id,
                "sourceGeneration":source.entry_generation,"entries":entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_council_recognition(
        &mut self, actor: &str, target_id: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let stale = || EngineError::Rejected("That council target changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(stale)?;
        let source = self.state.instances.get(id).ok_or_else(stale)?;
        let target = self.state.instances.get(target_id).ok_or_else(stale)?;
        if pending.resume.get("sourceGeneration").and_then(Value::as_i64) != Some(source.entry_generation)
            || pending.resume.get("entries").and_then(|entries| entries.get(target_id))
                .and_then(Value::as_i64) != Some(target.entry_generation)
            || !self.behavior(source)?.is_some_and(|behavior| behavior.id == "enhancement.diplomatic-recognition")
            || !self.recognition_legal(actor,source,Some(target_id))?
        {
            return Err(stale());
        }
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            let cost = self.host_rotate_influence_cost(self.instance(id)?)?;
            if cost > 0.0 && let Some(error) = self.pay_influence(actor,cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.mark_rotated_for_cost(id)?;
            let action = self.begin_card_action(id,"council-call")?;
            let previous = self.context.current_source_action_id.replace(action);
            let result = self.open_named_council_vote(actor,id,
                &json!({"pass":[{"kind":"recognizeLocation"}],"fail":[]}),&[target_id.to_owned()]);
            self.context.current_source_action_id = previous;
            result?;
            self.note_chance(actor,true)?;
            self.after_action(actor,true)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    fn call_new_era_vote(&mut self, actor: &str, id: &str, ambassador: &str) -> EngineResult<()> {
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.rotate_for_cost(ambassador,actor)?;
            self.begin_card_action(ambassador,"council-call")?;
            let cost = self.host_rotate_influence_cost(self.instance(id)?)?;
            if cost > 0.0 && let Some(error) = self.pay_influence(actor,cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.mark_rotated_for_cost(id)?;
            let action = self.begin_card_action(id,"council-call")?;
            let previous = self.context.current_source_action_id.replace(action);
            let result = self.open_named_council_vote(actor,id,
                &json!({"pass":[{"kind":"militaryOpposition","amount":2,"perYes":true}],"fail":[]}),&[]);
            self.context.current_source_action_id = previous;
            result?;
            self.note_chance(actor,true)?;
            self.after_action(actor,true)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled)
        }) {
            *self = checkpoint;
        }
        result
    }

    // ts: Engine.councilActionLegal and Engine.finishCouncilAction, Point of No Return
    pub(super) fn point_of_no_return_payer(
        &self, actor: &str, source: &crate::model::CardInstance,
    ) -> EngineResult<Option<String>> {
        if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)?
            || self.action_banned(source, "council-call")?
        {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else { return Ok(None) };
        if !self.search_cost_character_ready(actor, ambassador)?
            || self.action_banned(ambassador, "council-call")?
            || !self.can_rotate_card_for_cost(ambassador)?
            || self.payment_spendable(seat)? < self.host_rotate_influence_cost(ambassador)?
        {
            return Ok(None);
        }
        Ok(Some(ambassador.id.clone()))
    }

    fn call_point_of_no_return_vote(&mut self, actor: &str, source: &str, ambassador: &str) -> EngineResult<()> {
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.rotate_for_cost(ambassador, actor)?;
            self.begin_card_action(ambassador, "council-call")?;
            self.open_named_council_vote(actor, source, &json!({
                "pass":[{"kind":"discardVoteSource"}],"fail":[],
            }), &[])?;
            self.note_chance(actor, true)?;
            self.after_action(actor, true)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled)
        }) {
            *self = checkpoint;
        }
        result
    }

    pub(super) fn open_council_host_vote(&mut self, actor: &str, source: &str, host: &str) -> EngineResult<()> {
        let generation = self.instance(source)?.entry_generation;
        let spec = json!({
            "pass":[{"kind":"babylon","amount":1},{"kind":"activateHostPenalty"}],"fail":[],
        });
        self.open_named_council_vote(actor, source, &spec, &[host.to_owned()])?;
        if let Some(round) = self.state.vote_round.as_mut() {
            round.sponsored = Some(crate::model::VoteRoundSponsored {
                actor: actor.to_owned(), id: source.to_owned(), generation,
            });
        }
        Ok(())
    }

    pub(super) fn open_named_council_vote(&mut self, actor: &str, source: &str, spec: &Value, targets: &[String]) -> EngineResult<()> {
        if self.state.babylon_destroyed_count.is_some_and(|count| count.0 != 0.0) {
            return Ok(());
        }
        if self.state.council_vote_effect.is_some() {
            return Err(EngineError::Rejected("A council vote is already pending.".to_owned()));
        }
        let source_card = self.instance(source)?;
        let after_conflict = self.state.resolving_conflict_id.as_ref()
            .filter(|id| !id.is_empty());
        let after_conflict = match after_conflict {
            Some(id) if self.def(source_card)?.primary_type == CardType::Conflict => Some(id),
            Some(_) | None => None,
        };
        let mut chair = actor;
        if self.state.isa.exists {
            chair = self.state.isa.founder_seat.as_deref().unwrap_or(actor);
        } else {
            for seat in active_factions(&self.state).filter(|seat| seat.race == "Human") {
                if self.council_voter(seat)? {
                    chair = seat.seat_id.as_str();
                    break;
                }
            }
        }
        let target_ids: Vec<&str> = targets.iter().map(String::as_str).collect();
        let mut frame = Map::new();
        if let Some(action) = self.ongoing_action_id(source)? {
            frame.insert("actionId".to_owned(), json!(action));
        }
        frame.insert("sourceSnapshot".to_owned(), json!(source_card));
        if let Some(conflict) = after_conflict {
            frame.insert("afterConflictId".to_owned(), json!(conflict));
        }
        if let Some(play) = self.context.aftermath_play_context_id.as_ref() {
            frame.insert("aftermathPlayId".to_owned(), json!(play));
        }
        frame.insert("sourceId".to_owned(), json!(source));
        frame.insert("actorSeat".to_owned(), json!(actor));
        frame.insert("chair".to_owned(), json!(chair));
        if let Some(target) = targets.first() {
            frame.insert("targetId".to_owned(), json!(target));
            if let Some(card) = self.state.instances.get(target) {
                frame.insert("targetGeneration".to_owned(), json!(card.entry_generation));
            }
        }
        frame.insert("targetSeat".to_owned(), json!(self.target_seat(&target_ids, actor)));
        frame.insert("spec".to_owned(), spec.clone());
        frame.insert("sequence".to_owned(), json!(self.state.sequence));
        frame.insert("turn".to_owned(), json!(self.state.turn));
        frame.insert("yesSeats".to_owned(), json!([]));
        self.state.council_vote_effect = Some(literal(Value::Object(frame))?);
        self.open_ordinary_council_vote(actor)
    }

    pub(crate) fn open_ordinary_council_vote(&mut self, actor: &str) -> EngineResult<()> {
        if self.state.babylon_destroyed_count.is_some_and(|count| count.0 != 0.0)
            && !self.state.isa.exists
        {
            return Err(EngineError::Rejected("Babylon 5 votes can no longer be called.".to_owned()));
        }
        if self.state.isa.exists {
            return self.open_native_isa_vote(actor);
        }
        let factions = active_factions(&self.state).collect::<Vec<_>>();
        let chair = self.state.council_vote_effect.as_ref().map_or_else(
            || factions.iter().find(|seat| seat.race == "Human").map_or(actor, |seat| seat.seat_id.as_str()),
            |effect| effect.chair.as_str(),
        );
        let mut order = Vec::new();
        for seat in &factions {
            if self.council_voter(seat)? {
                order.push(seat.seat_id.clone());
            }
        }
        if let Some(position) = order.iter().position(|seat| seat == chair) {
            let chair = order.remove(position);
            order.insert(0, chair);
        }
        let id = format!("vote-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let abstention_ids: Vec<_> = self.state.council_abstentions.iter().flatten()
            .filter(|rule| rule.source_vote_id != id).map(|rule| rule.id.clone()).collect();
        let race_abstentions = self.council_race_abstentions()?;
        self.state.vote_round = Some(literal(json!({
            "id": id, "kind": "council", "phase": "before", "yesAmbassadors": [],
            "abstentionIds": abstention_ids, "raceAbstentions": race_abstentions, "leagueBallotSeats": {},
        }))?);
        self.add_legitimacy_ballots(&mut order)?;
        if self.offer_kosh_council_vote(&id, &order)? || self.offer_proxy_council_vote(&id, &order)? {
            return Ok(());
        }
        self.ask_ordinary_council_vote(&id, &order, 0, &JsRecord::new(), false)
    }

    // ts: Engine.lateConflictConverted
    fn late_conflict_converted(
        &self, kind: crate::model::ConflictBehaviorLateConflictKind,
    ) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut found = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && !card.face_down
                && card.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                && self.definition_behavior(self.def(card)?.as_ref())?.is_some_and(|behavior| {
                    behavior.conflict.as_ref().is_some_and(|conflict| conflict.late_conflict_kind == Some(kind))
                })
                && !self.host_text_blanked(card)?
            {
                found.push(card);
            }
        }
        Ok(found)
    }

    // ts: Engine.lateConflictExtraBallots
    /// Each recognized race's character casts a ballot of its own.
    fn add_legitimacy_ballots(&mut self, order: &mut Vec<String>) -> EngineResult<()> {
        let mut ballots = Vec::new();
        for source in self.late_conflict_converted(crate::model::ConflictBehaviorLateConflictKind::Legitimacy)? {
            let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            let voter = source.designated_player.as_ref()
                .filter(|chosen| chosen.generation == source.entry_generation)
                .map_or(&host.controller_seat, |chosen| &chosen.seat_id);
            if source.designated_race.as_deref().is_some_and(|race| !race.is_empty())
                && active_factions(&self.state).any(|seat| seat.seat_id == *voter)
                && !self.controls_citizen(voter)?
            {
                ballots.push((host.id.clone(), voter.clone()));
            }
        }
        for (host, voter) in ballots {
            if let Some(seats) = self.state.council_vote_effect.as_mut().and_then(|effect| effect.ballot_seats.as_mut()) {
                seats.insert(host.clone(), voter.clone())?;
            }
            if let Some(round) = self.state.vote_round.as_mut() {
                round.league_ballot_seats.get_or_insert_default().insert(host.clone(), voter)?;
            }
            order.push(host);
        }
        Ok(())
    }

    fn controls_citizen(&self, seat: &str) -> EngineResult<bool> {
        Ok(self.leaders_world_sources(crate::model::CharacterBehaviorLeadersWorldCharacter::Citizen)?
            .iter().any(|source| source.controller_seat == seat))
    }

    fn vorlon_proxy_source(&self, source: &crate::model::CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source) && self.behavior(source)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|effect| effect.vorlon_proxy == Some(true))
        }) && !self.host_text_blanked(source)?)
    }

    // ts: Engine.leadersWorldOfferProxyVote
    fn offer_proxy_council_vote(&mut self, round_id: &str, order: &[String]) -> EngineResult<bool> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.vorlon_proxy_source(source)? {
                sources.push(source);
            }
        }
        let Some(actor) = sources.first().map(|source| source.controller_seat.clone()) else { return Ok(false) };
        let mut entries = Map::new();
        let mut choices = vec![json!({"id": "decline", "label": "Decline"})];
        for source in sources {
            entries.insert(source.id.clone(), json!(source.entry_generation));
            if source.controller_seat == actor {
                let name = &self.def(source)?.name;
                for vote in ["yes", "no", "abstain"] {
                    choices.push(json!({"id": format!("{}|{vote}", source.id), "label": format!("{name}: {vote}")}));
                }
            }
        }
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Discard Vorlon Proxy to cast the Vorlon vote?",
            "publicPrompt": format!("{} may cast the Vorlon vote.", self.name(&actor)),
            "options": choices, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "vorlon-proxy-vote", "order": order, "roundId": round_id, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: the vorlon-proxy-vote flow of Engine.resolveChoice
    pub(super) fn answer_proxy_council_vote(&mut self, actor: &str, pending: &PendingChoice, answer: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That council vote changed.".to_owned());
        let invalid = || EngineError::Rejected("That proxy is no longer available.".to_owned());
        let round_id = self.state.vote_round.as_ref().filter(|round| round.kind == VoteRoundKind::Council
            && pending.resume.get("roundId").and_then(Value::as_str) == Some(round.id.as_str()))
            .ok_or_else(changed)?.id.clone();
        let order: Vec<String> = literal(pending.resume.get("order").cloned().ok_or_else(changed)?)?;
        if answer != "decline" {
            let (id, vote) = answer.split_once('|').ok_or_else(invalid)?;
            let source = self.state.instances.get(id).filter(|source| source.controller_seat == actor
                && pending.resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64)
                    == Some(source.entry_generation))
                .ok_or_else(invalid)?;
            if !self.vorlon_proxy_source(source)? || !matches!(vote, "yes" | "no" | "abstain") {
                return Err(invalid());
            }
            let marks = self.faction_mark_total(faction(&self.state, actor)?, crate::model::MarkName::Vorlon)?;
            for seat in active_factions(&self.state).filter(|seat| seat.seat_id != actor) {
                if self.faction_mark_total(seat, crate::model::MarkName::Vorlon)? > marks {
                    return Err(invalid());
                }
            }
            self.monitored_proxy_vote(actor, vote)?;
            self.remove_instance(id, ZoneName::Discard)?;
            self.state.vote_round.as_mut().ok_or_else(changed)?.proxy_vote = Some(crate::model::VoteRoundProxyVote {
                actor: actor.to_owned(), vote: vote.to_owned(),
            });
        }
        self.ask_ordinary_council_vote(&round_id, &order, 0, &JsRecord::new(), false)
    }

    fn kosh_vorlon_leader(&self) -> EngineResult<Option<String>> {
        let mut maximum = 0.0;
        let mut leaders = Vec::new();
        for seat in active_factions(&self.state) {
            let marks = self.faction_mark_total(seat, crate::model::MarkName::Vorlon)?;
            if marks > maximum {
                maximum = marks;
                leaders.clear();
            }
            if marks == maximum {
                leaders.push(seat.seat_id.clone());
            }
        }
        Ok(match leaders.as_slice() {
            [seat] => Some(seat.clone()),
            _ => None,
        })
    }

    fn kosh_council_source(&self, source: &crate::model::CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source) && !source.face_down && !source.rotated && !source.neutralized
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().and_then(|character| js_name(&character.leaders_world_character))
                    .as_deref() == Some("kosh")
            }) && !self.host_text_blanked(source)?)
    }

    fn offer_kosh_council_vote(&mut self, round_id: &str, order: &[String]) -> EngineResult<bool> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.kosh_council_source(source)? {
                sources.push(source);
            }
        }
        if sources.is_empty() {
            return Ok(false);
        }
        let Some(actor) = self.kosh_vorlon_leader()? else { return Ok(false) };
        if self.controls_citizen(&actor)? {
            return Ok(false);
        }
        let mut entries = Map::new();
        let mut choices = vec![json!({"id":"decline", "label":"Decline"})];
        for source in sources {
            if !self.can_rotate_card_for_cost(source)?
                || self.actor_spendable(&actor)? < self.host_rotate_influence_cost(source)?
            {
                continue;
            }
            entries.insert(source.id.clone(), json!(source.entry_generation));
            for vote in ["yes","no","abstain"] {
                choices.push(json!({"id":format!("{}|{vote}",source.id), "label":format!("Ambassador Kosh: {vote}")}));
            }
        }
        if entries.is_empty() {
            return Ok(false);
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":true,"visibility":"public",
            "prompt":"Rotate Ambassador Kosh to cast the Vorlon vote?",
            "publicPrompt":format!("{} may cast the Vorlon vote.",self.name(&actor)),
            "options":choices,"min":1,"max":1,
        }),literal(json!({
            "flow":"leaders-kosh-vote","order":order,"roundId":round_id,"entries":entries,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_kosh_council_vote(&mut self, actor: &str, pending: &PendingChoice, options: &[String]) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That council vote changed.".to_owned());
        let invalid = || EngineError::Rejected("Ambassador Kosh cannot cast that vote.".to_owned());
        let [answer] = options else { return Err(invalid()) };
        let round = self.state.vote_round.as_ref().filter(|round| round.kind == VoteRoundKind::Council
            && pending.resume.get("roundId").and_then(Value::as_str)
                == Some(round.id.as_str())).ok_or_else(changed)?;
        let round_id = round.id.clone();
        let order: Vec<String> = literal(pending.resume.get("order").cloned().ok_or_else(changed)?)?;
        if answer != "decline" {
            let (id, vote) = answer.split_once('|').ok_or_else(invalid)?;
            let source = self.state.instances.get(id).filter(|source| pending.resume.get("entries")
                .and_then(|entries| entries.get(id)).and_then(Value::as_i64) == Some(source.entry_generation))
                .ok_or_else(invalid)?;
            if !matches!(vote,"yes" | "no" | "abstain") || self.kosh_vorlon_leader()?.as_deref() != Some(actor)
                || !self.kosh_council_source(source)? || !self.can_rotate_card_for_cost(source)?
            {
                return Err(invalid());
            }
            let cost = self.host_rotate_influence_cost(source)?;
            self.monitored_proxy_vote(actor, vote)?;
            if cost > 0.0 && let Some(error) = self.pay_influence(actor,cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.mark_rotated_for_cost(id)?;
            self.begin_card_action(id,"leaders-kosh-vote")?;
            self.state.vote_round.as_mut().ok_or(NO_ROUND)?.proxy_vote = Some(crate::model::VoteRoundProxyVote {
                actor: actor.to_owned(), vote: vote.to_owned(),
            });
        } else if self.offer_proxy_council_vote(&round_id, &order)? {
            return Ok(());
        }
        self.ask_ordinary_council_vote(&round_id, &order, 0, &JsRecord::new(), false)
    }

    fn bind_council_vote_controllers(&mut self, round_id: &str) -> EngineResult<JsRecord<String>> {
        let active: Vec<_> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        let mut bindings = VoteControls::new();
        for (index, rule) in self.state.council_vote_controls.iter_mut().flatten().enumerate() {
            if rule.round_id.is_none() && active.contains(&rule.actor) {
                rule.round_id = Some(round_id.to_owned());
                bindings.insert(rule.target.clone(), (rule.actor.clone(), index));
            }
        }
        let mut controllers = JsRecord::new();
        for seat in &active {
            controllers.insert(seat.clone(), vote_control(&bindings, seat).to_owned())?;
        }
        Ok(controllers)
    }

    // ts: Engine.monitoredVoteController
    /// Who casts a seat's ballot, read without binding the permissions of the next vote.
    pub(super) fn monitored_vote_controller(&self, seat: &str) -> String {
        let Some(round) = self.state.vote_round.as_ref().filter(|round| round.kind == VoteRoundKind::Council)
        else { return seat.to_owned() };
        if round.vote_controllers.is_some() {
            return self.council_chooser(seat).to_owned();
        }
        let mut bindings = VoteControls::new();
        for (index, rule) in self.state.council_vote_controls.iter().flatten().enumerate() {
            if rule.round_id.as_ref().is_none_or(|id| id.is_empty() || *id == round.id)
                && active_factions(&self.state).any(|seat| seat.seat_id == rule.actor)
            {
                bindings.insert(rule.target.clone(), (rule.actor.clone(), index));
            }
        }
        vote_control(&bindings, seat).to_owned()
    }

    pub(super) fn open_secrets_of_success_vote(
        &mut self,
        actor: &str,
        source: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        self.native_player_vote_guard()?;
        if self.state.player_vote_effect.is_some() || self.state.vote_round.is_some()
            || !self.behavior(self.instance(source)?)?.is_some_and(|behavior| {
                behavior.id == "event.secrets-of-success"
            })
        {
            return Err(EngineError::Unsupported("playerVoteTakeOutsideIntoHand: another effect or active vote"));
        }
        let target = targets.first().and_then(|id| self.state.instances.get(id))
            .filter(|card| card.zone == ZoneName::Outside && card.owner_seat == actor)
            .ok_or_else(|| EngineError::Rejected("Choose an outside-game card to show.".to_owned()))?;
        let outside_id = target.id.clone();
        let name = self.def(target)?.name.clone();
        self.log("public", &format!("{} shows {name} from outside the game.", self.name(actor)), None)?;
        self.state.player_vote_effect = Some(literal(json!({
            "kind": "takeOutsideIntoHand", "actorSeat": actor, "outsideId": outside_id,
        }))?);
        self.open_native_player_vote(actor)
    }

    fn settle_native_player_vote(&mut self, passed: bool) -> EngineResult<()> {
        if let Some(effect) = self.state.player_vote_effect.take()
            && passed
            && let Some(card) = self.state.instances.get(&effect.outside_id).filter(|card| {
                card.zone == ZoneName::Outside && card.owner_seat == effect.actor_seat
            })
        {
            let name = self.def(card)?.name.clone();
            self.move_zone(&effect.outside_id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&effect.outside_id)?;
            card.face_down = true;
            card.secret_key = format!("hand-{}-{serial}", effect.outside_id);
            self.log(
                "public",
                &format!("{} takes {name} into hand.", self.name(&effect.actor_seat)),
                None,
            )?;
        }
        Ok(())
    }

    // TS openPlayerVote and its ordinary unit-weight ballot.
    pub(crate) fn open_native_player_vote(&mut self, actor: &str) -> EngineResult<()> {
        self.native_player_vote_guard()?;
        if self.state.vote_round.is_some() {
            return Err(EngineError::Unsupported("openPlayerVote: a current vote"));
        }
        let mut order: Vec<_> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        if let Some(position) = order.iter().position(|seat| seat == actor) {
            let chair = order.remove(position);
            order.insert(0, chair);
        }
        let id = format!("vote-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.vote_round = Some(literal(json!({
            "id": id, "kind": "player", "phase": "before", "yesAmbassadors": [],
        }))?);
        self.ask_native_seat_ballot(VoteRoundKind::Player, &id, &order, 0, &JsRecord::new(), false)
    }

    fn open_native_isa_vote(&mut self, actor: &str) -> EngineResult<()> {
        let mut order: Vec<_> = self.state.isa.members.iter()
            .filter(|id| active_factions(&self.state).any(|seat| seat.seat_id.as_str() == id.as_str()))
            .cloned().collect();
        let chair = self.state.council_vote_effect.as_ref().map(|effect| effect.chair.as_str())
            .or(self.state.isa.founder_seat.as_deref()).unwrap_or(actor);
        if order.iter().any(|id| id == chair) {
            let chair = chair.to_owned();
            order.retain(|id| id != &chair);
            order.insert(0, chair);
        }
        let id = format!("vote-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.vote_round = Some(literal(json!({
            "id": id, "kind": "isa", "phase": "before", "yesAmbassadors": [],
        }))?);
        self.ask_native_seat_ballot(VoteRoundKind::Isa, &id, &order, 0, &JsRecord::new(), false)
    }

    // ts: Engine.lateConflictTyrant, whose controller casts every ISA ballot
    pub(super) fn isa_ballot_chooser(&self, seat: &str) -> EngineResult<String> {
        let tyrants = self.late_conflict_converted(crate::model::ConflictBehaviorLateConflictKind::Tyranny)?;
        Ok(tyrants.first().map_or(seat, |tyrant| tyrant.controller_seat.as_str()).to_owned())
    }

    pub(super) fn native_isa_vote_weight(&self, id: &str) -> EngineResult<i64> {
        let seat = faction(&self.state, id)?;
        if let Some(ambassador) = self.ambassador_card(seat)
            && ambassador.controller_seat == id
            && self.active_host_enhancements(ambassador)?.iter().any(|entry| {
                entry.continuity_policy == Some(crate::model::ContinuityCardPolicy::IsaPresident)
            })
        {
            return Ok(2);
        }
        Ok(1)
    }

    fn native_player_vote_guard(&self) -> EngineResult<()> {
        self.seat_vote_guard(VoteRoundKind::Player)
    }

    fn seat_vote_guard(&self, kind: VoteRoundKind) -> EngineResult<()> {
        if kind == VoteRoundKind::Player && self.state.council_vote_effect.is_some() {
            return Err(EngineError::Unsupported("player vote: a distinct settlement effect"));
        }
        Ok(())
    }

    fn ask_native_seat_ballot(
        &mut self,
        kind: VoteRoundKind,
        round_id: &str,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
        ordered: bool,
    ) -> EngineResult<()> {
        let isa = kind == VoteRoundKind::Isa;
        let Some(seat) = order.get(index) else {
            if self.offer_backroom(order, votes, isa, false, !isa)? {
                return Ok(());
            }
            self.monitored_ballot_closed()?;
            let mut yes = 0i128;
            let mut no = 0i128;
            for id in order {
                let weight = if isa { i128::from(self.native_isa_vote_weight(id)?) } else { 1 };
                match votes.get(id).map(String::as_str) {
                    Some("yes") => yes += weight,
                    Some("no") => no += weight,
                    _ => {}
                }
            }
            let passed = yes > no;
            self.note_native_vote_result(passed)?;
            let message = if passed { "The measure passes." } else { "The measure fails." };
            self.log("public", message, None)?;
            if isa && self.state.council_vote_effect.is_some() {
                let yes_seats: Vec<_> = order.iter().filter(|id| votes.get(id.as_str()).is_some_and(|vote| vote == "yes"))
                    .cloned().collect();
                return self.resolve_council_vote(yes, no, &yes_seats);
            }
            if kind == VoteRoundKind::Player {
                self.settle_native_player_vote(passed)?;
            }
            return self.finish_native_vote(&VoteRoundAfter { aftermath_play_id: None, after_conflict_id: None });
        };
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("Player ballot: missing round"))?;
        round.phase = VoteRoundPhase::Ballot;
        let effect = self.state.council_vote_effect.as_ref().filter(|_| isa);
        if let Some(effect) = effect && !ordered && index + 1 < order.len() {
            let options: Vec<_> = order.iter().skip(index).map(|id| json!({"id": id, "label": self.name(id)})).collect();
            let choice = self.choice(json!({
                "questionSourceId": effect.source_id, "chooserSeat": effect.chair, "kind": "list",
                "optional": false, "visibility": "public", "prompt": "Choose who votes next.",
                "publicPrompt": format!("{} is ordering the vote.", self.name(&effect.chair)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "council-vote-order", "order": order, "index": index, "votes": votes, "isa": true, "league": false,
            }))?)?;
            self.prompt(choice);
            return Ok(());
        }
        let question_source = effect.map(|effect| effect.source_id.clone());
        let chooser = if isa { self.isa_ballot_chooser(seat)? } else { seat.clone() };
        let cancel_entries: Map<String, Value> = self.political_pull_sources(&chooser)?.into_iter()
            .map(|source| (source.id.clone(), json!(source.entry_generation)))
            .collect();
        let prompt = self.choice(json!({
            "questionSourceId": question_source, "chooserSeat": chooser, "kind": "vote", "optional": false, "visibility": "public",
            "prompt": if isa { "ISA vote: yes, no, or abstain." } else { "Player vote: yes, no, or abstain." },
            "publicPrompt": format!("{} is casting the vote of {}.", self.name(&chooser), self.name(seat)),
            "options": [
                {"id": "yes", "label": "Yes"},
                {"id": "no", "label": "No"},
                {"id": "abstain", "label": "Abstain"}
            ],
            "min": 1, "max": 1,
        }), literal(json!({
            "flow": "vote", "order": order, "index": index, "votes": votes, "isa": isa,
            "league": false, "playerVote": !isa, "voteRoundId": round_id, "ballotSeat": seat,
            "cancelEntries": cancel_entries,
        }))?)?;
        self.prompt(prompt);
        Ok(())
    }

    pub(super) fn answer_native_seat_vote(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        options: &[String],
    ) -> EngineResult<()> {
        let mut ballot: Ballot = literal(serde_json::to_value(&pending.resume).map_err(|error| {
            EngineError::Unrepresentable(format!("Player ballot: {error}"))
        })?)?;
        let round = self.state.vote_round.as_ref()
            .ok_or(EngineError::Invariant("Player ballot: missing round"))?;
        let seat = ballot.order.get(ballot.index)
            .ok_or(EngineError::Invariant("Player ballot: missing voter"))?;
        let kind = round.kind;
        let isa = kind == VoteRoundKind::Isa;
        self.seat_vote_guard(kind)?;
        let chooser = if isa { self.isa_ballot_chooser(seat)? } else { seat.clone() };
        if kind == VoteRoundKind::Council || round.phase != VoteRoundPhase::Ballot
            || round.id != ballot.vote_round_id || ballot.player_vote == isa || ballot.isa != isa || ballot.league
            || chooser != actor || ballot.ballot_seat != *seat
        {
            return Err(EngineError::Rejected("That player ballot changed.".to_owned()));
        }
        let [option] = options else {
            return Err(EngineError::Rejected("Choose one player vote.".to_owned()));
        };
        if !matches!(option.as_str(), "yes" | "no" | "abstain") {
            return Err(EngineError::Rejected("Choose one player vote.".to_owned()));
        }
        let seat = seat.clone();
        self.monitored_cast_vote(actor, pending, option)?;
        if option == "no" {
            self.war_crimes_no_vote(&ballot.ballot_seat)?;
        }
        ballot.votes.insert(seat, option.clone())?;
        self.ask_native_seat_ballot(kind, &ballot.vote_round_id, &ballot.order, ballot.index + 1, &ballot.votes, false)
    }

    pub(crate) fn native_council_vote_controller(&mut self, seat: &str) -> EngineResult<String> {
        let Some(round) = self.state.vote_round.as_ref().filter(|round| round.kind == VoteRoundKind::Council)
        else { return Ok(seat.to_owned()) };
        if round.vote_controllers.is_none() {
            let id = round.id.clone();
            let controllers = self.bind_council_vote_controllers(&id)?;
            self.state.vote_round.as_mut().ok_or(NO_ROUND)?.vote_controllers = Some(controllers);
        }
        Ok(self.council_chooser(seat).to_owned())
    }

    fn council_chooser<'a>(&'a self, ballot_seat: &'a str) -> &'a str {
        self.state.vote_round.as_ref().and_then(|round| round.vote_controllers.as_ref())
            .and_then(|controllers| controllers.get(ballot_seat))
            .map_or(ballot_seat, String::as_str)
    }

    pub(super) fn cancel_native_council_vote(&mut self, actor: &str) -> EngineResult<()> {
        self.state.response_queue.clear();
        self.state.response_index = 0;
        self.log("public", &format!(
            "{} cancels the Babylon 5 vote; its results are not applied.", self.name(actor)
        ), None)?;
        let effect = self.state.council_vote_effect.take();
        self.finish_native_vote(&VoteRoundAfter {
            aftermath_play_id: effect.as_ref().and_then(|effect| effect.aftermath_play_id.clone()),
            after_conflict_id: effect.and_then(|effect| effect.after_conflict_id),
        })
    }

    fn council_race_abstentions(&self) -> EngineResult<Vec<crate::model::VoteRoundRaceAbstentions>> {
        let mut entries = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.neutralized || !self.behavior(source)?.is_some_and(|behavior| {
                behavior.aftermath.as_ref().is_some_and(|effect| effect.next_council_race_abstention == Some(true))
            }) || self.host_text_blanked(source)? {
                continue;
            }
            let targets = self.faction_enhancement_targets(source)?;
            let target = targets.first().unwrap_or(&source.controller_seat);
            entries.push(crate::model::VoteRoundRaceAbstentions {
                id: source.id.clone(),
                generation: source.entry_generation,
                race: faction(&self.state, target)?.race.clone(),
            });
        }
        Ok(entries)
    }

    // ts: Engine.finishVoteRound
    pub(super) fn finish_native_vote(&mut self, after: &VoteRoundAfter) -> EngineResult<()> {
        if let Some(round) = self.state.vote_round.as_ref().filter(|round| round.kind == VoteRoundKind::Council) {
            if let Some(rules) = self.state.council_abstentions.as_mut() {
                rules.retain(|rule| !round.abstention_ids.as_ref().is_some_and(|ids| ids.contains(&rule.id)));
            }
            let race_entries = round.race_abstentions.clone().unwrap_or_default();
            if !race_entries.is_empty() {
                self.with_discard_batch(|engine| {
                    for entry in race_entries {
                        if engine.state.instances.get(&entry.id).is_some_and(|card| {
                            card.entry_generation == entry.generation && engine.in_play(card)
                        }) {
                            engine.remove_instance(&entry.id, ZoneName::Discard)?;
                            engine.instance_mut(&entry.id)?.face_down = false;
                        }
                    }
                    Ok(())
                })?;
            }
        }
        let sponsored = self.state.vote_round.take().and_then(|round| round.sponsored);
        if let Some(id) = after.after_conflict_id.as_deref() {
            self.finish_stop_hostilities(id)?;
        }
        if let Some(sponsored) = sponsored && self.state.instances.get(&sponsored.id)
            .is_some_and(|source| source.entry_generation == sponsored.generation)
        {
            self.state.active_seat = Some(sponsored.actor);
            self.open_character_sponsored_responses()?;
        }
        if let Some(id) = after.after_conflict_id.as_deref()
            .filter(|id| self.state.resolving_conflict_id.as_deref() == Some(*id))
        {
            return self.continue_resolved_conflict(id);
        }
        if after.aftermath_play_id.as_ref().is_some_and(|id| self.state.aftermath_plays.iter().any(|play| play.id == *id)) {
            return self.advance_aftermath_round();
        }
        Ok(())
    }

    fn backroom_available(&self, source: &crate::model::CardInstance) -> EngineResult<bool> {
        let seat = faction(&self.state, &source.controller_seat)?;
        Ok(self.in_play(source) && !source.face_down && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|effect| effect.leaders_world_backroom == Some(true))
            })
            && source.attached_to.as_deref().is_some_and(|id| {
                seat.ambassador_instance_id.as_deref() == Some(id)
                    && self.state.instances.get(id).is_some_and(|host| self.in_play(host))
            }))
    }

    fn backroom_targets(&self, order: &[String], votes: &JsRecord<String>, virtual_races: bool) -> EngineResult<Vec<Value>> {
        let mut targets = Vec::new();
        for id in order.iter().filter(|id| votes.get(id.as_str()).is_some_and(|vote| vote == "abstain")) {
            let owner = self.council_ballot_owner(id);
            let seat = faction(&self.state, owner)?;
            let Some(ambassador) = self.state.instances.get(id).or_else(|| self.ambassador_card(seat)) else {
                continue;
            };
            if seat.race != "Vorlon"
                && (seat.ambassador_instance_id.as_ref() == Some(&ambassador.id) || self.species_ambassador(ambassador)?)
            {
                targets.push(json!({"id": id, "label": format!("{}'s abstention", self.name(owner))}));
            }
        }
        if !virtual_races {
            return Ok(targets);
        }
        let round = self.state.vote_round.as_ref().ok_or(NO_ROUND)?;
        for race in ["Human", "Minbari", "Centauri", "Narn"] {
            let id = format!("absent-{race}");
            if !active_factions(&self.state).any(|seat| seat.race == race)
                && round.backroom_virtual_votes.as_ref().and_then(|votes| votes.get(&id))
                    .is_none_or(|vote| vote.is_empty() || vote == "abstain")
            {
                targets.push(json!({"id": id, "label": format!("{race} ambassador's abstention (race not being played)")}));
            }
        }
        Ok(targets)
    }

    // ts: Engine.leadersWorldOfferBackroom
    fn offer_backroom(
        &mut self, order: &[String], votes: &JsRecord<String>, isa: bool, league: bool, player: bool,
    ) -> EngineResult<bool> {
        let Some(round) = self.state.vote_round.as_ref() else { return Ok(false) };
        let stage = if league { "league" } else { "ordinary" };
        let mut found = None;
        for card in self.state.instances.values() {
            let key = format!("{stage}:{}:{}", card.id, card.entry_generation);
            if self.backroom_available(card)? && !round.backroom_used.as_ref().is_some_and(|used| used.contains(&key)) {
                found = Some((card.id.clone(), card.entry_generation, card.controller_seat.clone(), key));
                break;
            }
        }
        let Some((source, generation, actor, key)) = found else { return Ok(false) };
        let mut options = self.backroom_targets(order, votes, !isa && !league && !player)?;
        if options.is_empty() {
            return Ok(false);
        }
        let round_id = round.id.clone();
        options.insert(0, json!({"id": "decline", "label": "Decline"}));
        self.state.vote_round.as_mut().ok_or(NO_ROUND)?.backroom_used.get_or_insert_default().push(key);
        let resume = literal(json!({
            "flow": "leaders-backroom", "stage": "target", "sourceId": source, "generation": generation,
            "roundId": round_id, "votes": votes, "isa": isa, "order": order, "league": league, "playerVote": player,
        }))?;
        self.prompt_backroom(&source, &actor, "list", true,
            "Backroom Dealing: choose an abstaining ambassador's vote to alter.",
            &format!("{} may alter an abstaining vote.", self.name(&actor)), options, resume)?;
        Ok(true)
    }

    // ts: Engine.leadersWorldBackroomTally
    fn tally_backroom(&mut self, round_id: &str, resume: &Map<String, Value>, votes: &JsRecord<String>) -> EngineResult<()> {
        let flag = |key: &str| resume.get(key).and_then(Value::as_bool) == Some(true);
        let order: Vec<String> = literal(resume.get("order").cloned().ok_or(NO_ROUND)?)?;
        let kind = match (flag("isa"), flag("playerVote")) {
            (true, _) => VoteRoundKind::Isa,
            (false, true) => VoteRoundKind::Player,
            (false, false) => return self.finish_ordinary_council_tally(&order, votes, flag("league")),
        };
        self.ask_native_seat_ballot(kind, round_id, &order, order.len(), votes, false)
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn prompt_backroom(
        &mut self,
        source: &str,
        actor: &str,
        kind: &str,
        optional: bool,
        prompt: &str,
        public_prompt: &str,
        options: Vec<Value>,
        resume: Map<String, Value>,
    ) -> EngineResult<()> {
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": actor, "kind": kind, "optional": optional,
            "visibility": "public", "prompt": prompt, "publicPrompt": public_prompt,
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_ordinary_backroom(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That Backroom Dealing entry changed.".to_owned());
        let mut resume: Map<String, Value> = literal(json!(pending.resume))?;
        let text = |key| pending.resume.get(key).and_then(Value::as_str).ok_or_else(changed);
        let source = text("sourceId")?;
        let round_id = text("roundId")?;
        let stage = text("stage")?;
        if self.state.vote_round.as_ref().is_none_or(|round| round.id != round_id) {
            return Err(EngineError::Rejected("That vote has ended.".to_owned()));
        }
        let virtual_races = !["isa", "league", "playerVote"].iter()
            .any(|key| pending.resume.get(*key).and_then(Value::as_bool) == Some(true));
        let order: Vec<String> = literal(pending.resume.get("order").cloned().ok_or_else(changed)?)?;
        let mut votes: JsRecord<String> = literal(pending.resume.get("votes").cloned().ok_or_else(changed)?)?;
        if stage != "counter" {
            let card = self.state.instances.get(source).filter(|card| {
                card.controller_seat == actor && pending.resume.get("generation").and_then(Value::as_i64)
                    == Some(card.entry_generation)
            }).ok_or_else(changed)?;
            if !self.backroom_available(card)? {
                return Err(changed());
            }
        }
        match stage {
            "target" if option == "decline" => self.tally_backroom(round_id, &resume, &votes),
            "target" => {
                if !self.backroom_targets(&order, &votes, virtual_races)?.iter().any(|target| target["id"].as_str() == Some(option)) {
                    return Err(EngineError::Rejected("Choose a current non-Vorlon abstention.".to_owned()));
                }
                resume.insert("stage".to_owned(),json!("direction"));
                resume.insert("targetId".to_owned(),json!(option));
                self.prompt_backroom(source, actor, "list", false, "Choose the new vote.",
                    &format!("{} is altering an abstention.", self.name(actor)),
                    vec![json!({"id": "yes", "label": "Yes"}),json!({"id": "no", "label": "No"})], resume)
            }
            "direction" if matches!(option,"yes" | "no") => {
                let maximum = super::helpers::safe_integer(self.actor_spendable(actor)?.floor(), "Backroom payment")?;
                let rows = (0..=maximum).map(|amount| json!({"id": format!("amount:{amount}"), "label": format!("Apply {amount}")})).collect();
                resume.insert("stage".to_owned(),json!("payment"));
                resume.insert("vote".to_owned(),json!(option));
                resume.insert("maximum".to_owned(),json!(maximum));
                self.prompt_backroom(source, actor, "amount", false, "Apply influence with Backroom Dealing.",
                    &format!("{} is choosing the Backroom Dealing payment.", self.name(actor)), rows, resume)
            }
            "direction" => Err(EngineError::Rejected("Choose yes or no.".to_owned())),
            "payment" => {
                let target = text("targetId")?;
                let maximum = pending.resume.get("maximum").and_then(Value::as_i64).ok_or_else(changed)?;
                let amount = option.strip_prefix("amount:").and_then(|text| text.parse::<i64>().ok())
                    .filter(|amount| (0..=maximum).contains(amount))
                    .ok_or_else(|| EngineError::Rejected("Choose an offered influence amount.".to_owned()))?;
                let vote = text("vote")?;
                if !matches!(vote, "yes" | "no") || !self.backroom_targets(&order, &votes, virtual_races)?.iter()
                    .any(|row| row["id"].as_str() == Some(target)) {
                    return Err(EngineError::Rejected("That ambassador is no longer abstaining.".to_owned()));
                }
                if let Some(error) = self.pay_influence(actor, amount as f64)? {
                    return Err(EngineError::Rejected(error));
                }
                self.set_backroom_vote(target, vote, &mut votes)?;
                resume.insert("stage".to_owned(),json!("counter"));
                resume.insert("amount".to_owned(),json!(amount));
                resume.insert("counters".to_owned(),json!(self.turn_order()));
                resume.insert("counterIndex".to_owned(),json!(0));
                resume.insert("votes".to_owned(),json!(votes));
                self.advance_backroom_counter(resume)
            }
            "counter" => {
                let counters: Vec<String> = literal(pending.resume.get("counters").cloned().ok_or_else(changed)?)?;
                let index = pending.resume.get("counterIndex").and_then(Value::as_u64)
                    .and_then(|value| usize::try_from(value).ok()).ok_or_else(changed)?;
                if counters.get(index).map(String::as_str) != Some(actor) {
                    return Err(EngineError::Rejected("It is another player's counterpayment opportunity.".to_owned()));
                }
                if option == "pass" {
                    resume.insert("counterIndex".to_owned(),json!(index + 1));
                    return self.advance_backroom_counter(resume);
                }
                if option != "counter" {
                    return Err(EngineError::Rejected("Choose whether to counter the altered vote.".to_owned()));
                }
                let amount = pending.resume.get("amount").and_then(Value::as_i64)
                    .and_then(|amount| amount.checked_add(1)).ok_or_else(changed)?;
                let target = text("targetId")?;
                if let Some(error) = self.pay_influence(actor, amount as f64)? {
                    return Err(EngineError::Rejected(error));
                }
                self.set_backroom_vote(target, "abstain", &mut votes)?;
                self.tally_backroom(round_id, &resume, &votes)
            }
            _ => Err(changed()),
        }
    }

    fn set_backroom_vote(&mut self, target: &str, vote: &str, votes: &mut JsRecord<String>) -> EngineResult<()> {
        if target.starts_with("absent-") {
            self.state.vote_round.as_mut().ok_or(NO_ROUND)?.backroom_virtual_votes
                .get_or_insert_default().insert(target.to_owned(),vote.to_owned())?;
        } else {
            votes.insert(target.to_owned(),vote.to_owned())?;
            if self.state.vote_round.as_ref().is_none_or(|round| round.kind != VoteRoundKind::Council) {
                return Ok(());
            }
            let seat = self.council_ballot_owner(target).to_owned();
            let card = match self.state.instances.get(target) {
                Some(card) => Some(card),
                None => self.ambassador_card(faction(&self.state, &seat)?),
            };
            let ambassador = card.map(|card| VoteRoundYesAmbassadors {
                id: card.id.clone(), generation: card.entry_generation, seat_id: seat.clone(),
            });
            if let Some(ambassador) = ambassador {
                let round = self.state.vote_round.as_mut().ok_or(NO_ROUND)?;
                round.yes_ambassadors.retain(|entry| entry.id != ambassador.id);
                let no = round.no_ambassadors.get_or_insert_default();
                no.retain(|entry| entry.id != ambassador.id);
                match vote {
                    "yes" => round.yes_ambassadors.push(ambassador),
                    "no" => no.push(ambassador),
                    _ => {}
                }
            }
        }
        Ok(())
    }

    fn advance_backroom_counter(&mut self, mut resume: Map<String, Value>) -> EngineResult<()> {
        let counters: Vec<String> = literal(resume.get("counters").cloned().ok_or(NO_ROUND)?)?;
        let index = resume.get("counterIndex").and_then(Value::as_u64).and_then(|value| usize::try_from(value).ok()).ok_or(NO_ROUND)?;
        let amount = resume.get("amount").and_then(Value::as_i64).and_then(|amount| amount.checked_add(1)).ok_or(NO_ROUND)?;
        let source = resume.get("sourceId").and_then(Value::as_str).ok_or(NO_ROUND)?.to_owned();
        for (index, actor) in counters.iter().enumerate().skip(index) {
            if faction(&self.state,actor)?.eliminated || self.actor_spendable(actor)? < amount as f64 {
                continue;
            }
            resume.insert("counterIndex".to_owned(),json!(index));
            return self.prompt_backroom(&source, actor, "list", true,
                &format!("Apply {amount} influence to return the altered vote to abstain?"),
                &format!("{} may counter Backroom Dealing.", self.name(actor)),
                vec![json!({"id": "pass", "label": "Pass"}),
                     json!({"id": "counter", "label": format!("Apply {amount}; return vote to abstain")})], resume);
        }
        let round = resume.get("roundId").and_then(Value::as_str).ok_or(NO_ROUND)?;
        let votes: JsRecord<String> = literal(resume.get("votes").cloned().ok_or(NO_ROUND)?)?;
        self.tally_backroom(round, &resume, &votes)
    }

    fn ballot_seats(&self) -> Option<&JsRecord<String>> {
        self.state.council_vote_effect.as_ref().and_then(|effect| effect.ballot_seats.as_ref())
            .or_else(|| self.state.vote_round.as_ref().and_then(|round| round.league_ballot_seats.as_ref()))
    }

    /// The card a ballot belongs to: the listed card itself, or its seat's ambassador.
    fn ballot_ambassador(&self, voter: &str, seat: &str) -> EngineResult<Option<&crate::model::CardInstance>> {
        if self.ballot_seats().is_some_and(|seats| seats.get(voter).is_some()) {
            return Ok(self.state.instances.get(voter));
        }
        Ok(self.ambassador_card(faction(&self.state, seat)?))
    }

    // ts: Engine.lateConflictBallotOwner
    pub(super) fn council_ballot_owner<'a>(&'a self, voter: &'a str) -> &'a str {
        self.ballot_seats().and_then(|seats| seats.get(voter)).map_or(voter, String::as_str)
    }

    fn open_league_support_vote(
        &mut self,
        order: &[String],
        votes: &JsRecord<String>,
        yes: i128,
        no: i128,
        yes_seats: &[String],
    ) -> EngineResult<bool> {
        if active_factions(&self.state).any(|seat| seat.race == "Non-Aligned") {
            return Ok(false);
        }
        let Some(actor) = self.state.league_support_seat.clone().filter(|actor| {
            active_factions(&self.state).any(|seat| seat.seat_id == *actor)
        }) else { return Ok(false) };
        let mut seats = JsRecord::new();
        seats.insert("league".to_owned(), actor.clone())?;
        if let Some(round) = self.state.vote_round.as_mut() {
            round.league_ballot_seats = Some(seats.clone());
        }
        if let Some(effect) = self.state.council_vote_effect.as_mut() {
            effect.council_yes = Some(i64::try_from(yes).map_err(|_| OVERFLOW)?);
            effect.council_no = Some(i64::try_from(no).map_err(|_| OVERFLOW)?);
            effect.yes_seats = yes_seats.to_vec();
            effect.ballot_seats = Some(seats);
        }
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "vote", "optional": false, "visibility": "public",
            "prompt": "Cast the League tie-breaking vote.",
            "publicPrompt": format!("{} controls the League tie-break.", self.name(&actor)),
            "options": [
                {"id": "yes", "label": "Yes"}, {"id": "no", "label": "No"},
                {"id": "abstain", "label": "Abstain"},
            ],
            "min": 1, "max": 1,
        }), literal(json!({"flow": "league-support-vote", "votes": votes, "order": order}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_league_support_vote(&mut self, actor: &str, options: &[String]) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That League vote changed.".to_owned());
        let [answer] = options else { return Err(changed()) };
        if self.state.league_support_seat.as_deref() != Some(actor)
            || !matches!(answer.as_str(), "yes" | "no" | "abstain")
        {
            return Err(changed());
        }
        let mut votes = JsRecord::new();
        votes.insert("league".to_owned(), answer.clone())?;
        self.finish_ordinary_council_tally(&["league".to_owned()], &votes, true)
    }

    fn open_league_tie_break(
        &mut self,
        yes: i128,
        no: i128,
        yes_seats: &[String],
    ) -> EngineResult<bool> {
        let mut order = Vec::new();
        let mut seats = JsRecord::new();
        if active_factions(&self.state).any(|seat| seat.race == "Non-Aligned") {
            for card in self.state.instances.values() {
                if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                    && self.loyal_to(card, Some("Non-Aligned"))? && self.species_ambassador(card)?
                    && !faction(&self.state, &card.controller_seat)?.eliminated
                {
                    order.push(card.id.clone());
                    seats.insert(card.id.clone(), card.controller_seat.clone())?;
                }
            }
        }
        let id = self.state.vote_round.as_ref().map(|round| round.id.clone()).unwrap_or_default();
        let effect = self.state.council_vote_effect.as_mut();
        let has_effect = effect.is_some();
        if let Some(effect) = effect {
            effect.council_yes = Some(i64::try_from(yes).map_err(|_| OVERFLOW)?);
            effect.council_no = Some(i64::try_from(no).map_err(|_| OVERFLOW)?);
            effect.yes_seats = yes_seats.to_vec();
            if !order.is_empty() {
                effect.ballot_seats = Some(seats.clone());
            }
        }
        // Without a League vote through the effect, the round's own ballots are the League's.
        if (!has_effect || order.is_empty())
            && let Some(round) = self.state.vote_round.as_mut()
        {
            round.league_ballot_seats = Some(seats);
        }
        if order.is_empty() {
            return Ok(false);
        }
        self.ask_ordinary_council_vote(&id, &order, 0, &JsRecord::new(), true)?;
        Ok(true)
    }

    pub(super) fn political_pull_sources(&self, actor: &str) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat == actor && self.in_play(card) && !card.face_down
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.aftermath.as_ref()
                        .is_some_and(|effect| effect.cancel_council_vote_on_ballot == Some(true))
                })
                && !self.host_text_blanked(card)?
                && self.faction_enhancement_targets(card)?.iter().any(|target| target == actor)
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    pub(super) fn has_hidden_council_contingencies(&self) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if card.face_down && self.in_play(card) && card.attached_to.as_deref().is_some_and(|host| !host.is_empty())
                && self.def(card)?.primary_type == CardType::Contingency
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(super) fn finish_council_responses(&mut self, trigger: ContingencyTrigger) -> EngineResult<()> {
        if trigger == ContingencyTrigger::CouncilVotePassed {
            let after = self.state.vote_round.as_ref().and_then(|round| round.after.clone())
                .unwrap_or(VoteRoundAfter { aftermath_play_id: None, after_conflict_id: None });
            return self.finish_native_vote(&after);
        }
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("Council response: missing vote round"))?;
        let round_id = round.id.clone();
        let ballot = round.ballot.clone().ok_or(EngineError::Invariant("Council response: missing ballot"))?;
        let index = usize::try_from(ballot.index).map_err(|_| EngineError::Invariant("Council response: ballot index"))?;
        self.ask_ordinary_council_ballot(&round_id, &ballot.order, index, &ballot.votes, ballot.league, true, ballot.ordered)
    }

    fn ask_ordinary_council_vote(
        &mut self,
        round: &str,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
        league: bool,
    ) -> EngineResult<()> {
        self.ask_ordinary_council_ballot(round, order, index, votes, league, false, false)
    }

    fn finish_ordinary_council_tally(
        &mut self,
        order: &[String],
        votes: &JsRecord<String>,
        league: bool,
    ) -> EngineResult<()> {
        if self.offer_backroom(order, votes, false, league, false)? {
            return Ok(());
        }
        self.monitored_ballot_closed()?;
        let mut yes = 0i128;
        let mut no = 0i128;
        let mut no_races = self.state.vote_round.as_ref().and_then(|round| round.no_races.clone()).unwrap_or_default();
        let mut voter_races = Vec::new();
        for id in order {
            let weight = if league {
                1
            } else {
                i128::from(faction(&self.state, self.council_ballot_owner(id))?.vote_weight) + 1
            };
            match votes.get(id).map(String::as_str) {
                Some("yes") => yes += weight,
                Some("no") => {
                    no += weight;
                    if !league {
                        voter_races.push(match self.state.instances.get(id) {
                            Some(card) => self.race(card)?.unwrap_or_default(),
                            None => faction(&self.state, id)?.race.clone(),
                        });
                    }
                }
                _ => {}
            }
        }
        if !league && let Some(round) = self.state.vote_round.as_ref() {
            for (id, value) in round.backroom_virtual_votes.iter().flat_map(|votes| votes.iter()) {
                match value.as_str() {
                    "yes" => yes += 1,
                    "no" => {
                        no += 1;
                        no_races.extend(id.strip_prefix("absent-").map(str::to_owned));
                    }
                    _ => {}
                }
            }
            match round.proxy_vote.as_ref().map(|proxy| proxy.vote.as_str()) {
                Some("yes") => yes += 1,
                Some("no") => no += 1,
                _ => {}
            }
        }
        no_races.extend(voter_races);
        if league && no > yes {
            no_races.push("Non-Aligned".to_owned());
        }
        if let Some(round) = self.state.vote_round.as_mut() {
            let mut races: Vec<String> = Vec::new();
            for race in no_races {
                if !races.contains(&race) {
                    races.push(race);
                }
            }
            round.no_races = Some(races);
        }
        let yes_seats = |engine: &Self| -> Vec<String> {
            order.iter().filter(|id| votes.get(id.as_str()).is_some_and(|vote| vote == "yes"))
                .map(|id| engine.council_ballot_owner(id).to_owned()).collect()
        };
        if !league && yes == no {
            let voters = yes_seats(self);
            if self.open_league_support_vote(order, votes, yes, no, &voters)?
                || self.open_league_tie_break(yes, no, &voters)?
            {
                return Ok(());
            }
        }
        if league && yes != no {
            self.award_ordinary_league_power()?;
        }
        if let Some(effect) = self.state.council_vote_effect.as_ref() {
            let mut voters: Vec<String> = Vec::new();
            // A tie without League ambassadors cleared the listed ballots by now, as in TypeScript.
            for seat in effect.yes_seats.iter().cloned().chain(yes_seats(self)) {
                if !voters.contains(&seat) {
                    voters.push(seat);
                }
            }
            if league {
                let (passed, opposed) = (yes > no, no > yes);
                yes = i128::from(effect.council_yes.unwrap_or(0)) + i128::from(passed);
                no = i128::from(effect.council_no.unwrap_or(0)) + i128::from(opposed);
            }
            self.note_native_vote_result(yes > no)?;
            self.log("public", if yes > no { "The measure passes." } else { "The measure fails." }, None)?;
            return self.resolve_council_vote(yes, no, &voters);
        }
        self.note_native_vote_result(yes > no)?;
        let message = if league && yes == no { "The League tie vote abstains." }
            else if yes > no { "The measure passes." }
            else { "The measure fails." };
        self.log("public", message, None)?;
        self.complete_vote_round(VoteRoundAfter { aftermath_play_id: None, after_conflict_id: None })
    }

    fn award_ordinary_league_power(&mut self) -> EngineResult<()> {
        if self.state.vote_round.as_ref().is_some_and(|round| round.league_power_awarded == Some(true)) {
            return Ok(());
        }
        let mut awards = Vec::new();
        for seat in active_factions(&self.state) {
            for card in self.state.instances.values() {
                if card.zone != ZoneName::Agenda || card.controller_seat != seat.seat_id
                    || card.face_down || card.uncontrolled_global == Some(true)
                {
                    continue;
                }
                let amount = self.behavior(card)?.and_then(|behavior| behavior.agenda.as_ref()
                    .and_then(|agenda| agenda.league_tie_power));
                let Some(amount) = amount.filter(|amount| amount.0 != 0.0) else { continue };
                if !self.host_text_blanked(card)? {
                    let power = super::helpers::safe_integer(amount.0, "league tie power")?;
                    awards.push((seat.seat_id.clone(), power, crate::model::FactionStatePermanentAgendaPower {
                        definition_id: card.definition_id.clone(),
                        amount,
                        source_id: Some(card.id.clone()),
                        source_generation: Some(crate::model::JsNumber(card.entry_generation as f64)),
                        printed_race: Some(self.def(card)?.printed_race.clone()),
                    }));
                }
            }
        }
        if let Some(round) = self.state.vote_round.as_mut() {
            round.league_power_awarded = Some(true);
        }
        for (seat, power, receipt) in awards {
            let seat = self.faction_mut(&seat)?;
            seat.power_bonus += power;
            seat.permanent_agenda_power.get_or_insert_default().push(receipt);
        }
        Ok(())
    }

    pub(crate) fn probe_finish_native_vote_tally(
        &mut self,
        order: &[String],
        votes: &JsRecord<String>,
        isa: bool,
        league: bool,
        player: bool,
    ) -> EngineResult<()> {
        if (player && self.state.council_vote_effect.is_some()) || self.state.player_vote_effect.is_some()
            || (isa && league) || (player && (isa || league))
        {
            return Err(EngineError::Unsupported("finishVoteTally: a distinct ballot settlement"));
        }
        if isa || player {
            let kind = if isa { VoteRoundKind::Isa } else { VoteRoundKind::Player };
            return self.ask_native_seat_ballot(kind, "", order, order.len(), votes, false);
        }
        self.finish_ordinary_council_tally(order, votes, league)
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    pub(crate) fn probe_resume_native_ballot(
        &mut self,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
        isa: bool,
        league: bool,
        player: bool,
        ordered: bool,
        responded: bool,
    ) -> EngineResult<()> {
        let kind = if player { VoteRoundKind::Player }
            else if isa { VoteRoundKind::Isa }
            else { VoteRoundKind::Council };
        self.seat_vote_guard(kind)?;
        let round = self.state.vote_round.as_ref()
            .filter(|round| round.kind == kind && round.phase != VoteRoundPhase::Passed)
            .ok_or(EngineError::Unsupported("askVote: a distinct ballot round"))?;
        let id = round.id.clone();
        if kind == VoteRoundKind::Council {
            return self.ask_ordinary_council_ballot(&id, order, index, votes, league, responded, ordered);
        }
        if league || (isa && player) {
            return Err(EngineError::Unsupported("askVote: a distinct seat ballot"));
        }
        self.ask_native_seat_ballot(kind, &id, order, index, votes, ordered)
    }

    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn ask_ordinary_council_ballot(
        &mut self,
        round: &str,
        order: &[String],
        index: usize,
        votes: &JsRecord<String>,
        league: bool,
        responded: bool,
        ordered: bool,
    ) -> EngineResult<()> {
        // Binds the vote controls of this round; the chooser is read below.
        self.native_council_vote_controller("")?;
        let Some(voter) = order.get(index) else {
            return self.finish_ordinary_council_tally(order, votes, league);
        };
        let waiting = !responded && self.has_hidden_council_contingencies()?;
        let vote = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("Council response: missing vote round"))?;
        if waiting {
            vote.phase = VoteRoundPhase::Before;
            vote.ballot = Some(literal(json!({
                "order": order, "index": index, "votes": votes, "isa": false,
                "league": league, "playerVote": false, "ordered": ordered,
            }))?);
            return self.open_council_responses(ContingencyTrigger::DuringCouncilVote);
        }
        vote.phase = VoteRoundPhase::Ballot;
        let question_source = self.state.council_vote_effect.as_ref().map(|effect| effect.source_id.clone());
        if let Some(effect) = self.state.council_vote_effect.as_ref()
            && !ordered && index + 1 < order.len()
        {
            let options: Vec<_> = order.iter().skip(index).map(|id| {
                let owner = self.name(self.council_ballot_owner(id));
                let label = match self.state.instances.get(id) {
                    Some(card) => format!("{owner}: {}", self.def(card)?.name),
                    None => owner,
                };
                Ok(json!({"id": id, "label": label}))
            }).collect::<EngineResult<_>>()?;
            let choice = self.choice(json!({
                "questionSourceId": effect.source_id, "chooserSeat": effect.chair, "kind": "list",
                "optional": false, "visibility": "public", "prompt": "Choose who votes next.",
                "publicPrompt": format!("{} is ordering the vote.", self.name(&effect.chair)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "council-vote-order", "order": order, "index": index,
                "votes": votes, "isa": false, "league": league,
            }))?)?;
            self.prompt(choice);
            return Ok(());
        }
        let seat = self.council_ballot_owner(voter);
        let chooser = self.council_chooser(seat);
        let prompt = if league {
            match self.ballot_ambassador(voter, seat)? {
                Some(card) => format!("League tie-break: {}: yes, no, or abstain.", self.def(card)?.name),
                None => "League tie-break: yes, no, or abstain.".to_owned(),
            }
        } else {
            "Council vote: yes, no, or abstain.".to_owned()
        };
        let mut options = Vec::new();
        if !self.council_ambassador_must_abstain(voter, seat)? {
            options.push(json!({"id": "yes", "label": "Yes"}));
            options.push(json!({"id": "no", "label": "No"}));
        }
        options.push(json!({"id": "abstain", "label": "Abstain"}));
        let mut cancel_entries = Map::new();
        for source in self.political_pull_sources(chooser)? {
            options.push(json!({
                "id": format!("cancel-vote:{}", source.id),
                "label": format!("Discard {} to cancel the vote", self.def(source)?.name),
            }));
            cancel_entries.insert(source.id.clone(), json!(source.entry_generation));
        }
        let resume = literal(json!({
            "flow": "vote", "order": order, "index": index, "votes": votes,
            "isa": false, "league": league, "playerVote": false,
            "voteRoundId": round, "ballotSeat": seat, "cancelEntries": cancel_entries,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": question_source, "chooserSeat": chooser, "kind": "vote", "optional": false, "visibility": "public",
            "prompt": prompt,
            "publicPrompt": format!("{} is casting the vote of {}.", self.name(chooser), self.name(seat)),
            "options": options,
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn council_ambassador_must_abstain(&self, voter: &str, seat: &str) -> EngineResult<bool> {
        let ambassador = self.ballot_ambassador(voter, seat)?;
        let round = self.state.vote_round.as_ref().ok_or(NO_ROUND)?;
        let listed = self.ballot_seats().is_some_and(|seats| seats.get(voter).is_some());
        let race = match ambassador.filter(|_| listed) {
            Some(card) => self.race(card)?,
            None => Some(faction(&self.state, seat)?.race.clone()),
        };
        if round.race_abstentions.iter().flatten().any(|rule| Some(rule.race.as_str()) == race.as_deref()) {
            return Ok(true);
        }
        let Some(card) = ambassador else { return Ok(false) };
        Ok(self.state.council_abstentions.iter().flatten().any(|rule| {
            round.abstention_ids.as_ref().is_some_and(|ids| ids.contains(&rule.id))
                && rule.ambassador_id == card.id && rule.generation == card.entry_generation
        }))
    }

    pub(crate) fn note_native_vote_result(&mut self, passed: bool) -> EngineResult<()> {
        let Some(round) = self.state.vote_round.as_mut() else { return Ok(()) };
        round.passed = Some(passed);
        if round.kind != VoteRoundKind::Council {
            return Ok(());
        }
        let no_races = round.no_races.clone().unwrap_or_default();
        let award_no = round.no_passives_applied != Some(true);
        round.no_passives_applied = Some(true);
        if award_no {
            self.award_council_no(&no_races)?;
        }
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("a Council vote round"))?;
        if !passed || round.passives_applied == Some(true) {
            return Ok(());
        }
        round.passives_applied = Some(true);
        let yes = round.yes_ambassadors.clone();
        let sources: Vec<_> = self.state.instances.values().map(|card| card.id.clone()).collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if !self.in_play(source)
                || source.face_down
                || source.neutralized
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref()
                        .is_some_and(|effect| effect.host_diplomacy_per_council_yes == Some(true))
                })
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(host) = source.attached_to.as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            let seat = faction(&self.state, &source.controller_seat)?;
            let Some(ambassador) = self.ambassador_card(seat) else {
                continue;
            };
            if !yes.iter().any(|vote| {
                vote.id == ambassador.id
                    && vote.generation == ambassador.entry_generation
                    && vote.seat_id == source.controller_seat
            }) {
                continue;
            }
            let host_id = host.id.clone();
            self.award_council_counter(&source_id, &host_id, "councilYes")?;
        }
        Ok(())
    }

    fn award_council_no(&mut self, races: &[String]) -> EngineResult<()> {
        if races.is_empty() {
            return Ok(());
        }
        let sources: Vec<_> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if !self.in_play(source) || source.face_down || source.neutralized
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref()
                        .is_some_and(|effect| effect.host_diplomacy_per_council_no == Some(true))
                })
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(host) = source.attached_to.as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            let definition = self.def(host)?;
            let loyalties = self.reader().effective_loyalties(host, &definition)?;
            if !loyalties.iter().flatten().any(|race| races.contains(race)) {
                continue;
            }
            let host_id = host.id.clone();
            self.award_council_counter(&source_id, &host_id, "councilNo")?;
        }
        Ok(())
    }

    fn award_council_counter(&mut self, source: &str, host: &str, key: &str) -> EngineResult<()> {
        let counters = self.instance_mut(source)?.effect_counters.get_or_insert_default();
        let previous = counters.get(key).copied().unwrap_or(0);
        let next = previous.checked_add(1)
            .ok_or(EngineError::Invariant("a Council counter overflowed"))?;
        counters.insert(key.to_owned(), next)?;
        self.check_neutralization(host)
    }

    pub(super) fn answer_ordinary_council_order(&mut self, actor: &str, pending: &PendingChoice, options: &[String]) -> EngineResult<()> {
        self.state.council_vote_effect.as_ref().filter(|effect| effect.chair == actor).ok_or(NO_ROUND)?;
        #[derive(Deserialize)]
        struct Order {
            order: Vec<String>,
            index: usize,
            votes: JsRecord<String>,
            isa: bool,
            league: bool,
        }
        let saved: Order = literal(json!(&pending.resume))?;
        let kind = if saved.isa { VoteRoundKind::Isa } else { VoteRoundKind::Council };
        if saved.isa {
            self.seat_vote_guard(kind)?;
        }
        let round_id = self.state.vote_round.as_ref()
            .filter(|round| round.kind == kind && round.phase == VoteRoundPhase::Ballot)
            .ok_or(NO_ROUND)?.id.clone();
        let [answer] = options else { return Err(NO_ROUND) };
        let mut order = saved.order;
        let position = order.iter().enumerate().skip(saved.index).find(|(_, id)| *id == answer)
            .map(|(index, _)| index)
            .ok_or_else(|| EngineError::Rejected("That voter is no longer available.".to_owned()))?;
        let voter = order.remove(position);
        order.insert(saved.index, voter);
        if saved.isa {
            return self.ask_native_seat_ballot(kind, &round_id, &order, saved.index, &saved.votes, true);
        }
        self.ask_ordinary_council_ballot(&round_id, &order, saved.index, &saved.votes, saved.league, false, true)
    }

    pub(crate) fn finish_ordinary_council_vote(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        options: &[String],
    ) -> EngineResult<()> {
        let ballot: Ballot = literal(serde_json::to_value(&pending.resume).map_err(|error| {
            EngineError::Unrepresentable(format!("Council ballot: {error}"))
        })?)?;
        let Some(round) = self.state.vote_round.as_ref() else {
            return Err(NO_ROUND);
        };
        if round.kind != VoteRoundKind::Council
            || round.phase != VoteRoundPhase::Ballot
            || round.id != ballot.vote_round_id
            || ballot.isa || ballot.player_vote
            || round.ballot.as_ref().is_some_and(|saved| {
                saved.isa || saved.player_vote
            })
            || round.after.is_some()
        {
            return Err(NO_ROUND);
        }
        let [option] = options else {
            return Err(EngineError::Rejected("Choose one Council vote.".to_owned()));
        };
        let voter = ballot.order.get(ballot.index).ok_or(NO_ROUND)?;
        let ballot_seat = self.council_ballot_owner(voter);
        if self.council_chooser(ballot_seat) != actor || ballot.ballot_seat != ballot_seat {
            return Err(EngineError::Rejected("That Council ballot changed.".to_owned()));
        }
        if let Some(id) = option.strip_prefix("cancel-vote:") {
            let generation = ballot.cancel_entries.get(id).and_then(Value::as_i64);
            if !self.political_pull_sources(actor)?.iter().any(|source| {
                source.id == id && Some(source.entry_generation) == generation
            }) {
                return Err(EngineError::Rejected("That vote cancellation is no longer legal.".to_owned()));
            }
            self.remove_instance(id, ZoneName::Discard)?;
            return self.cancel_native_council_vote(actor);
        }
        if !matches!(option.as_str(), "yes" | "no" | "abstain")
            || option != "abstain" && self.council_ambassador_must_abstain(voter, &ballot.ballot_seat)?
        {
            return Err(EngineError::Rejected("That Council ballot changed.".to_owned()));
        }
        let ballot_seat = ballot_seat.to_owned();
        self.monitored_cast_vote(actor, pending, option)?;
        if option == "no" {
            self.war_crimes_no_vote(&ballot_seat)?;
        }
        let ambassador = self.ballot_ambassador(voter, &ballot_seat)?.map(|card| VoteRoundYesAmbassadors {
            id: card.id.clone(),
            generation: card.entry_generation,
            seat_id: ballot_seat.clone(),
        });
        let round = self.state.vote_round.as_mut()
            .ok_or(EngineError::Invariant("a Council vote round"))?;
        if let Some(ambassador) = ambassador {
            match option.as_str() {
                "yes" => round.yes_ambassadors.push(ambassador),
                "no" => round.no_ambassadors.get_or_insert_default().push(ambassador),
                _ => {}
            }
        }
        let mut votes = ballot.votes;
        votes.insert(voter.clone(), option.clone())?;
        self.ask_ordinary_council_vote(&ballot.vote_round_id, &ballot.order, ballot.index + 1, &votes, ballot.league)
    }
}
