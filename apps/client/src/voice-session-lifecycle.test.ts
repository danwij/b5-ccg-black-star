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
