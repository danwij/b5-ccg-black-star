export const ARTWORK_LOOKAHEAD = 4;
/** Bounded lookahead only; Pixi remains the owner of shared artwork and its load promises. */
export class ArtworkWarmup {
  private readonly pending=new Map<string,Promise<void>>();
  constructor(private readonly load:(url:string)=>Promise<unknown>,private readonly cached:(url:string)=>boolean,private readonly limit=ARTWORK_LOOKAHEAD){}
  get inFlight():number{return this.pending.size;}
  ahead(faces:readonly {imageFile?:string|null}[],start:number,keepGoing:()=>boolean):void{
    for(let i=start;i<Math.min(faces.length,start+this.limit);i++){
      if(!keepGoing()||this.pending.size>=this.limit)return;
      const file=faces[i]?.imageFile;if(!file)continue;
      const url=`/assets/cards/${encodeURIComponent(file)}`;
      if(this.cached(url)||this.pending.has(url))continue;
      // Cancellation can arrive before this microtask starts. Already-running
      // shared loads finish normally; obsolete batches never enqueue more work.
      const pending=Promise.resolve().then(()=>keepGoing()?this.load(url):undefined).then(()=>{},()=>{}).finally(()=>{if(this.pending.get(url)===pending)this.pending.delete(url);});
      this.pending.set(url,pending);
    }
  }
}
