import {describe,it} from "vitest";
import {additionalIds,additionalSetup,probeAdditional} from "./additional-conflicts-five-fixtures";
describe("Additional conflict five: native entry and complete mechanism probes",()=>{
 it.each(additionalIds)("%s enters through its native command path and executes its source policy",id=>{const s=additionalSetup(id);probeAdditional(s.catalog.get(id)!);});
});
