import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { protectWebSocket } from "./websocket-connection";

class DummySocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = this.OPEN;
  sent: string[] = [];
  terminateCount = 0;
  sendFailure: "throw" | "callback" | "deferred" | undefined;
  pendingSend?: (error?: Error) => void;
  closeFailure = false;
  send(data: string, callback: (error?: Error) => void): void {
    if (this.sendFailure === "throw") throw new Error("Dummy send failure");
    if (this.sendFailure === "callback") { callback(new Error("Dummy send failure")); return; }
    if (this.sendFailure === "deferred") { this.pendingSend = callback; return; }
    this.sent.push(data);
    callback();
  }
  close(_code: number, _reason: string): void {
    if (this.closeFailure) throw new Error("Dummy close failure");
    this.readyState = 2;
  }
  terminate(): void {
    this.terminateCount++;
    this.readyState = 3;
    this.emit("close");
  }
}

describe("WebSocket connection protection", () => {
  it("contains a transport error to one connection and cleans it exactly once", () => {
    const failed = new DummySocket();
    const healthy = new DummySocket();
    const members = new Set([failed, healthy]);
    let cleanupCount = 0;
    const failedConnection = protectWebSocket(failed, () => { members.delete(failed); cleanupCount++; });
    const healthyConnection = protectWebSocket(healthy, () => { members.delete(healthy); });

    expect(() => failed.emit("error", new Error("Dummy receive failure"))).not.toThrow();
    failed.emit("error", new Error("Dummy late failure"));
    failed.emit("close");

    expect(cleanupCount).toBe(1);
    expect(failed.terminateCount).toBe(1);
    expect(members).toEqual(new Set([healthy]));
    expect(failedConnection.isOpen()).toBe(false);
    expect(failedConnection.send({ type: "dummy" })).toBe(false);
    expect(healthyConnection.send({ type: "dummy" })).toBe(true);
    expect(healthy.sent).toEqual(['{"type":"dummy"}']);
  });

  it.each(["throw", "callback"] as const)("contains a send failure reported by %s", mode => {
    const socket = new DummySocket();
    socket.sendFailure = mode;
    let cleanupCount = 0;
    const connection = protectWebSocket(socket, () => { cleanupCount++; });

    expect(() => connection.send({ type: "dummy" })).not.toThrow();
    expect(connection.isOpen()).toBe(false);
    expect(connection.send({ type: "later" })).toBe(false);
    expect(socket.terminateCount).toBe(1);
    expect(cleanupCount).toBe(1);
  });

  it("contains a send failure delivered after send has returned", () => {
    const socket = new DummySocket();
    socket.sendFailure = "deferred";
    let cleanupCount = 0;
    const connection = protectWebSocket(socket, () => { cleanupCount++; });

    expect(connection.send({ type: "dummy" })).toBe(true);
    expect(connection.isOpen()).toBe(true);
    expect(() => socket.pendingSend?.(new Error("Dummy deferred failure"))).not.toThrow();
    expect(connection.isOpen()).toBe(false);
    expect(socket.terminateCount).toBe(1);
    expect(cleanupCount).toBe(1);
  });

  it.each([false, true])("stops sending immediately on close (teardown failure: %s)", closeFailure => {
    const socket = new DummySocket();
    socket.closeFailure = closeFailure;
    let cleanupCount = 0;
    const connection = protectWebSocket(socket, () => { cleanupCount++; });

    expect(() => connection.close(1008, "Dummy access change")).not.toThrow();
    expect(connection.isOpen()).toBe(false);
    expect(connection.send({ type: "dummy" })).toBe(false);
    expect(socket.terminateCount).toBe(closeFailure ? 1 : 0);
    socket.emit("close");
    expect(cleanupCount).toBe(1);
  });

  it("does not send to an already closing socket", () => {
    const socket = new DummySocket();
    const connection = protectWebSocket(socket, () => {});
    socket.readyState = 2;

    expect(connection.send({ type: "dummy" })).toBe(false);
    expect(socket.sent).toEqual([]);
  });
});
