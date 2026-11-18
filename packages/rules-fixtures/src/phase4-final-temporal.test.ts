import {describe,it,expect} from "vitest";
import {temporalSetup,runProlonged,runThirdAge} from "./final-temporal-fixtures";
import {composeCopiedDefinition} from "../../engine-kernel/src/copied-definition";

describe("final temporal card native boundaries",()=>{
 for(const restart of [false,true]){
  it(`Prolonged Talks preserves actual totals and reinitiates without prior participants restart=${restart}`,()=>{runProlonged(temporalSetup("owner:1138"),restart);});
  it(`The Third Age draws four only for two qualifying printings restart=${restart}`,()=>{runThirdAge(temporalSetup("owner:1511"),restart);});
  it(`The Third Age returns two with private chosen order at the 1999 boundary restart=${restart}`,()=>{runThirdAge(temporalSetup("owner:1511"),restart,undefined,1998,1999);});
 }
 it("full gameplay copies retain the physical printing's copyright metadata",()=>{
  const s=temporalSetup("owner:1511"),raw={...s.definition,printingCopyrightYear:1997,printingCopyrightBasis:"owner-approved-edition" as const},donor={...s.definition,printingCopyrightYear:2000};
  expect(composeCopiedDefinition(raw,donor,"all").printingCopyrightYear).toBe(1997);
 });
});
