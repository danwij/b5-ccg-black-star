//! Self-play discovery (`selfplay --discover`): a card whose options hit an untranslated guard is
//! left out of the options, so the game can go on and the guard is recorded. Off by default; no
//! TypeScript counterpart.

use super::Engine;
use std::{cell::RefCell, collections::BTreeSet};

#[derive(Debug, Clone, Default)]
pub(crate) struct Discovery {
    /// Cards whose options are left out.
    banned: BTreeSet<String>,
    /// The card whose options were being built last.
    building: RefCell<Option<String>>,
}

impl Engine {
    /// Whether this card's options are left out; otherwise it becomes the card being built.
    pub(crate) fn discovery_skips(&self, id: &str) -> bool {
        if self.discovery.banned.contains(id) {
            return true;
        }
        *self.discovery.building.borrow_mut() = Some(id.to_owned());
        false
    }

    /// The card being built when the last read failed, if it is not banned yet.
    pub fn discovery_culprit(&self) -> Option<String> {
        let building = self.discovery.building.borrow();
        building.clone().filter(|id| !self.discovery.banned.contains(id))
    }

    pub fn discovery_ban(&mut self, id: &str) {
        self.discovery.banned.insert(id.to_owned());
    }

    /// Forget the card being built, before a read.
    pub fn discovery_reset(&self) {
        *self.discovery.building.borrow_mut() = None;
    }
}
