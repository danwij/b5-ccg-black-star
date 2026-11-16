import type { CardDefinition } from "@b5/rules-api";
import { OWNER_POOL } from "@b5/card-catalog";
import {expect} from "vitest";
import {bodyAttachmentCounterpart,expectBodyAttachment} from "./body-attachment-counterpart";
import { HUMAN, NARN, must, play } from "./helpers";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const assistantIds = ["owner:496", "owner:964", "owner:965", "owner:967", "owner:251"];
export function assistantSetup(id: string) {
 const s = factionStatSetup(id);
 s.seat.race = id === "owner:496" ? "Non-Aligned" : id === "owner:967" ? "Drakh" : id === "owner:251" ? "Human" : "Narn";
 s.seat.drakh = id === "owner:967";
 if (id === "owner:967") { s.sponsor = statPeer(s,"Drakh","character",5,HUMAN); s.sponsor.zone="innerCircle";s.seat.ambassadorInstanceId=s.sponsor.id; }
 if (id === "owner:251") {
  const old = injectCard(s.engine, HUMAN, OWNER_POOL.find(card => card.id === "owner:1437")!, "support");
  must(chooseAction(s.engine, HUMAN, `replace:${old.id}:${s.subject.id}`));
 } else s.engine["enterPlay"](s.subject, "support", HUMAN, "putIntoPlay");
 return s;
}
export function useAssist(s: ReturnType<typeof assistantSetup>, mode = "abilities") { must(chooseAction(s.engine, HUMAN, `assist:${s.subject.id}:${mode}`)); }
export function probeAssistant(id: string, counterpart?: CardDefinition) {
 if (id === "owner:251" && counterpart && ["enhancement","aftermath"].includes(counterpart.primaryType)) {
  const s = factionStatSetup(id), old = injectCard(s.engine,HUMAN,OWNER_POOL.find(card=>card.id==="owner:1437")!,"innerCircle"), attachment=bodyAttachmentCounterpart(s.engine,HUMAN,counterpart,old);

  must(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`));
  expect(s.subject.zone).toBe("innerCircle"); expectBodyAttachment(attachment,s.subject);return s;
 }
 const s = assistantSetup(id);
 if (counterpart?.primaryType === "character") {
  const peer = injectCard(s.engine, HUMAN, counterpart, "innerCircle"); peer.marks = {};
  s.sponsor = peer; s.seat.ambassadorInstanceId = peer.id;
  if(id === "owner:967" && counterpart.printedRace !== "Drakh") { expect(s.engine["canAssist"](HUMAN,s.subject)).toBe(false);return s; }
 }
 if (counterpart?.primaryType === "fleet" && id === "owner:964") {
  const peer = injectCard(s.engine, HUMAN, counterpart, "support"); peer.marks = {};
  const before = s.engine["markTotal"](peer,"strife");
  must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${peer.id}`));
  expect(s.engine["markTotal"](peer,"strife")).toBe(before+1);
  s.subject.leaderOf=null; expect(s.engine["markTotal"](peer,"strife")).toBe(before);
  return s;
 }
 if (counterpart && counterpart.primaryType !== "character") {
  const before = s.engine["sponsorCost"](s.seat,counterpart,undefined,s.sponsor.id);
  useAssist(s,"discount");
  const after = s.engine["sponsorCost"](s.seat,counterpart,undefined,s.sponsor.id);
  expect(after).toBe(typeof before === "number" ? Math.max(0,before-1) : "illegal");
  return s;
 }
 const before = statRating(s,s.sponsor);
 useAssist(s);
 expect(statRating(s,s.sponsor)).toBe(before+(id==="owner:496"?2:1));
 expect(s.subject.rotated).toBe(true);
 return s;
}
export { statPeer, statRating, chooseAction, injectCard, HUMAN, NARN, must, play };
