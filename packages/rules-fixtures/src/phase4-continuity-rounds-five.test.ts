import {describe,it} from "vitest";
import {serviceSetup,runContinuity} from "./continuity-twenty-fixtures";
describe("continuity rounds / R1 and dated R2",()=>{for(const id of ["owner:1018", "owner:640", "owner:1343", "owner:722", "owner:874"]){it(id+" native",()=>runContinuity(serviceSetup(id)));it(id+" restart",()=>runContinuity(serviceSetup(id),true));}});
