//! The computer player's tunable values, read from a JSON file without a rebuild.
//!
//! A file names only what it changes; the rest keeps the values below, which are the released
//! player. `player-settings.json` beside `Cargo.toml` lists them all.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Multipliers and values for one player.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct PlayerSettings {
    /// Multiplies an option's positive score by the action in its ID (`declare`, `support`, `sponsor`, ...).
    /// shortcut: an action or factor no option uses has no effect and no warning; list the known
    /// names when a tuning program writes these.
    pub actions: BTreeMap<String, f64>,
    /// Multiplies one named factor of a positive score (the `factors` a ranked option reports).
    pub factors: BTreeMap<String, f64>,
    pub ranking: Ranking,
    pub plan: PlanValues,
    pub search: SearchLimits,
    pub relations: RelationValues,
}

/// How a seat's standing with a rival moves and what it changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct RelationValues {
    pub enabled: bool,
    /// Lost when a rival opposes our conflict, and when it aims a conflict at us.
    pub opposed: f64,
    pub attacked: f64,
    /// Gained when a rival offers us a treaty.
    pub treaty: f64,
    /// Moved back toward neutral each turn, and the furthest a relation goes either way.
    pub recovery: f64,
    pub limit: f64,
    /// Score per point of grudge: choosing a target, opposing its conflict, declaring a conflict at it.
    pub target: f64,
    pub oppose: f64,
    pub declare: f64,
}

impl Default for RelationValues {
    fn default() -> Self {
        Self { enabled: false, opposed: 1.0, attacked: 4.0, treaty: 1.0, recovery: 0.5, limit: 8.0, target: 0.5, oppose: 3.0, declare: 2.0 }
    }
}

/// Values the option ranking uses.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct Ranking {
    /// Influence rating to reach by building before spending income cards.
    pub income_goal: f64,
    /// A rival this close to victory power is a threat (0.69.0: was 2).
    pub rival_threat_margin: f64,
    /// An ordinary conflict worth declaring, before its reward and our strength.
    pub declare_base: f64,
    /// Support that reaches a reward margin of our conflict, and one that reaches a held aftermath's.
    pub support_reward: f64,
    pub support_aftermath: f64,
    /// Denying a threatening rival's win, or its bonus.
    pub deny_win: f64,
    pub deny_bonus: f64,
    /// Stopping any rival's conflict we can stop, however far that rival is from winning.
    pub deny_any: f64,
    /// Race against race: stopping a rival's conflict aimed at us or our partner (faction, card or location). 0 leaves such conflicts to the other reasons to oppose.
    pub defend: f64,
    /// A conflict's influence and power rewards, per point.
    pub reward_influence: f64,
    pub reward_power: f64,
    /// Influence spent: each point, its share of what is available, and each point below the reserve.
    pub influence_cost: f64,
    pub influence_share_cost: f64,
    pub reserve_cost: f64,
    pub reserve_influence: f64,
    /// A quoted change of power (ours and a rival's), influence rating and winning position.
    pub own_power: f64,
    pub rival_power: f64,
    pub influence_rating: f64,
    pub winning: f64,
    /// Race against race: play for the race (partner an ally, race totals and targets). Off plays
    /// as before step 4, for measuring the difference.
    pub race_aware: bool,
}

impl Default for Ranking {
    fn default() -> Self {
        Self {
            income_goal: 10.0,
            rival_threat_margin: 4.0,
            declare_base: 30.0,
            support_reward: 110.0,
            support_aftermath: 55.0,
            deny_win: 135.0,
            deny_bonus: 120.0,
            deny_any: 12.0,
            defend: 90.0,
            reward_influence: 12.0,
            reward_power: 8.0,
            influence_cost: 3.0,
            influence_share_cost: 8.0,
            reserve_cost: 10.0,
            reserve_influence: 3.0,
            own_power: 32.0,
            rival_power: 28.0,
            influence_rating: 24.0,
            winning: 220.0,
            race_aware: true,
        }
    }
}

/// What the turn search counts at the end of a line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct PlanValues {
    pub power: f64,
    pub influence_rating: f64,
    pub available_influence: f64,
    /// 0.69.1: 80 (was 45), so a won conflict outweighs a typical one-rating build (~76).
    pub conflict_won: f64,
    pub reward_influence: f64,
    /// Influence the conflict's other sides lose: half of an own gain.
    pub rival_influence_loss: f64,
    pub reward_power: f64,
    pub treaty: f64,
    /// A character or fleet in play, another card, and each ability point on it.
    pub body: f64,
    pub other_card: f64,
    pub ability: f64,
    pub inner_circle: f64,
    /// Subtracted for each point of damage and for a neutralized card.
    pub normal_damage: f64,
    pub severe_damage: f64,
    pub neutralized: f64,
    /// What a conflict's effects change beside the board (`Search::holdings`). Unrest and the tension
    /// others hold toward the seat are subtracted, as are Doom Marks; `mark` is any other mark.
    pub unrest: f64,
    pub tension: f64,
    pub mark: f64,
    pub doom_mark: f64,
    pub hand_card: f64,
    /// A printed ability point a tried card adds for good, as the ranking prices an upgrade, and a card
    /// it leaves neutralized: that heals, so it costs less than the loss `neutralized` guards against.
    pub lasting_ability: f64,
    pub setback: f64,
}

