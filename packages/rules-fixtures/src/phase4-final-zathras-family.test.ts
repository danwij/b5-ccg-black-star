import {expect,it} from "vitest";
import {isZathrasCharacter,isZathrasFamilyCard,isCurrentZathrasCharacter} from "../../engine-kernel/src/zathras-family";
import {foreignActionSetup} from "./final-foreign-actions-fixtures";
import {put,owned,action,settle,HUMAN,NARN,value,serviceRestart} from "./ongoing-twenty-fixtures";
const characterIds=["owner:1721","owner:1722","owner:1723","owner:1724","owner:1725","owner:1726","owner:1727","owner:1728","owner:1729"];

it("Canonical Zathras family recognizes all nine published characters and preserves typed card domains",()=>{
  const s=foreignActionSetup("owner:402");
  for(const id of characterIds) {
    const definition=s.catalog.get(id)!;
    expect(isZathrasCharacter(definition),id).toBe(true);
    expect(isZathrasFamilyCard(definition),id).toBe(true);
    expect(s.engine["isZathras"](definition),id).toBe(true);
    expect(isZathrasCharacter({...definition,name:definition.name.replace(/'/g,"’")})).toBe(true);
    expect(isZathrasCharacter({...definition,primaryType:"group"})).toBe(false);
    expect(isZathrasFamilyCard({...definition,primaryType:"group"})).toBe(false);
  }
  const family=s.catalog.get("owner:1484")!;
  expect(isZathrasFamilyCard(family)).toBe(true);
  expect(isZathrasCharacter(family)).toBe(false);
  expect(s.engine["isZathras"](family)).toBe(false);
  for(const name of ["Not Zathras","Zathras II","Z''athras","Zathras Fan Club","The Family Zathras Fan Club","ZathrasWhoWas"])
    expect(isZathrasFamilyCard({...family,name}),name).toBe(false);
  expect(isZathrasFamilyCard({...family,primaryType:"character"})).toBe(false);
});
for(const restart of [false,true]) {
  it(`Krantz native target selection admits every canonical character and rejects family group and near-names restart=${restart}`,()=>{
    const s=foreignActionSetup("owner:402"),krantz=put(s,HUMAN,s.catalog.get("owner:856")!,"innerCircle");
    const targets=characterIds.map(id=>put(s,NARN,s.catalog.get(id)!));
    for(const target of targets)expect(s.engine["conditionActionLegal"](HUMAN,krantz,"krantz-return",target),target.definitionId).toBe(true);
    const family=put(s,NARN,s.catalog.get("owner:1484")!);
    const near=put(s,NARN,s.make("Zathras Fan Club"));
    const wrongType=put(s,NARN,s.make("Zathras","group",{intrigue:5}));
    for(const target of [family,near,wrongType])expect(s.engine["conditionActionLegal"](HUMAN,krantz,"krantz-return",target)).toBe(false);
    const chosen=targets.find(card=>card.definitionId==="owner:1722")!;
    action(s,`activate:${krantz.id}`);settle(s,restart,"return",chosen.id);
    expect(owned(s,chosen.id).zone).toBe("hand");
    expect(owned(s,chosen.id).ownerSeat).toBe(NARN);
    expect(owned(s,krantz.id).rotated).toBe(true);
  });
  it(`Krantz native faction discard includes all nine characters and Family but excludes near-names and wrong types restart=${restart}`,()=>{
    const s=foreignActionSetup("owner:402");
    const targets=characterIds.map(id=>put(s,HUMAN,s.catalog.get(id)!));
    const family=put(s,HUMAN,s.catalog.get("owner:1484")!);
    const near=put(s,HUMAN,s.make("Zathras Fan Club"));
    const wrongType=put(s,HUMAN,s.make("Zathras","group",{intrigue:5}));
    put(s,HUMAN,s.catalog.get("owner:856")!,"innerCircle");
    action(s,"pass");settle(s,restart);
    for(const target of [...targets,family])expect(owned(s,target.id).zone,target.definitionId).toBe("discard");
    expect(owned(s,near.id).zone).toBe("support");
    expect(owned(s,wrongType.id).zone).toBe("support");
  });
}
it("Krantz reconciles his faction's Zathras cards only while his text is active", () => {
  const s = foreignActionSetup("owner:402");
  const krantz = put(s, HUMAN, s.catalog.get("owner:856")!, "innerCircle");
  const own = put(s, HUMAN, s.catalog.get("owner:1721")!);
  const other = put(s, NARN, s.catalog.get("owner:1722")!);
  krantz.suppressed = true;
  s.engine["reconcileMarkBoundCharacters"]();
  expect(owned(s, own.id).zone).toBe("support");
  krantz.suppressed = false;
  s.engine["reconcileMarkBoundCharacters"]();
  expect(owned(s, own.id).zone).toBe("discard");
  expect(owned(s, other.id).zone).toBe("support");
});

it("Family ability aura counts and enhances characters, never a group with the same apparent name",()=>{
  const s=foreignActionSetup("owner:402");
  const first=put(s,NARN,s.catalog.get("owner:1726")!);
  const printed=s.catalog.get(first.definitionId)!.printedAbilities.intrigue??0;
  const wrongType=put(s,HUMAN,s.make("Zathras","group",{intrigue:5}));
  put(s,HUMAN,s.catalog.get("owner:1484")!);
  expect(value(s,first.id,"intrigue")).toBe(printed);
  expect(value(s,wrongType.id,"intrigue")).toBe(5);
  put(s,HUMAN,s.catalog.get("owner:1722")!);
  expect(value(s,first.id,"intrigue")).toBe(printed+1);
  expect(value(s,wrongType.id,"intrigue")).toBe(5);
});

it("A converted enhancement retains Zathras printing identity but leaves current-character aura, cost, rotation and replacement domains",()=>{
  const s=foreignActionSetup("owner:402");
  const first=put(s,NARN,s.catalog.get("owner:1726")!);
  const converted=put(s,NARN,s.catalog.get("owner:1722")!);
  put(s,HUMAN,s.catalog.get("owner:1484")!);
  const printed=s.catalog.get(first.definitionId)!.printedAbilities.intrigue??0;
  expect(value(s,first.id,"intrigue")).toBe(printed+1);
  // Type-level receipt counterexample; native Hive fixtures independently prove
  // this conversion field. No Gaim trait or changed Zathras printing is invented.
  converted.convertedCardType="enhancement";
  serviceRestart(s);
  const actual=owned(s,converted.id),definition=s.catalog.get(actual.definitionId)!;
  expect(isZathrasFamilyCard(definition)).toBe(true);
  expect(s.engine["isZathras"](definition)).toBe(true);
  expect(isCurrentZathrasCharacter(actual,definition)).toBe(false);
  expect(value(s,first.id,"intrigue")).toBe(printed);
  const krantz=put(s,HUMAN,s.catalog.get("owner:856")!,"innerCircle");
  expect(s.engine["conditionActionLegal"](HUMAN,krantz,"krantz-return",actual)).toBe(false);
  const replacement=put(s,NARN,s.catalog.get("owner:1725")!,"hand");
  expect(s.engine["canNamedReplace"](actual,replacement)).toBe(false);
  const event=put(s,NARN,s.catalog.get("owner:1018")!,"hand");
  expect(s.engine["eventInfluenceCostBeforeAid"](NARN,event,null)).toBe(2);
  const paid=s.other.appliedInfluence;
  action(s,`play:${event.id}`,NARN);
  expect(s.other.appliedInfluence-paid).toBe(2);
  expect(s.engine.snapshot().pending?.resume.kind).toBe("zathras");
  expect(s.engine.snapshot().pending?.options.some(option=>option.id===first.id)).toBe(true);
  expect(s.engine.snapshot().pending?.options.some(option=>option.id===actual.id)).toBe(false);
});
