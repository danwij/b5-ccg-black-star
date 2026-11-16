import {it,expect,describe} from "vitest";
import {councilIds,councilSetup,runCouncil,declareCouncil,resolutionResolve,HUMAN,NARN,COUNCIL_THIRD} from "./council-policies-five-fixtures";
describe("Council policies / R1 participation and votes; R2:p55:e11-e12,p81:e8,p88:e7-e12",()=>{for(const id of councilIds){it(id+" native outcome",()=>runCouncil(councilSetup(id)));it(id+" serialized continuation",()=>runCouncil(councilSetup(id),true));}
it("Allies requires an ISA initiator and a non-ISA target",()=>{const s=councilSetup("owner:182");s.engine.state.isa.members=[];expect(s.engine["cardConflictOfferLegal"](HUMAN,s.subject,false,false)).toBe(false);});
it("Expelled fails without a supporting participant from another ISA member",()=>{const s=declareCouncil(councilSetup("owner:476"));resolutionResolve(s);expect(s.conflict.won).toBe(false);expect(s.engine.state.isa.members).toContain(NARN);});
it("Non-Aligned Support cannot be initiated while a Non-Aligned faction is present",()=>{const s=councilSetup("owner:1013");s.other.race="Non-Aligned";expect(s.engine["cardConflictOfferLegal"](HUMAN,s.subject,false,false)).toBe(false);});
it("Plague excludes the current faction ambassador's species",()=>{const s=councilSetup("owner:1099");s.other.ambassadorInstanceId=s.victimId;expect(s.engine["plagueSpecies"]()).not.toContain("Drazi");});});
