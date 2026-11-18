import {it} from "vitest";
import {entryPromotionSetup,runEntryPromotion,entryPromotionIllegal,runPresidentReborn,runPresidentWard} from "./entry-promotion-five-fixtures";
for(const id of ["owner:224","owner:335","owner:343","owner:1129","owner:1264"])for(const restart of [false,true]){it(`${id} native entry/promotion restart=${restart}`,()=>{runEntryPromotion(entryPromotionSetup(id),restart);});it(`${id} illegal neighbor restart=${restart}`,()=>{entryPromotionIllegal(id,restart);});}
for(const restart of [false,true]){it(`President Reborn exact inherited profile restart=${restart} R2p91e9`,()=>{runPresidentReborn(restart);});it(`President marked attacker prohibition restart=${restart}`,()=>{runPresidentWard(restart);});}
