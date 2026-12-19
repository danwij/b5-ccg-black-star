import { getCardStyle } from "../card-style";
import type {OwnerCardFace} from "@b5/card-catalog/face";
import type {CardTextOutline} from "../card-text-outline";
import type {CardTextTexture} from "../card-text-texture";
import {InactiveFaceCache} from "./inactive-face-cache";
type Request = {face:OwnerCardFace;outline:CardTextOutline;texture:CardTextTexture;stamp:string;token:number;ready:(canvas:HTMLCanvasElement)=>void};
/** One full-resolution render in flight; rapid browsing replaces only the queued request. */
export class InspectionFaces {
  private readonly cache:InactiveFaceCache;
  private active:{id:string;stamp:string;canvas:HTMLCanvasElement}|null=null;
  private queued:Request|null=null;
  private busy=false;
  private closed=false;
  private token=0;
  constructor(private readonly render:(face:OwnerCardFace,outline:CardTextOutline,texture:CardTextTexture)=>Promise<HTMLCanvasElement>,budget=12*1024*1024){this.cache=new InactiveFaceCache(budget);}
  get(id:string){return this.active?.id===id?this.active.canvas:undefined;}
  request(face:OwnerCardFace,outline:CardTextOutline,texture:CardTextTexture,ready:Request["ready"]):void {
    if(this.closed)return;
    const stamp=JSON.stringify([face,outline,texture,getCardStyle()]),token=++this.token;
    this.queued=null;
    if(this.active?.id===face.id&&this.active.stamp===stamp){ready(this.active.canvas);return;}
    this.queued={face,outline,texture,stamp,token,ready};void this.pump();
  }
  cancel():void {this.token++;this.queued=null;this.parkActive();}
  dispose():void {this.closed=true;this.cancel();this.cache.clear();}
  stats(){return {...this.cache.stats(),activeBytes:this.active?this.active.canvas.width*this.active.canvas.height*4:0,inFlight:this.busy?1:0,queued:Boolean(this.queued)};}
  private parkActive(){if(this.active){this.cache.park(this.active.id,this.active.stamp,this.active.canvas);this.active=null;}}
  private async pump():Promise<void>{
    if(this.busy||this.closed)return;
    this.busy=true;
    try {
      while(this.queued&&!this.closed){
        const request=this.queued;this.queued=null;
        try {
          const canvas=this.cache.take(request.face.id,request.stamp)??await this.render(request.face,request.outline,request.texture);
          if(this.closed)return;
          if(request.token!==this.token){this.cache.park(request.face.id,request.stamp,canvas);continue;}
          this.parkActive();this.active={id:request.face.id,stamp:request.stamp,canvas};request.ready(canvas);
        }catch{/* The board face remains available; another hover can retry. */}
      }
    }finally{this.busy=false;}
  }
}
