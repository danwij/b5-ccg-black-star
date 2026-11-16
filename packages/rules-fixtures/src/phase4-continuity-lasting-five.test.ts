import {describe,it} from "vitest";
import {serviceSetup,runContinuity} from "./continuity-twenty-fixtures";
describe("continuity lasting / R1 and dated R2",()=>{for(const id of ["owner:1065", "owner:346", "owner:316", "owner:492", "owner:627"]){it(id+" native",()=>runContinuity(serviceSetup(id)));it(id+" restart",()=>runContinuity(serviceSetup(id),true));}});
