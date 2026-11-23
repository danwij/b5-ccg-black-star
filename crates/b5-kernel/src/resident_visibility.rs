use crate::{KernelError, ResidentMatch};
use serde_json::{Map, Value, json};

impl ResidentMatch {
    /// Project the visibility needed for quiet-state reconstruction.
    pub fn reconstruction_visibility(&self, recipient: &str) -> Result<Value, KernelError> {
        self.project_visibility(recipient, false)
    }

    /// Project authorized card references in checkpoint order, plus decision access.
    pub fn seat_visibility(&self, recipient: &str) -> Result<Value, KernelError> {
        self.project_visibility(recipient, true)
    }

    fn project_visibility(&self, recipient: &str, live: bool) -> Result<Value, KernelError> {
        let state = self.snapshot();
        let pending = &state["pending"];
        if !live && !pending.is_null() {
            return Err(KernelError::ReconstructionPending);
        }
        let factions = state["factions"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("factions"))?;
        if !(live && recipient == "spectator")
            && !factions.iter().any(|seat| seat["seatId"] == recipient)
        {
            return Err(if live {
                KernelError::UnknownVisibilityRecipient
            } else {
                KernelError::UnknownReconstructionRecipient
            });
        }
        let instances = state["instances"]
            .as_object()
            .ok_or(KernelError::InvalidSnapshot("instances"))?;
        let conflicts = state["conflicts"]
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("conflicts"))?;
        let you = (recipient != "spectator").then_some(recipient);
        let chooser = you.is_some_and(|seat| pending["chooserSeat"] == seat);
        let inspection = chooser
            .then(|| Inspection::from_resume(&pending["resume"]))
            .flatten();
        let discard_event = &state["discardEventPlay"];
        let mut cards = Vec::new();
        let mut hand = Vec::new();
        let mut submitted = Vec::new();
        let mut hand_counts = Map::new();
        let mut deck_counts = Map::new();
        for seat in factions {
            let id = seat["seatId"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("factions.seatId"))?;
            hand_counts.insert(id.into(), 0.into());
            let count = state["deckOrder"][id].as_array().map_or(0, |order| {
                order
                    .iter()
                    .filter(|id| {
                        id.as_str()
                            .and_then(|id| instances.get(id))
                            .is_some_and(|card| card["zone"] == "deck")
                    })
                    .count()
            });
            deck_counts.insert(id.into(), count.into());
        }
        for card in instances.values() {
            let id = card["id"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("instances.id"))?;
            let generation = card["entryGeneration"].as_u64();
            let key = card["secretKey"].as_str();
            let public = key.is_some_and(|key| {
                card["revealedHandKey"] == key || card["publicDeclarationKey"] == key
            });
            let face_down = card["faceDown"] == true;
            let controlled = you.is_some_and(|seat| card["controllerSeat"] == seat);
            let zone = card["zone"].as_str();
            let inspected = inspection
                .as_ref()
                .is_some_and(|inspection| inspection.includes(card, id));
            let visible = match zone {
                Some("deck") => inspected,
                Some("hand" | "submitted") => {
                    let receipt = &state["privateZoneCustody"][id];
                    let custodian =
                        if generation.is_some() && receipt["generation"].as_u64() == generation {
                            receipt["seatId"].as_str()
                        } else {
                            card["ownerSeat"].as_str()
                        };
                    let own = you.is_some_and(|seat| custodian == Some(seat));
                    if zone == Some("hand") {
                        if let Some(count) = custodian.and_then(|seat| hand_counts.get_mut(seat)) {
                            *count = (count.as_u64().unwrap_or(0) + 1).into();
                        }
                        if own {
                            hand.push(card_ref(card, true)?);
                        }
                        inspected || (public && !own)
                    } else if discard_event["eventId"] == id {
                        discard_event["committed"] == true
                    } else {
                        if own {
                            submitted.push(card_ref(card, true)?);
                        }
                        false
                    }
                }
                Some("outside")
                    if generation.is_some()
                        && card["responseRecalled"]["generation"].as_u64() == generation =>
                {
                    true
                }
                _ if face_down && card["attachedTo"].as_str().is_some_and(|id| !id.is_empty()) => {
                    controlled || inspected
                }
                _ => {
                    let concealed_conflict = (face_down && zone != Some("discard"))
                        .then(|| conflicts.iter().find(|entry| entry["cardInstanceId"] == id))
                        .flatten()
                        .filter(|entry| entry["faceDown"] == true);
                    if let Some(conflict) = concealed_conflict {
                        you.is_some_and(|seat| conflict["initiatorSeat"] == seat)
                    } else {
                        matches!(
                            zone,
                            Some("innerCircle" | "support" | "discard" | "removed" | "agenda")
                        )
                    }
                }
            };
            if visible {
                cards.push(card_ref(
                    card,
                    inspected || public || !face_down || controlled || card["neutralized"] == true,
                )?);
            }
        }
        hand.extend(submitted);
        let pending_view = if pending.is_null() {
            Value::Null
        } else {
            let affirmation_vote = pending["visibility"] == "public"
                && matches!(
                    pending["resume"]["flow"].as_str(),
                    Some("council-vote-order" | "vote" | "league-support-vote")
                )
                && state["councilVoteEffect"]["afterConflictId"]
                    .as_str()
                    .is_some_and(|id| {
                        conflicts.iter().any(|conflict| {
                            conflict["id"] == id
                                && conflict["behaviorId"] == "conflict.affirmation-of-peace"
                                && conflict["faceDown"] != true
                        })
                    });
            let public_prompt = if affirmation_vote {
                let kind = if state["voteRound"]["kind"] == "isa" {
                    "ISA vote"
                } else {
                    "Babylon 5 vote"
                };
                let prompt = pending["publicPrompt"]
                    .as_str()
                    .ok_or(KernelError::InvalidSnapshot("pending.publicPrompt"))?;
                format!("Affirmation of Peace · {kind} · {prompt}").into()
            } else {
                pending["publicPrompt"].clone()
            };
            json!({
                "decisionId": pending["decisionId"],
                "chooserSeat": pending["chooserSeat"],
                "youAreChooser": chooser,
                "publicPrompt": public_prompt,
                "decisionVisible": chooser || pending["visibility"] == "public",
            })
        };
        Ok(json!({
            "recipient": recipient,
            "manifest": state["manifest"],
            "version": state["version"],
            "pending": pending_view,
            "cards": cards,
            "hand": hand,
            "opponentHandCounts": hand_counts,
            "deckCounts": deck_counts,
        }))
    }
}

