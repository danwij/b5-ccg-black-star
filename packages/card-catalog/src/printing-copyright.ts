import policy from "../data/printing-copyright.json";

/** Owner-approved edition approximation (2026-11-18), not a verified scan date. */
export function printingCopyright(printingId:number,edition?:string,name?:string):{printingCopyrightYear?:number;printingCopyrightBasis?:"owner-approved-edition"} {
 const promos=policy.promoPrintings as Record<string,{name:string;year:number}>,linked=policy.linkedPrintingYears as Record<string,number>;
 const promo=promos[String(printingId)];
 if(promo&&name!==undefined&&promo.name!==name)throw new Error("Copyright promo printing identity changed.");
 const year=edition==="Promo Cards"?promo?.year:edition?(policy.editionYears as Record<string,number>)[edition]:linked[String(printingId)]??promo?.year;
 return year===undefined?{}:{printingCopyrightYear:year,printingCopyrightBasis:"owner-approved-edition"};
}
