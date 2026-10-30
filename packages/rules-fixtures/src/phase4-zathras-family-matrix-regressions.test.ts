import {injectCard} from "./card-matrix/inject";
import {it,expect} from "vitest";
import {OWNER_POOL,catalogMap} from "@b5/card-catalog";
import {probeTurnEvent} from "./turn-event-fixtures";
import {probeScopedEvent} from "./scoped-event-fixtures";
import {probeCorpsCombat,corpsSetup} from "./corps-combat-fixtures";
import {probeControl} from "./aftermath-control-five-fixtures";
const card=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
it("Cloud of Doom and Deeron preserve the printed low-ability threshold",()=>probeTurnEvent(card("owner:238"),card("owner:332")));
it("Misdirected Force and Deeron preserve actual marks",()=>probeScopedEvent(card("owner:924"),card("owner:332")));
it("Join the Corps retains Deeron's actual race and Psi eligibility",()=>probeCorpsCombat("owner:736",card("owner:332")));
it("Walkabout and Deeron retain exactly two turns",()=>probeControl(card("owner:1650"),card("owner:332")));

it("Join the Corps checks the match's current definition rather than a caller's modified probe copy",()=>{const original=catalogMap().get("fixture.human.diplomat")!,staleCopy={...original,printedAbilities:{...original.printedAbilities,psi:8}};probeCorpsCombat("owner:736",staleCopy);});

it("Join the Corps honors Underground Leader's explicit printed prohibition",()=>{expect(card("owner:1582").printedText).toMatch(/^This character cannot become a Psi Corps character/);probeCorpsCombat("owner:736",card("owner:1582"));});
it("Blanking Underground Leader suspends that text prohibition without removing printed Psi",()=>{const s=corpsSetup(),peer=injectCard(s.engine,s.other.seatId,card("owner:1582"),"support");expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(false);peer.suppressed=true;expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(true);});
