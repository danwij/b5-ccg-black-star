import {it,expect} from "vitest";
import {matchCardFace} from "./public-card-face";
import {cardCopyrightLine,cardCopyrightNotice} from "./card-copyright";
import type {OwnerCardFace} from "@b5/card-catalog/face";
import type {PublicCard} from "@b5/rules-api";

it("retains physical printing copyright on effective match faces and discloses the estimate",()=>{
 const printing={id:"owner:240",printingId:240,name:"Coincidence",primaryType:"Event",subtype:"",edition:"Crusade",rarity:"Common",printedCost:null,abilities:{},marks:{},boldText:"",rulesText:"Original rules",flavorText:"",imageFile:null,frameFile:"event.jpg",coverage:"normalized",enabled:false,printingCopyrightYear:2000,printingCopyrightBasis:"owner-approved-edition"} as OwnerCardFace;
 const publicCard={viewRef:"copy",definitionId:"owner:240",name:"Coincidence",primaryType:"event",zone:"discard",hidden:false,marks:{},text:"Copied older text"} as PublicCard;
 const face=matchCardFace(publicCard,[printing]);expect(face.rulesText).toBe("Copied older text");expect(cardCopyrightLine(face)).toBe("© 2000");expect(cardCopyrightNotice(face)).toContain("edition-year estimate");
 expect(cardCopyrightLine(matchCardFace({...publicCard,hidden:true},[printing]))).toBe("");
});
