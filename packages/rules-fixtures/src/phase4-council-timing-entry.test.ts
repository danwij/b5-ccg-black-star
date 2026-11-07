import {describe,it} from "vitest";
import {timingIds,timingSetup,probeTiming} from "./council-timing-five-fixtures";
describe("Council timing five native entry",()=>{it.each(timingIds)("%s uses its native entry and complete vote mechanism",id=>{const s=timingSetup(id);probeTiming(s.definition);});});
