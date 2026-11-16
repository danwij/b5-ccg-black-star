import {describe,it} from "vitest";
import {mageEnhancementIds,mageEnhancementSetup,runMageEnhancement} from "./mage-enhancements-five-fixtures";
describe("Mage enhancements / R1 healing, votes and marks; R2 neutralized Take Over promotion p138",()=>{for(const id of mageEnhancementIds){it(id+" native effect",()=>runMageEnhancement(mageEnhancementSetup(id)));it(id+" restart",()=>runMageEnhancement(mageEnhancementSetup(id),true));}});
