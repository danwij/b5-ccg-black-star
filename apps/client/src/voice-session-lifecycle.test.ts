import {afterEach,it,expect,vi} from "vitest";
import {VoiceSession} from "./voice-session";
afterEach(()=>vi.unstubAllGlobals());
it("stops a microphone permission result that arrives after its voice audience was disposed",async()=>{
 let resolve!:(stream:MediaStream)=>void;const stop=vi.fn(),track={stop,enabled:true},status=vi.fn(),signal=vi.fn();
 vi.stubGlobal("navigator",{mediaDevices:{getUserMedia:()=>new Promise<MediaStream>(done=>{resolve=done;})}});
 const voice=new VoiceSession({onSignal:signal,onSpeaking:()=>{},onStatus:status}),starting=voice.start("a",[],[]);voice.dispose();
 resolve({getTracks:()=>[track]} as unknown as MediaStream);await starting;
 expect(stop).toHaveBeenCalledOnce();expect(signal).not.toHaveBeenCalled();expect(voice.status).toBe("idle");expect(status).not.toHaveBeenCalledWith("connected");
});

it("closes departed table peers and creates fresh connections when they return from private audio",async()=>{
 const connections:Array<{close:ReturnType<typeof vi.fn>}>=[],track={stop:vi.fn(),enabled:false};
 vi.stubGlobal("navigator",{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}});
 vi.stubGlobal("document",{querySelectorAll:()=>[]});
 class Connection {close=vi.fn();connectionState="new";constructor(){connections.push(this);}addTrack(){}async createOffer(){return {sdp:"offer"};}async setLocalDescription(){} }
 vi.stubGlobal("RTCPeerConnection",Connection);
 const voice=new VoiceSession({onSignal:()=>{},onSpeaking:()=>{},onStatus:()=>{}});
 await voice.start("b",["a","b"],[]);expect(connections).toHaveLength(1);
 await voice.start("b",["b"],[]);expect(connections[0].close).toHaveBeenCalledOnce();
 await voice.start("b",["a","b"],[]);expect(connections).toHaveLength(2);voice.dispose();
});

it("joins as a listener when the microphone is refused, and answers an offer that arrived during the prompt",async()=>{
 let refuse!:()=>void;const signals:Array<[string,unknown]>=[],transceivers:unknown[][]=[];
 vi.stubGlobal("navigator",{mediaDevices:{getUserMedia:()=>new Promise<MediaStream>((_resolve,reject)=>{refuse=()=>reject(new Error("NotAllowedError"));})}});
 vi.stubGlobal("document",{querySelectorAll:()=>[]});
 class Connection {connectionState="new";remote:unknown;addTrack=vi.fn();
  addTransceiver(...args:unknown[]){transceivers.push(args);}
  async createOffer(){return {sdp:"listener-offer"};}async createAnswer(){return {sdp:"listener-answer"};}
  async setLocalDescription(){}async setRemoteDescription(description:unknown){this.remote=description;}close(){}}
 vi.stubGlobal("RTCPeerConnection",Connection);
 const voice=new VoiceSession({onSignal:(to,signal)=>signals.push([to,signal]),onSpeaking:()=>{},onStatus:()=>{}});
 // "b" is this seat: it offers to "a" (lower id) and waits for an offer from "c" (higher id).
 const starting=voice.start("b",["a","b","c"],[]);
 await voice.handleSignal("c",{kind:"offer",sdp:"from-c"});
 expect(signals).toEqual([]);expect(voice.listenOnly).toBe(false);
 refuse();await starting;
 expect(voice.listenOnly).toBe(true);expect(voice.status).toBe("connecting");
 // The offer to "a" asks to receive audio even though there is no track to send.
 expect(transceivers).toEqual([["audio",{direction:"recvonly"}]]);
 expect(signals).toEqual([["a",{kind:"offer",sdp:"listener-offer"}],["c",{kind:"answer",sdp:"listener-answer"}]]);
 // There is no microphone to unmute.
 expect(voice.toggleMute()).toBe(true);expect(voice.isMuted).toBe(true);voice.dispose();
});

it("silences and restores what the player hears without touching the microphone",()=>{
 const audio=[{muted:false},{muted:false}];
 vi.stubGlobal("document",{querySelectorAll:()=>audio});
 const voice=new VoiceSession({onSignal:()=>{},onSpeaking:()=>{},onStatus:()=>{}});
 voice.setOutputMuted(true);expect(audio.every(element=>element.muted)).toBe(true);expect(voice.isOutputMuted).toBe(true);
 voice.setOutputMuted(false);expect(audio.some(element=>element.muted)).toBe(false);expect(voice.isMuted).toBe(true);
});
