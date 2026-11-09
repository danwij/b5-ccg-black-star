/** Per-table, full-resolution inactive pixels. GPU textures stay in the renderer's existing cache. */
export class InactiveFaceCache {
  private entries = new Map<string, {stamp:string;canvas:HTMLCanvasElement;bytes:number}>();
  private bytes = 0;
  private hits = 0;
  constructor(private readonly budget = 256 * 1024 * 1024) {}
  take(id:string,stamp:string):HTMLCanvasElement|undefined {
    const entry=this.entries.get(id);if(!entry)return;
    this.entries.delete(id);this.bytes-=entry.bytes;
    if(entry.stamp!==stamp)return;
    this.hits++;return entry.canvas;
  }
  park(id:string,stamp:string,canvas:HTMLCanvasElement):void {
    const old=this.entries.get(id);if(old){this.bytes-=old.bytes;this.entries.delete(id);}
    const bytes=canvas.width*canvas.height*4;if(bytes>this.budget)return;
    this.entries.set(id,{stamp,canvas,bytes});this.bytes+=bytes;
    while(this.bytes>this.budget){const first=this.entries.keys().next().value!;this.bytes-=this.entries.get(first)!.bytes;this.entries.delete(first);}
  }
  stats(){return {bytes:this.bytes,budget:this.budget,entries:this.entries.size,hits:this.hits};}
  clear(){this.entries.clear();this.bytes=0;}
}
