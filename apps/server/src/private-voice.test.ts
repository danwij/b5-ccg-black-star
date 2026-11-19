import {describe,it,expect} from "vitest";
import {PrivateVoiceCalls} from "./private-voice";
describe("consented private voice scopes",()=>{
 it("requires the invited recipient's consent and excludes third parties from active peers",()=>{
  const room=new PrivateVoiceCalls(()=>"call-a"),humans=["a","b","c"];
  const invitation=room.update("a","invite",humans,"b");
  expect(room.inTable("a")).toBe(false);expect(room.inTable("b")).toBe(true);
  expect(()=>room.peers("a",invitation.callId)).toThrow();
  expect(()=>room.update("a","accept",humans,undefined,invitation.callId)).toThrow();
  expect(()=>room.update("c","accept",humans,undefined,invitation.callId)).toThrow();
  expect(room.update("a","invite",humans,"b")).toEqual(invitation);
  room.update("b","accept",humans,undefined,invitation.callId);
  expect(room.peers("a",invitation.callId)).toEqual(["a","b"]);
  expect(()=>room.peers("c",invitation.callId)).toThrow();
  expect(room.inTable("b")).toBe(false);expect(room.inTable("c")).toBe(true);
 });
 it("does not let a callId authorize another pair or create two calls for one seat",()=>{
  let n=0;const room=new PrivateVoiceCalls(()=>`call-${++n}`),humans=["a","b","c","d"];
  const ab=room.update("a","invite",humans,"b"),cd=room.update("c","invite",humans,"d");
  room.update("b","accept",humans,undefined,ab.callId);room.update("d","accept",humans,undefined,cd.callId);
  expect(()=>room.peers("a",cd.callId)).toThrow();expect(()=>room.update("a","invite",humans,"d")).toThrow();
  expect(()=>room.update("c","leave",humans,undefined,ab.callId)).toThrow();
 });
 it("ends calls on last-seat disconnect and requires fresh consent for a new call",()=>{
  let n=0;const room=new PrivateVoiceCalls(()=>`call-${++n}`),humans=["a","b"];
  const first=room.update("a","invite",humans,"b");room.update("b","accept",humans,undefined,first.callId);
  expect(room.disconnect("a")).toHaveLength(1);expect(room.disconnect("a")).toEqual([]);
  expect(()=>room.peers("b",first.callId)).toThrow();expect(room.inTable("b")).toBe(true);
  const next=room.update("a","invite",humans,"b");expect(next.callId).not.toBe(first.callId);
  expect(()=>room.peers("b",next.callId)).toThrow();
 });
});