impl Default for PlanValues {
    fn default() -> Self {
        Self {
            power: 50.0,
            influence_rating: 32.0,
            available_influence: 3.0,
            conflict_won: 80.0,
            reward_influence: 32.0,
            rival_influence_loss: 16.0,
            reward_power: 40.0,
            treaty: 32.0,
            body: 25.0,
            other_card: 20.0,
            ability: 2.0,
            inner_circle: 20.0,
            normal_damage: 5.0,
            severe_damage: 7.0,
            neutralized: 40.0,
            unrest: 12.0,
            tension: 4.0,
            mark: 4.0,
            doom_mark: 5.0,
            hand_card: 10.0,
            lasting_ability: 6.0,
            setback: 10.0,
        }
    }
}

/// How far the turn search looks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct SearchLimits {
    /// Different conflicts tried when declaring, beside declining.
    pub declarations: usize,
    /// Moves in one line.
    pub rounds: usize,
    /// A timed search stops at this share of the decision deadline, and at this many milliseconds.
    pub deadline_share: f64,
    pub deadline_ms: f64,
    /// Unscored cards tried on a private copy in one decision, and the search time they may take.
    pub tries: usize,
    pub tries_share: f64,
}

impl Default for SearchLimits {
    fn default() -> Self {
        Self { declarations: 4, rounds: 24, deadline_share: 0.65, deadline_ms: 750.0, tries: 4, tries_share: 0.2 }
    }
}

impl SearchLimits {
    /// The search's share of a decision deadline, in milliseconds.
    pub(crate) fn search_ms(&self, deadline_ms: f64) -> f64 {
        (deadline_ms * self.deadline_share).min(self.deadline_ms)
    }
}

impl PlayerSettings {
    /// Reads a settings file's text.
    ///
    /// # Errors
    /// On unreadable JSON, an unknown name, a multiplier outside 0 to 4 (0 excluded), or a search
    /// limit that would leave nothing to search or run past the decision deadline.
    pub fn parse(text: &str) -> Result<Self, String> {
        let settings: Self = serde_json::from_str(text).map_err(|error| format!("player settings: {error}"))?;
        for (name, weight) in settings.actions.iter().chain(&settings.factors) {
            if !(*weight > 0.0 && *weight <= 4.0) {
                return Err(format!("player settings: {name} must be above 0 and at most 4, not {weight}"));
            }
        }
        let search = &settings.search;
        if !(1..=20).contains(&search.declarations) || !(1..=100).contains(&search.rounds) {
            return Err("player settings: declarations must be 1 to 20 and rounds 1 to 100".to_owned());
        }
        if !(search.deadline_share > 0.0 && search.deadline_share <= 0.9 && search.deadline_ms > 0.0) {
            return Err("player settings: deadlineShare must be above 0 and at most 0.9, and deadlineMs above 0".to_owned());
        }
        if search.tries > 20 || !(0.0..=0.5).contains(&search.tries_share) {
            return Err("player settings: tries must be 0 to 20 and triesShare 0 to 0.5".to_owned());
        }
        Ok(settings)
    }

    /// The multiplier for an option's action.
    pub(crate) fn action(&self, option_id: &str) -> f64 {
        let action = option_id.split(':').next().unwrap_or_default();
        self.actions.get(action).copied().unwrap_or(1.0)
    }

    pub(crate) fn factor(&self, name: &str) -> f64 {
        self.factors.get(name).copied().unwrap_or(1.0)
    }
}

#[cfg(test)]
mod tests {
    use super::PlayerSettings;

    #[test]
    fn the_listed_settings_are_the_released_player() -> Result<(), String> {
        let listed = PlayerSettings::parse(include_str!("../../player-settings.json"))?;
        assert_eq!(listed, PlayerSettings::default());
        assert_eq!(PlayerSettings::parse("{}")?, listed);
        Ok(())
    }

    #[test]
    fn mistakes_in_a_settings_file_are_refused() {
        for text in [
            r#"{"ranking": {"declareBse": 40}}"#,
            r#"{"actions": {"declare": 0}}"#,
            r#"{"factors": {"rewardDenial": 5}}"#,
            r#"{"search": {"rounds": 0}}"#,
            r#"{"search": {"deadlineShare": 1.5}}"#,
            r#"{"search": {"triesShare": 0.9}}"#,
            r#"{"plan": {"power": null}}"#,
        ] {
            assert!(PlayerSettings::parse(text).is_err(), "{text}");
        }
    }
}
