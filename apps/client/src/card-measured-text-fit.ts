export interface TextFitRange {body:number;flavor:number;minBody:number;minFlavor:number;maxBody:number;maxFlavor:number;scale:number;height:number;}
/** Keeps scalar font fits, never card pixels or Pixi objects. */
export class MeasuredCardTextCache {
  private fits = new Map<string,{body:number;flavor:number}>();
  constructor(private readonly limit=512) {}
  clear():void {this.fits.clear();}
  fit(textKey:string,range:TextFitRange,layout:(body:number,flavor:number)=>number):void {
    const key=JSON.stringify([textKey,range]),cached=this.fits.get(key);
    if(cached){this.fits.delete(key);this.fits.set(key,cached);layout(cached.body,cached.flavor);return;}
    let {body,flavor,minBody,minFlavor,maxBody,maxFlavor,scale,height}=range;
    let used=layout(body,flavor);
    // Preserve the existing real-metric growth/shrink sequence exactly.
    while(used<height*.92&&(body<maxBody||flavor<maxFlavor)){
      const nextBody=Math.min(maxBody,body+.5*scale),nextFlavor=Math.min(maxFlavor,flavor+.4*scale);
      if(nextBody===body&&nextFlavor===flavor)break;
      body=nextBody;flavor=nextFlavor;used=layout(body,flavor);
      if(used>height){body=Math.max(minBody,body-.5*scale);flavor=Math.max(minFlavor,flavor-.4*scale);used=layout(body,flavor);break;}
    }
    while(used>height&&(body>minBody||flavor>minFlavor)){
      if(body>minBody)body=Math.max(minBody,body-.5*scale);
      if(flavor>minFlavor)flavor=Math.max(minFlavor,flavor-.4*scale);
      used=layout(body,flavor);
    }
    this.fits.set(key,{body,flavor});
    if(this.fits.size>this.limit)this.fits.delete(this.fits.keys().next().value!);
  }
}
