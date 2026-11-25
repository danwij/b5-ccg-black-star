//! The engine's mark totals for sponsorship (`Engine.factionMarkTotal`, `factionHasMark`,
//! `marksInPlay`) and its `hasCharacterTrait` wrapper. The mark counts themselves are in
//! `marks.rs` and the trait test in `stat_reads.rs`.

use super::{Engine, error::EngineResult};
use crate::model::{CardDefinition, CardInstance, FactionState, MarkName};

impl Engine {
    // ts: Engine.factionMarkTotal
    pub(crate) fn faction_mark_total(
        &self,
        seat: &FactionState,
        mark: MarkName,
    ) -> EngineResult<f64> {
        self.reader().faction_mark_count(seat, mark)
    }

    // ts: Engine.factionHasMark
    pub(crate) fn faction_has_mark(
        &self,
        seat: &FactionState,
        mark: MarkName,
    ) -> EngineResult<bool> {
        Ok(self.faction_mark_total(seat, mark)? > 0.0)
    }

    // ts: Engine.marksInPlay
    pub(crate) fn marks_in_play(&self, mark: MarkName) -> EngineResult<f64> {
        let mut total = 0.0;
        for seat in super::helpers::active_factions(&self.state) {
            total += self.faction_mark_total(seat, mark)?;
        }
        Ok(total)
    }

    /// `hasCharacterTrait(card, definition, trait, this.state, this.deps.catalog)`.
    pub(crate) fn has_character_trait(
        &self,
        card: Option<&CardInstance>,
        definition: &CardDefinition,
        r#trait: &str,
    ) -> EngineResult<bool> {
        self.reader().has_character_trait(card, definition, r#trait)
    }
}
