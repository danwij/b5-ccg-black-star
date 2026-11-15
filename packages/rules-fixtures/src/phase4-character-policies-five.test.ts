import {describe,it,expect} from "vitest";
import {nextCharacterPolicyIds,characterPolicySetup,runCharacterPolicy,actionModifier,HUMAN} from "./character-policies-five-fixtures";
describe("Character policies / R1 entry, participation and teep attacks; R2 Talia and William",()=>{for(const id of nextCharacterPolicyIds){it(`${id} native entry and effect`,()=>runCharacterPolicy(characterPolicySetup(id)));it(`${id} serialized native continuations`,()=>runCharacterPolicy(characterPolicySetup(id),true));}
it("Kevin cannot sponsor with a rotated Inner Circle member",()=>{const s=characterPolicySetup("owner:749");s.host.rotated=true;expect(actionModifier(s,`sponsor:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(0);});
it("Juphar cannot enter through sponsorship",()=>{const s=characterPolicySetup("owner:743");expect(actionModifier(s,`sponsor:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");});});
