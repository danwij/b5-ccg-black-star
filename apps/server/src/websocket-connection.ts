interface ConnectionSocket {
  readonly OPEN: number;
  readonly readyState: number;
  on(event: "error" | "close", listener: () => void): unknown;
  send(data: string, callback: (error?: Error) => void): void;
  close(code: number, reason: string): void;
  terminate(): void;
}

/** Contain transport failures to their connection, including asynchronous sends. */
export function protectWebSocket(socket: ConnectionSocket, onClosed: () => void) {
  let closed = false;
  let terminated = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    onClosed();
  };
  const fail = () => {
    cleanup();
    if (terminated) return;
    terminated = true;
    try { socket.terminate(); } catch { /* The transport may already be gone. */ }
  };
  const isOpen = () => !closed && socket.readyState === socket.OPEN;

  // Receiver errors are emitted outside the application's message callback.
  // Keep the listener installed through teardown to consume late transport errors.
  socket.on("error", fail);
  socket.on("close", cleanup);

  return {
    isOpen,
    send(message: unknown): boolean {
      if (!isOpen()) return false;
      try {
        const data = JSON.stringify(message);
        if (data === undefined) return false;
        socket.send(data, error => { if (error) fail(); });
        return true;
      } catch {
        fail();
        return false;
      }
    },
    close(code: number, reason: string): void {
      if (!isOpen()) return;
      cleanup();
      try { socket.close(code, reason); } catch { fail(); }
    },
  };
}
