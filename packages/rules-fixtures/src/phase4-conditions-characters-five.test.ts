import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {runConditions} from "./conditions-twenty-fixtures";
describe("conditions-characters / published original native command and restart",()=>{for(const id of ["owner:1552", "owner:1163", "owner:717", "owner:856", "owner:857"]){it(id+" native",()=>runConditions(serviceSetup(id)));it(id+" restart",()=>runConditions(serviceSetup(id),true));}});
