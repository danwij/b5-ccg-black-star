type TextMeasurer = Pick<CanvasRenderingContext2D,"font"|"measureText">;
/** Cache display labels, not semantic text, within a character budget (~128 KiB). */
export class CanvasLabelCache {
  private entries=new Map<string,{label:string;cost:number}>();
  private characters=0;
  constructor(private readonly budget=64*1024){}
  clear():void{this.entries.clear();this.characters=0;}
  fit(context:TextMeasurer,text:string,width:number):string{
    const key=JSON.stringify([context.font,width,text]),cached=this.entries.get(key);
    if(cached){this.entries.delete(key);this.entries.set(key,cached);return cached.label;}
    let label=text;
    if(context.measureText(text).width>width){
      const chars=Array.from(text);let low=0,high=chars.length;
      while(low<high){const middle=Math.ceil((low+high)/2);if(context.measureText(chars.slice(0,middle).join("")+"…").width<=width)low=middle;else high=middle-1;}
      label=chars.slice(0,low).join("")+"…";
      if(context.measureText(label).width>width)label="";
    }
    const cost=key.length+label.length;
    if(cost<=this.budget){
      this.entries.set(key,{label,cost});this.characters+=cost;
      while(this.characters>this.budget){const first=this.entries.keys().next().value!;this.characters-=this.entries.get(first)!.cost;this.entries.delete(first);}
    }
    return label;
  }
}
