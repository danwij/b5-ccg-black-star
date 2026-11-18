import type {OwnerCardFace} from "@b5/card-catalog/face";

export function cardCopyrightLine(card:Pick<OwnerCardFace,"printingCopyrightYear">):string {
 const year=card.printingCopyrightYear;
 return Number.isInteger(year)&&year!>=1900&&year!<=2099?`© ${year}`:"";
}

export function cardCopyrightNotice(card:Pick<OwnerCardFace,"printingCopyrightYear"|"printingCopyrightBasis">):string {
 const line=cardCopyrightLine(card);
 return line?`${line}${card.printingCopyrightBasis==="owner-approved-edition"?" · edition-year estimate":""}`:"";
}
