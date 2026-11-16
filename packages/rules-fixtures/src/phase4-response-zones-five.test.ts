import {describe,it} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {runResponseZone} from "./response-zones-five-fixtures";
describe("response zones / R1 and dated R2",()=>{for(const id of ["owner:989","owner:1212","owner:1137","owner:1262","owner:1545"]){it(id+" native",()=>runResponseZone(serviceSetup(id)));it(id+" restart",()=>runResponseZone(serviceSetup(id),true));}});
