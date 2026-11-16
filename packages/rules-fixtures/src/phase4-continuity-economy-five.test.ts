import {describe,it} from "vitest";
import {serviceSetup,runContinuity} from "./continuity-twenty-fixtures";
describe("continuity economy / R1 and dated R2",()=>{for(const id of ["owner:119", "owner:73", "owner:1198", "owner:596", "owner:1031"]){it(id+" native",()=>runContinuity(serviceSetup(id)));it(id+" restart",()=>runContinuity(serviceSetup(id),true));}});
