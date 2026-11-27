import type { IceServerConfig, VoiceSignalPayload } from "@b5/protocol";

export type VoiceSessionHandlers = {
  onSignal: (toSeatId: string, signal: VoiceSignalPayload) => void;
  onSpeaking: (speaking: boolean) => void;
  onStatus: (status: "idle" | "connecting" | "connected" | "denied" | "error", detail?: string) => void;
};

/**
 * Mesh WebRTC audio for the human seats in one call.
 * A player without a usable microphone still connects and hears the others.
 */
export class VoiceSession {
  private localStream: MediaStream | null = null;
  private readonly peers = new Map<string, RTCPeerConnection>();
  private muted = true;
  private speaking = false;
  private vadTimer: number | null = null;
  private analyser: AnalyserNode | null = null;
  private audioCtx: AudioContext | null = null;
  private iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
  private disposed = false;
  private lifecycle=0;
  /** The microphone request for this lifecycle has finished, granted or not. */
  private started = false;
  private outputMuted = false;
  /** Signals that arrived while the microphone prompt was still open. */
  private pendingSignals: Array<[string, VoiceSignalPayload]> = [];

  constructor(private readonly handlers: VoiceSessionHandlers) {}

  get isMuted(): boolean {
    return this.muted;
  }

  /** Connected to the call without a microphone. */
  get listenOnly(): boolean {
    return this.started && !this.localStream;
  }

  get isOutputMuted(): boolean {
    return this.outputMuted;
  }

  get status(): "idle" | "connecting" | "connected" | "denied" | "error" {
    if (this.disposed) return "idle";
    if (!this.started) return "idle";
    if (this.peers.size === 0) return "connecting";
    const states = [...this.peers.values()].map((pc) => pc.connectionState);
    if (states.some((state) => state === "connected")) return "connected";
    if (states.some((state) => state === "failed")) return "error";
    return "connecting";
  }

