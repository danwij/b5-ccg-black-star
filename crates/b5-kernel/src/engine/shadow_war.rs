//! The Shadow War threshold and the checks that start the war or record Babylon 5's milestone.

use super::{Engine, blanking::Reader, content::get_behavior, error::EngineResult};
use crate::model::{CardInstance, EnhancementBehavior, ShadowOrVorlon, ZoneName, js};
use std::borrow::Cow;

impl<'a> Reader<'a> {
    // ts: tableEnhancements (stats.ts), the uncached read
    /// Enhancement effects active on the table: face up, unneutralized, unblanked, in Support or
    /// the Inner Circle, and (where the effect asks for one) enhancing a faction.
    pub(crate) fn uncached_table_enhancements(
        &self,
    ) -> EngineResult<Vec<(&'a CardInstance, Cow<'static, EnhancementBehavior>)>> {
        let mut effects = Vec::new();
        for source in self.active_stat_sources() {
            let Some(definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let reference = definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str);
            let effect = match get_behavior(reference)? {
                Some(Cow::Borrowed(behavior)) => behavior.enhancement.as_ref().map(Cow::Borrowed),
                Some(Cow::Owned(behavior)) => behavior.enhancement.map(Cow::Owned),
                None => None,
            };
            let Some(effect) = effect else {
                continue;
            };
            let needs_faction = effect
                .activated
                .as_ref()
                .is_some_and(|activated| activated.require_faction_enhancement == Some(true));
            if (!needs_faction || js::truthy_str(source.enhanced_faction_seat.as_deref()))
                && matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !source.neutralized
                && !source.face_down
                && !self.card_text_blanked(source)?
            {
                effects.push((source, effect));
            }
        }
        Ok(effects)
    }

    // ts: shadowWarThreshold (stats.ts)
    /// 20, adjusted by active locations and table enhancements (some per Babylon 5 influence).
    pub(crate) fn shadow_war_threshold(&self) -> EngineResult<f64> {
        let mut locations = 0.0;
        for card in self.active_stat_sources() {
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                || card.face_down
                || card.neutralized
            {
                continue;
            }
            let Some(definition) = self.effective_catalog_definition(card)? else {
                continue;
            };
            let reference = definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str);
            let adjustment = get_behavior(reference)?
                .and_then(|behavior| behavior.location.as_ref()?.shadow_war_threshold_adjustment);
            let Some(adjustment) = adjustment else {
                continue;
            };
            if self.card_text_blanked(card)? {
                continue;
            }
            locations += adjustment.0;
        }
        let mut enhancements = 0.0;
        for (_, effect) in self.table_enhancements()? {
            enhancements += effect.shadow_war_threshold_adjustment.map_or(0.0, |n| n.0);
            if let Some(per) = effect
                .shadow_war_threshold_per_babylon
                .filter(|per| js::truthy_number(per.0))
            {
                enhancements += js::floor(self.effective_babylon_influence()?.0 / per.0);
            }
        }
        Ok(20.0 + locations + enhancements)
    }
}

impl Engine {
    // ts: Engine.recordBabylonMilestone
    /// Note a war this turn, and whether Babylon 5 reached 20 influence before either elder race
    /// reached the Shadow War threshold.
    pub(crate) fn record_babylon_milestone(&mut self) -> EngineResult<()> {
        if self
            .state
            .relations
            .iter()
            .any(|relation| relation.kind == "war")
        {
            self.state.war_observed_turn = Some(self.state.turn);
        }
        if self.state.shadow_war
            || self.state.shadow_war_has_begun == Some(true)
            || self.state.shadow_vorlon_influence_locked
            || {
                // `!(influence >= 20)`: NaN also fails the comparison.
                let influence = self.effective_babylon_influence()?.0;
                influence < 20.0 || influence.is_nan()
            }
        {
            return Ok(());
        }
        let threshold = self.reader().shadow_war_threshold()?;
        if (self.permanent_elder(ShadowOrVorlon::Shadow) as f64) < threshold
            && (self.permanent_elder(ShadowOrVorlon::Vorlon) as f64) < threshold
        {
            self.state.babylon_reached_twenty_before_shadow_war = Some(true);
        }
        Ok(())
    }

    // ts: Engine.checkShadowWarThreshold
    /// Start the Shadow War when an elder race reaches the threshold, unless it is banned this
    /// turn; a dormant Force Back starts it at 20 Shadow or Vorlon influence.
    pub(crate) fn check_shadow_war_threshold(&mut self) -> EngineResult<()> {
        self.record_babylon_milestone()?;
        let turn = self.state.turn;
        let banned = self
            .state
            .shadow_war_bans
            .as_ref()
            .is_some_and(|bans| bans.iter().any(|ban| *ban == turn));
        if self.state.force_back_dormant == Some(true) {
            if banned {
                return Ok(());
            }
            if self.state.shadow_influence < 20 && self.state.vorlon_influence < 20 {
                return Ok(());
            }
            self.state.force_back_dormant = None;
            self.state.shadow_war = true;
            self.state.shadow_war_has_begun = Some(true);
        }
        if self.state.shadow_war || banned {
            return Ok(());
        }
        let threshold = self.reader().shadow_war_threshold()?;
        if self.permanent_elder(ShadowOrVorlon::Shadow) as f64 >= threshold
            || self.permanent_elder(ShadowOrVorlon::Vorlon) as f64 >= threshold
        {
            self.state.shadow_war = true;
            self.state.shadow_war_has_begun = Some(true);
            self.log("public", "The Shadow War begins.", None)?;
        }
        Ok(())
    }
}
