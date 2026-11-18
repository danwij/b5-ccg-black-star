import {describe,it,expect} from "vitest";
import {join} from "node:path";
import {getBehavior} from "@b5/card-behaviors";
import {loadOwnerCards} from "./owner-collection";
import {buildOwnerPool} from "./owner-pool";

const bindings: Record<string,string> = {
  "owner:56":"conflict.alien-takeover", "owner:71":"conflict.anarchy", "owner:784":"conflict.learn-their-weakness",
  "owner:1159":"conflict.psychedelic-program", "owner:1414":"conflict.strike-at-the-heart",
  "owner:337":"conflict.defense-treaty", "owner:262":"event.conflicting-loyalties",
};
const faces = loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images"));
describe("Reviewed conflict control printings retain exact source metadata",()=>{
  for(const [id,ref] of Object.entries(bindings)) it(id,()=>{
    const face = faces.find(card => card.id === id)!;
    const raw = structuredClone(face);
    const definition = buildOwnerPool([face]).definitions[0];
    expect(definition.behaviorRefsByRuleset["published-original-v1"]).toBe(ref);
    expect(definition.coverageByRuleset["published-original-v1"]).toBe("enabled");
    expect(getBehavior(ref)).toBeDefined();
    expect(definition.printedCost).toBe(face.printedCost);
    expect(definition.effectiveTextByRuleset["published-original-v1"]).toBe(definition.printedText);
    expect(face).toEqual(raw);
    for(const changed of [
      {...face,name:face.name+" II"}, {...face,printedCost:null}, {...face,rulesText:face.rulesText+" Unreviewed clause."},
      {...face,primaryType:"Character"}, {...face,subtype:face.subtype+" Other"}, {...face,boldText:face.boldText+" Other"},
      {...face,race:"Human"}, {...face,abilities:{psi:1}}, {...face,marks:{destiny:1}},
    ]) expect(buildOwnerPool([changed]).definitions[0].coverageByRuleset["published-original-v1"]).toBe("blocked");
  });
  it("keeps the printed composite type separate from its usable abilities",()=>{
    const card = buildOwnerPool([faces.find(face => face.id === "owner:784")!]).definitions[0];
    expect(card.subtypes).toEqual(["Military and Psi"]);
    expect(getBehavior(card.behaviorRefsByRuleset["published-original-v1"])?.conflict).toMatchObject({
      conflictType:"untyped",allowAlternateParticipation:["military","psi"],allowAlternateOpposition:["military","psi"],
    });
    expect(getBehavior(card.behaviorRefsByRuleset["published-original-v1"])?.conflict?.dualConflictType).toBeUndefined();
  });
});
