import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {runConditions} from "./conditions-twenty-fixtures";
describe("conditions-conflicts / published original native command and restart",()=>{for(const id of ["owner:81", "owner:1051", "owner:538", "owner:488", "owner:816"]){it(id+" native",()=>runConditions(serviceSetup(id)));it(id+" restart",()=>runConditions(serviceSetup(id),true));}});