struct Inspection<'a> {
    zone: &'a str,
    entries: &'a [Value],
}

impl<'a> Inspection<'a> {
    fn from_resume(resume: &'a Value) -> Option<Self> {
        const PAGE_SIZE: usize = 3;
        if resume["flow"] != "hand-inspection" {
            return None;
        }
        let zone = if resume["zone"].is_null() {
            "hand"
        } else {
            resume["zone"].as_str()?
        };
        if !matches!(zone, "hand" | "deck" | "support") {
            return None;
        }
        let cards = resume["cards"].as_array()?;
        let page = if resume["page"].is_null() {
            0
        } else {
            usize::try_from(resume["page"].as_u64()?).ok()?
        };
        let start = page.checked_mul(PAGE_SIZE)?;
        let entries = cards.get(start..start.saturating_add(PAGE_SIZE).min(cards.len()))?;
        Some(Self { zone, entries })
    }

    fn includes(&self, card: &Value, id: &str) -> bool {
        card["zone"] == self.zone
            && card["secretKey"].as_str().is_some_and(|key| {
                card["entryGeneration"].as_u64().is_some_and(|generation| {
                    self.entries.iter().any(|entry| {
                        entry["id"] == id
                            && entry["key"] == key
                            && entry["generation"] == generation
                    })
                })
            })
    }
}

fn card_ref(card: &Value, known: bool) -> Result<Value, KernelError> {
    if known {
        let definition = card["definitionId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("instances.definitionId"))?;
        Ok(json!({"viewRef": card["id"], "definitionId": definition, "hidden": false}))
    } else {
        let key = card["secretKey"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("instances.secretKey"))?;
        Ok(json!({"viewRef": key, "hidden": true}))
    }
}
