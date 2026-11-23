use crate::{KernelError, ResidentMatch};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReplayAudience {
    Public,
    Seat,
    Audit,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayExport<'a> {
    pub audience: ReplayAudience,
    pub manifest_hash: &'a str,
    pub schema_version: u64,
    pub events: Vec<&'a Value>,
    pub final_version: u64,
    pub winners: &'a [Value],
}

impl ResidentMatch {
    /// An observer without a recognized seat receives only the public history.
    pub fn project_events(&self, recipient: Option<&str>) -> Result<Vec<&Value>, KernelError> {
        let factions = self.snapshot()["factions"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        let you = recipient.filter(|id| factions.iter().any(|seat| seat["seatId"] == *id));
        Ok(self
            .history()?
            .iter()
            .filter(|event| !chooser_only(event) || you.is_some_and(|id| event["seatId"] == id))
            .collect())
    }

    /// The caller must authorize audit exports, which include chooser-only events.
    pub fn export_replay(&self, audience: ReplayAudience) -> Result<ReplayExport<'_>, KernelError> {
        let state = self.snapshot();
        let manifest_hash = state["manifest"]["manifestHash"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("manifest.manifestHash"))?;
        let winners = state["winners"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("winners"))?;
        let events = self
            .history()?
            .iter()
            .filter(|event| matches!(audience, ReplayAudience::Audit) || !chooser_only(event))
            .collect();
        Ok(ReplayExport {
            audience,
            manifest_hash,
            schema_version: crate::SNAPSHOT_SCHEMA_VERSION,
            events,
            final_version: self.decision_stamp().version,
            winners,
        })
    }

    fn history(&self) -> Result<&[Value], KernelError> {
        self.snapshot()["events"]
            .as_array()
            .map(Vec::as_slice)
            .ok_or(KernelError::InvalidSnapshot("events"))
    }
}

fn chooser_only(event: &Value) -> bool {
    event["data"]["visibility"] == "chooser"
}
