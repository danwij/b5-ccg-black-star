import {describe,it,expect,vi} from 'vitest';
import {MatchSession} from './match-session';
import {choiceSubmission} from './choice-selection';
import { savedBoard } from "./recordings/saved-board";
import type {ClientMessage} from '@b5/protocol';

it.each([true,false])('offers a lightweight canvas receipt before transport (handled %s)',async handled=>{
 const observation=savedBoard("choose-two-targets");
 observation.pending!.decision!.min=observation.pending!.decision!.max=1;
 const option=observation.pending!.decision!.options[0]!,original=structuredClone(observation),order:string[]=[];
 const fallback=vi.fn(),onChoiceSubmitted=vi.fn((view,ids)=>{order.push('receipt');expect(choiceSubmission(view)).toEqual({prompt:`Submitting: ${option.label}…`,optionIds:ids});return handled;});
 const session=new MatchSession({onChoiceSubmitted,onObservation:fallback});session.observation=observation;session.lobby={matchId:'test'} as NonNullable<MatchSession['lobby']>;
 let sent:Extract<ClientMessage,{type:'submitCommand'}>|undefined;
 session['send']=message=>{order.push('transport');sent=message as typeof sent;};
 await session.chooseLegalAction(option.id);await session.chooseLegalAction(option.id);
 expect(order).toEqual(['receipt','transport']);expect(onChoiceSubmitted).toHaveBeenCalledOnce();expect(fallback).toHaveBeenCalledTimes(handled?1:2);
 expect(observation).toEqual(original);expect(sent!.command.args.optionIds).toEqual([option.id]);
 session['onMessage']({type:'commandResult',commandId:sent!.command.commandId,ok:false,error:'rejected',version:observation.version});
 expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
});

describe('pending receipt invalidation',()=>{
 it('does not treat local intent as an authoritative card movement',async()=>{
  const input=savedBoard("choose-two-targets");input.pending!.decision!.min=input.pending!.decision!.max=1;const before=structuredClone(input);
  const session=new MatchSession({onChoiceSubmitted:()=>true});session.observation=input;session.lobby={matchId:'test'} as NonNullable<MatchSession['lobby']>;session['send']=()=>{};
  await session.chooseLegalAction(input.pending!.decision!.options[0]!.id);
  expect(choiceSubmission(session.choiceObservation()!)).toBeDefined();expect(session.observation).toEqual(before);
  session.observation={...input,version:input.version+1};expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
 });
});

describe("choice connection recovery", () => {
  function setup() {
    const observation = savedBoard("choose-two-targets");
    const decision = observation.pending!.decision!;
    decision.min = decision.max = 1;
    const onReconnectRequired = vi.fn();
    const session = new MatchSession({ onReconnectRequired, onChoiceSubmitted: () => true });
    const matchId = "test";
    session.lobby = {
      lobbyId: "lobby", matchId, status: "playing", manifestHash: null, rulesTitle: "Test rules",
      unavailablePresets: [], seats: [], you: observation.recipient, deckErrors: {},
    };
    const project = (version: number) => session["onMessage"]({
      type: "projection", matchId, sequence: version, observation: { ...observation, version },
    });
    const send = vi.fn();
    session["socket"] = { readyState: WebSocket.OPEN, send, close: vi.fn() } as unknown as WebSocket;
    project(observation.version);
    return { session, observation, project, onReconnectRequired, send, choose: () => session.chooseLegalAction(decision.options[0]!.id) };
  }

  it.each(["silent", "receipt only", "updated projection"] as const)("handles %s after sending a choice", async reply => {
    vi.useFakeTimers();
    const setItem = vi.fn(), removeItem = vi.fn();
    vi.stubGlobal("sessionStorage", { setItem, removeItem, getItem: () => null });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    try {
      const { session, observation, project, onReconnectRequired, send, choose } = setup();
      await choose();
      const { command } = JSON.parse(send.mock.calls[0]![0]) as Extract<ClientMessage, { type: "submitCommand" }>;
      if (reply !== "silent") session["onMessage"]({
        type: "commandResult", commandId: command.commandId, ok: true, version: observation.version + 1,
      });
      project(observation.version);
      expect(choiceSubmission(session.choiceObservation()!)).toBeDefined();
      if (reply === "updated projection") project(observation.version + 1);
      vi.advanceTimersByTime(15_000);
      // With no answer the choice is cleared at once and the table is rejoined quietly; the player is asked only when that fails.
      expect(onReconnectRequired).not.toHaveBeenCalled();
      expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
      await vi.advanceTimersByTimeAsync(500);
      expect(onReconnectRequired).toHaveBeenCalledTimes(reply === "updated projection" ? 0 : 1);
      expect(send).toHaveBeenCalledOnce();
      expect(setItem).toHaveBeenCalledWith("b5.session.matchId", "test");
      expect(removeItem).not.toHaveBeenCalled();
      session.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("recovers immediately when the socket can no longer send the choice", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("sessionStorage", { setItem: vi.fn(), getItem: () => null });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    try {
      const { session, onReconnectRequired, send, choose } = setup();
      session["socket"] = null;
      await choose();
      expect(send).not.toHaveBeenCalled();
      expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
      expect(onReconnectRequired).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(500); // nothing saved to rejoin: only now is the player asked
      expect(onReconnectRequired).toHaveBeenCalledOnce();
      session.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  // A socket close (a server restart or deploy) clears the pending choice at once, then reconnects on its own;
  // the player is asked only when that fails.
  it.each([
    ["no saved table to return to", false, 1],
    ["the server back after one failed try", true, 0],
  ])("recovers on a socket close while waiting for the next table update: %s", async (_name, saved, asked) => {
    class TestSocket extends EventTarget {
      static readonly OPEN = 1;
      readyState = TestSocket.OPEN;
      send = vi.fn();
    }
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    vi.stubGlobal("window", { location: { protocol: "https:", host: "test" } });
    const stored: Record<string, string> = saved ? { "b5.session.token": "seat-token", "b5.session.matchId": "test" } : {};
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => stored[key] ?? null, setItem: vi.fn() });
    vi.stubGlobal("document", { querySelectorAll: () => [], querySelector: () => null });
    const fetch = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ ok: true, json: async () => ({ token: "fresh-token" }) });
    vi.stubGlobal("fetch", fetch);
    try {
      const { session, onReconnectRequired, choose } = setup();
      const connecting = session["connectSocket"]();
      const socket = session["socket"]!;
      socket.dispatchEvent(new Event("open"));
      await connecting;
      await choose();
      expect(choiceSubmission(session.choiceObservation()!)).toBeDefined();
      const sent: ClientMessage[] = [];
      session["connectSocket"] = async () => {};
      session["send"] = (message: ClientMessage) => { sent.push(message); };
      socket.dispatchEvent(new Event("close"));
      expect(choiceSubmission(session.choiceObservation()!)).toBeUndefined();
      expect(onReconnectRequired).not.toHaveBeenCalled();
      await vi.runAllTimersAsync();
      expect(onReconnectRequired).toHaveBeenCalledTimes(asked);
      expect(fetch).toHaveBeenCalledTimes(saved ? 2 : 0);
      expect(sent).toEqual(saved ? [{ type: "authenticate", token: "fresh-token" }, { type: "requestSnapshot", matchId: "test" }] : []);
      session.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
