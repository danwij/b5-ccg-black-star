import {describe,it} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {runResponseCharacter} from "./response-characters-five-fixtures";
describe("response character permissions / R1 and dated R2",()=>{for(const id of ["owner:829","owner:1689","owner:1486","owner:764","owner:602"]){it(id+" native",()=>runResponseCharacter(serviceSetup(id)));it(id+" restart",()=>runResponseCharacter(serviceSetup(id),true));}});
