/** Ephemeral communication state. It is never a gameplay contract or replay event. */
export interface PrivateVoiceCall {
  callId:string;fromSeatId:string;toSeatId:string;status:"invited"|"active"|"ended";
}
export class PrivateVoiceCalls {
  private calls=new Map<string,PrivateVoiceCall>();
  constructor(private readonly newId:()=>string){}
  private participating(call:PrivateVoiceCall,seat:string){return call.fromSeatId===seat||call.toSeatId===seat;}
  private current(seat:string){return [...this.calls.values()].find(call=>call.status!=="ended"&&this.participating(call,seat));}
  forSeat(seat:string):PrivateVoiceCall|undefined {
    const call=this.current(seat);return call?{...call}:undefined;
  }
  inTable(seat:string):boolean {
    const call=this.current(seat);
    return !call||call.status==="invited"&&call.toSeatId===seat;
  }
  peers(seat:string,callId:string):string[] {
    const call=this.calls.get(callId);
    if(!call||call.status!=="active"||!this.participating(call,seat))throw new Error("That private voice call is not available.");
    return [call.fromSeatId,call.toSeatId];
  }
  update(actor:string,op:"invite"|"accept"|"decline"|"leave",humans:readonly string[],toSeatId?:string,callId?:string):PrivateVoiceCall {
    if(!humans.includes(actor))throw new Error("That private voice call is not available.");
    if(op==="invite"){
      if(!toSeatId||toSeatId===actor||!humans.includes(toSeatId))throw new Error("That private voice peer is not available.");
      const existing=this.current(actor);
      if(existing?.status==="invited"&&existing.fromSeatId===actor&&existing.toSeatId===toSeatId)return {...existing};
      if(existing||this.current(toSeatId))throw new Error("That private voice peer is not available.");
      while(this.calls.size>=200){const ended=[...this.calls.values()].find(call=>call.status==="ended");if(!ended)break;this.calls.delete(ended.callId);}
      const call:PrivateVoiceCall={callId:this.newId(),fromSeatId:actor,toSeatId,status:"invited"};
      this.calls.set(call.callId,call);return {...call};
    }
    const call=callId?this.calls.get(callId):undefined;
    if(!call||!this.participating(call,actor))throw new Error("That private voice call is not available.");
    if(op==="accept"){
      if(actor!==call.toSeatId||call.status==="ended")throw new Error("That private voice call is not available.");
      call.status="active";
    }else if(op==="decline"){
      if(actor!==call.toSeatId||call.status==="active")throw new Error("That private voice call is not available.");
      call.status="ended";
    }else call.status="ended";
    return {...call};
  }
  disconnect(seat:string):PrivateVoiceCall[] {
    const changed:PrivateVoiceCall[]=[];
    for(const call of this.calls.values())if(call.status!=="ended"&&this.participating(call,seat)){call.status="ended";changed.push({...call});}
    return changed;
  }
}
