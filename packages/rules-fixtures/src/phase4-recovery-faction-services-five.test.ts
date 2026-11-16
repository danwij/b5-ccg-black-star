import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {factionServiceIds,runServiceBatch} from "./service-batch-fixtures";
describe("faction services / published original native continuations",()=>{for(const id of factionServiceIds){it(id+" native",()=>runServiceBatch(serviceSetup(id)));it(id+" restart",()=>runServiceBatch(serviceSetup(id),true));}});
