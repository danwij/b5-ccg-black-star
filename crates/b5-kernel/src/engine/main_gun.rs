//! Main Gun: after a fleet attacks a fleet, its host's Main Gun may rotate to reveal the top five
//! cards of its deck, and on a revealed fleet card neutralize a weaker fleet of the attacked player.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{AbilityName, CardType, CombatSearchPolicy};
use serde_json::json;

impl Engine {
    // ts: Engine.combatSearchKind
    pub(super) fn combat_search_kind(&self, id: &str) -> EngineResult<Option<CombatSearchPolicy>> {
        let Some(behavior) = self.behavior(self.instance(id)?)? else {
            return Ok(None);
        };
        Ok(behavior.event.as_ref().and_then(|b| b.combat_search_policy)
            .or_else(|| behavior.enhancement.as_ref().and_then(|b| b.combat_search_policy))
            .or_else(|| behavior.contingency.as_ref().and_then(|b| b.combat_search_policy))
            .or_else(|| behavior.aftermath.as_ref().and_then(|b| b.combat_search_policy)))
    }

    // ts: Engine.combatSearchMainGun
    pub(crate) fn combat_search_main_gun(&mut self) -> EngineResult<()> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(());
        };
        let (host_id, attacked_id, history) =
            (context.attacker_id.clone(), context.target_id.clone(), context.history_id.clone());
        let (Some(host), Some(attacked)) = (self.state.instances.get(&host_id), self.state.instances.get(&attacked_id)) else {
            return Ok(());
        };
        if self.def(host)?.primary_type != CardType::Fleet || self.def(attacked)?.primary_type != CardType::Fleet {
            return Ok(());
        }
        let attacked_controller = attacked.controller_seat.clone();
        let mut sources = Vec::new();
        for source in self.reader().host_effect_sources(host)? {
            if self.in_play(source) && !source.rotated && !source.neutralized && !self.host_text_blanked(source)?
                && self.effect_source_applies(source, host, None, &[])?
            {
                sources.push(source.id.clone());
            }
        }
        for source_id in sources {
            if self.combat_search_kind(&source_id)? != Some(CombatSearchPolicy::MainGun) {
                continue;
            }
            let generation = self.instance(&source_id)?.entry_generation;
            let stamp = format!("{source_id}:{generation}");
            let context = self.state.attack_context.as_mut().ok_or(EngineError::Invariant("Main Gun: attack context"))?;
            let done = context.combat_search_main_gun_done.get_or_insert_default();
            if done.contains(&stamp) {
                continue;
            }
            done.push(stamp);
            let source = self.instance(&source_id)?;
            let actor = source.controller_seat.clone();
            let cards: Vec<String> = self.deck(&actor).into_iter().take(5).collect();
            let fee = self.agenda_round_fee(&actor)?;
            let mut seat = faction(&self.state, &actor)?.clone();
            seat.reaction_budget_quote = None;
            let ordinary = self.payment_spendable(&seat)?;
            let cost = self.host_rotate_influence_cost(source)? + cards.len() as f64 * fee;
            if !self.can_rotate_card_for_cost(source)? || ordinary < cost {
                continue;
            }
            let mut stamped = Vec::new();
            for id in &cards {
                let card = self.instance(id)?;
                stamped.push(json!([card.id, card.entry_generation, card.secret_key]));
            }
            let apply = if cost != 0.0 { format!("; apply {cost} influence") } else { String::new() };
            let answer = self.continuity_rule_decision(
                &actor,
                &source_id,
                "combat-main-gun",
                vec![json!(history), json!(generation), json!(stamped)],
                vec![
                    json!({"id": "decline", "label": "Do not use Main Gun"}),
                    json!({"id": "use", "label": format!("Rotate and reveal {} cards{apply}", cards.len())}),
                ],
                false,
            )?;
            if answer.as_deref() != Some("use") {
                continue;
            }
            // ts: Engine.agendaRoundSecondary
            let start = self.state.operations.len();
            self.fire_main_gun(&actor, &source_id, &host_id, &attacked_controller, history.as_deref(), &cards)?;
            for operation in self.state.operations.iter_mut().skip(start) {
                operation.source_instance_id.get_or_insert_with(|| source_id.clone());
                operation.reversible = false;
                operation.conflict_id = None;
                operation.aftermath_play_id = None;
            }
        }
        Ok(())
    }

    /// The body `agendaRoundSecondary` runs: rotate, reveal, then neutralize a weaker fleet.
    fn fire_main_gun(
        &mut self,
        actor: &str,
        source_id: &str,
        host_id: &str,
        attacked_controller: &str,
        history: Option<&str>,
        cards: &[String],
    ) -> EngineResult<()> {
        self.rotate_for_cost(source_id, actor)?;
        self.begin_card_action(source_id, "activate:main-gun")?;
        let observers: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        let mut fleet_revealed = false;
        for (position, card_id) in cards.iter().enumerate() {
            // ts: Engine.agendaRoundRequiredInformationReveal
            let fee = self.agenda_round_fee(actor)?;
            if fee != 0.0 && !fee.is_nan() && self.pay_influence(actor, fee)?.is_some() {
                return Err(EngineError::Rejected("The additional reveal requirement cannot be paid.".to_owned()));
            }
            let card = self.instance(card_id)?;
            let definition = self.def(card)?;
            fleet_revealed |= definition.primary_type == CardType::Fleet
                || (definition.primary_type == CardType::Enhancement
                    && definition.subtypes.iter().any(|name| name.eq_ignore_ascii_case("fleet")));
            let (definition_id, name) = (card.definition_id.clone(), definition.name.clone());
            self.log("public", &format!("{} reveals {name} for Main Gun.", self.name(actor)), None)?;
            let position = i64::try_from(position).map_err(|_| EngineError::Invariant("a deck position"))?;
            for observer in &observers {
                self.remember_deck_positions(observer, actor, &[(position, definition_id.clone())])?;
            }
        }
        if !fleet_revealed {
            return Ok(());
        }
        let host = self.instance(host_id)?;
        let host_definition = self.def(host)?;
        let limit = self.reader().effective_printed_ability(host, &host_definition, AbilityName::Military)?;
        let source = self.instance(source_id)?;
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || card.controller_seat != attacked_controller {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Fleet || self.effect_untargetable(card)? {
                continue;
            }
            let race = self.behavior(card)?.and_then(|b| b.fleet.as_ref().and_then(|fleet| fleet.enhancement_race.clone()));
            let allowed = match race {
                Some(race) if !self.host_text_blanked(card)? => self.loyal_to(source, Some(&race))?,
                _ => true,
            };
            if allowed && self.reader().current_ability(card, &definition, AbilityName::Military)? < limit {
                targets.push((card.id.clone(), card.entry_generation, definition.name.clone()));
            }
        }
        if targets.is_empty() {
            return Ok(());
        }
        let listed: Vec<_> = targets.iter().map(|(id, generation, _)| json!([id, generation])).collect();
        let options = targets.iter().map(|(id, _, name)| json!({"id": id, "label": format!("Neutralize {name}")})).collect();
        let chosen = self.continuity_rule_decision(
            actor,
            source_id,
            "combat-main-gun-target",
            vec![json!(history), json!(crate::model::JsNumber(limit)), json!(attacked_controller), json!(listed)],
            options,
            false,
        )?;
        let Some(target) = targets.iter().find(|(id, _, _)| Some(id) == chosen.as_ref()) else {
            return Err(EngineError::Rejected("Choose a current fleet below the host's printed Military.".to_owned()));
        };
        let op = literal(json!({"op": "neutralizeTarget"}))?;
        self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&target.0))
    }
}
