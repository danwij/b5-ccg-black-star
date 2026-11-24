//! Read-only engine methods with no dependencies beyond the state: the first translated leaves.

use super::{Engine, helpers::active_factions};
use crate::model::{
    CardInstance, ConflictEntryPolicies, ConflictEntryPoliciesKind, FactionState, ShadowOrVorlon,
    ZoneName,
};

impl Engine {
    // ts: Engine.name
    /// A seat's display name, or the seat ID when no seat has it.
    pub(crate) fn name(&self, seat_id: &str) -> String {
        self.state
            .factions
            .iter()
            .find(|seat| seat.seat_id == seat_id)
            .map_or_else(|| seat_id.to_owned(), |seat| seat.display_name.clone())
    }

    // ts: Engine.inPlay
    pub(crate) fn in_play(&self, card: &CardInstance) -> bool {
        matches!(
            card.zone,
            ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
        )
    }

    // ts: Engine.bluffRevealBanned
    pub(crate) fn bluff_reveal_banned(&self, card: &CardInstance) -> bool {
        card.bluff_reveal_ban.as_ref().is_some_and(|ban| {
            ban.turn == self.state.turn && ban.generation == card.entry_generation
        })
    }

    // ts: Engine.politicalRace
    /// A seat in a civil war acts politically as its faction, otherwise as its race.
    pub(crate) fn political_race(&self, seat: &FactionState) -> String {
        if self.state.civil_war_races.contains(&seat.race) {
            seat.faction_id.clone()
        } else {
            seat.race.clone()
        }
    }

    // ts: Engine.activeIsaMembers
    pub(crate) fn active_isa_members(&self) -> Vec<String> {
        if !self.state.isa.exists {
            return Vec::new();
        }
        active_factions(&self.state)
            .filter(|seat| self.state.isa.members.contains(&seat.seat_id))
            .map(|seat| seat.seat_id.clone())
            .collect()
    }

    // ts: Engine.entryPolicies
    /// This turn's uncanceled conflict-entry policies of one kind, in insertion order.
    pub(crate) fn entry_policies(
        &self,
        kind: ConflictEntryPoliciesKind,
    ) -> Vec<&ConflictEntryPolicies> {
        self.state
            .conflict_entry_policies
            .iter()
            .flatten()
            .filter(|policy| {
                policy.kind == kind
                    && policy.turn == self.state.turn
                    && !policy.canceled.unwrap_or(false)
            })
            .collect()
    }

    // ts: Engine.permanentElder
    /// An elder's influence less this turn's temporary grants, never below zero.
    pub(crate) fn permanent_elder(&self, king: ShadowOrVorlon) -> i64 {
        let total = match king {
            ShadowOrVorlon::Shadow => self.state.shadow_influence,
            ShadowOrVorlon::Vorlon => self.state.vorlon_influence,
        };
        let temporary: i64 = self
            .state
            .temporary_elder_influence
            .iter()
            .flatten()
            .filter(|grant| grant.elder == king)
            .map(|grant| grant.amount)
            .sum();
        (total - temporary).max(0)
    }
}
