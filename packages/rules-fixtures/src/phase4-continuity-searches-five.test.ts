import {describe,it} from "vitest";
import {serviceSetup,runContinuity} from "./continuity-twenty-fixtures";
describe("continuity searches / R1 and dated R2",()=>{for(const id of ["owner:315", "owner:1178", "owner:356", "owner:255", "owner:789"]){it(id+" native",()=>runContinuity(serviceSetup(id)));it(id+" restart",()=>runContinuity(serviceSetup(id),true));}});
