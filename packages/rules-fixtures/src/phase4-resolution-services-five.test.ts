import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {resolutionServiceIds,runServiceBatch} from "./service-batch-fixtures";
describe("resolution services / published original native continuations",()=>{for(const id of resolutionServiceIds){it(id+" native",()=>runServiceBatch(serviceSetup(id)));it(id+" restart",()=>runServiceBatch(serviceSetup(id),true));}});