  async start(you: string, peerSeatIds: string[], iceServers: IceServerConfig[]): Promise<void> {
    this.disposed = false;
    const lifecycle=this.lifecycle;
    this.iceServers = iceServers.length > 0 ? iceServers : [{ urls: "stun:stun.l.google.com:19302" }];
    if (!this.started) {
      this.handlers.onStatus("connecting");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        if(this.disposed||lifecycle!==this.lifecycle){for(const track of stream.getTracks())track.stop();return;}
        this.localStream=stream;
      } catch {
        if(this.disposed||lifecycle!==this.lifecycle)return;
        // Refused or missing microphone: stay in the call as a listener.
        this.handlers.onStatus("connecting", "Microphone unavailable. Listening only.");
      }
      this.started = true;
      this.setMuted(true);
      this.startVad();
    }
    const others = peerSeatIds.filter((seatId) => seatId !== you).sort();
    for(const [id,connection] of this.peers)if(!others.includes(id)){
      connection.close();this.peers.delete(id);
      document.querySelectorAll<HTMLAudioElement>("audio[data-voice-peer]").forEach(audio=>{if(audio.dataset.voicePeer===id)audio.remove();});
    }
    for (const peerId of others) {
      if (this.peers.has(peerId)) continue;
      const pc = this.ensurePeer(peerId);
      // Deterministic offerer: higher seatId creates the offer.
      if (you > peerId) {
        // Without a microphone track the offer must still ask to receive audio.
        if (!this.localStream) pc.addTransceiver("audio", { direction: "recvonly" });
        const offer = await pc.createOffer();
        if(this.disposed||lifecycle!==this.lifecycle)return;
        await pc.setLocalDescription(offer);
        if(this.disposed||lifecycle!==this.lifecycle)return;
        if (offer.sdp) this.handlers.onSignal(peerId, { kind: "offer", sdp: offer.sdp });
      }
    }
    const pending = this.pendingSignals;
    this.pendingSignals = [];
    for (const [fromSeatId, signal] of pending) {
      await this.handleSignal(fromSeatId, signal);
      if(this.disposed||lifecycle!==this.lifecycle)return;
    }
  }

  async handleSignal(fromSeatId: string, signal: VoiceSignalPayload): Promise<void> {
    if (this.disposed) return;
    if (!this.started) {
      // A peer may offer while this side is still answering the microphone prompt.
      if (this.pendingSignals.length < 256) this.pendingSignals.push([fromSeatId, signal]);
      return;
    }
    const pc = this.ensurePeer(fromSeatId);
    if (signal.kind === "offer") {
      await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      if(this.disposed)return;
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if(this.disposed)return;
      if (answer.sdp) this.handlers.onSignal(fromSeatId, { kind: "answer", sdp: answer.sdp });
      return;
    }
    if (signal.kind === "answer") {
      await pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
      return;
    }
    if (signal.candidate) {
      try {
        await pc.addIceCandidate({
          candidate: signal.candidate,
          sdpMid: signal.sdpMid,
          sdpMLineIndex: signal.sdpMLineIndex ?? undefined,
        });
      } catch {
        /* stale candidate after renegotiation */
      }
    }
  }

  setMuted(muted: boolean): void {
    // With no microphone there is nothing to unmute.
    muted = muted || !this.localStream;
    this.muted = muted;
    for (const track of this.localStream?.getAudioTracks() ?? []) track.enabled = !muted;
    if (muted && this.speaking) {
      this.speaking = false;
      this.handlers.onSpeaking(false);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Silence what this player hears from the call. The microphone is unaffected. */
  setOutputMuted(muted: boolean): void {
    this.outputMuted = muted;
    document.querySelectorAll<HTMLAudioElement>("audio[data-voice-peer]").forEach((audio) => { audio.muted = muted; });
  }

  dispose(): void {
    this.disposed = true;this.lifecycle++;
    this.started = false;this.pendingSignals = [];
    if (this.vadTimer != null) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    void this.audioCtx?.close();
    this.audioCtx = null;
    this.analyser = null;
    for (const pc of this.peers.values()) pc.close();
    this.peers.clear();
    for (const track of this.localStream?.getTracks() ?? []) track.stop();
    this.localStream = null;
    if (this.speaking) {
      this.speaking = false;
      this.handlers.onSpeaking(false);
    }
    this.handlers.onStatus("idle");
  }

  private ensurePeer(peerId: string): RTCPeerConnection {
    const existing = this.peers.get(peerId);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    for (const track of this.localStream?.getTracks() ?? []) {
      pc.addTrack(track, this.localStream!);
    }
    pc.onicecandidate = (event) => {
      if (this.disposed||!event.candidate) return;
      this.handlers.onSignal(peerId, {
        kind: "ice",
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      });
    };
    pc.ontrack = (event) => {
      if(this.disposed)return;
      const stream = event.streams[0];
      if (!stream) return;
      let audio = document.querySelector<HTMLAudioElement>(`audio[data-voice-peer="${peerId}"]`);
      if (!audio) {
        audio = document.createElement("audio");
        audio.dataset.voicePeer = peerId;
        audio.autoplay = true;
        audio.setAttribute("playsinline", "true");
        audio.style.display = "none";
        document.body.appendChild(audio);
      }
      audio.srcObject = stream;
      audio.muted = this.outputMuted;
      void audio.play().catch(() => {
        /* autoplay policies; user unmute interaction may be needed */
      });
    };
    pc.onconnectionstatechange = () => {
      if (this.disposed) return;
      if (pc.connectionState === "connected") this.handlers.onStatus("connected");
      if (pc.connectionState === "failed") this.handlers.onStatus("error", `Voice peer ${peerId} failed.`);
    };
    this.peers.set(peerId, pc);
    return pc;
  }

  private startVad(): void {
    if (!this.localStream) return;
    try {
      this.audioCtx = new AudioContext();
      const source = this.audioCtx.createMediaStreamSource(this.localStream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      source.connect(this.analyser);
      const data = new Uint8Array(this.analyser.frequencyBinCount);
      this.vadTimer = window.setInterval(() => {
        if (!this.analyser || this.muted) {
          if (this.speaking) {
            this.speaking = false;
            this.handlers.onSpeaking(false);
          }
          return;
        }
        this.analyser.getByteFrequencyData(data);
        let sum = 0;
        for (const value of data) sum += value;
        const avg = sum / data.length;
        const next = avg > 18;
        if (next !== this.speaking) {
          this.speaking = next;
          this.handlers.onSpeaking(next);
        }
      }, 120);
    } catch {
      /* VAD optional */
    }
  }
}
