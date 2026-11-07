import {describe,it} from "vitest";
import {resolutionIds,resolutionSetup,probeResolution} from "./resolution-contingencies-five-fixtures";
describe("Resolution contingency five: native entry",()=>{it.each(resolutionIds)("%s executes through native placement or play",id=>{const s=resolutionSetup(id);probeResolution(s.catalog.get(id)!);});});
