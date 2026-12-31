import { resolveWsConfig } from "@/services/config";

export type ConnectionState = "connecting" | "connected" | "reconnecting" | "disconnected";

export interface WsEvent {
  type: string;
  channel?: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

type StateListener = (state: ConnectionState, attempt: number) => void;
type MessageListener = (event: WsEvent) => void;

const wsConfig = resolveWsConfig();
const MAX_RECONNECT_ATTEMPTS = 8;

class SentinelSocket {
  private socket: WebSocket | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = true;
  private stateListeners = new Set<StateListener>();
  private messageListeners = new Set<MessageListener>();

  onState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  private setState(state: ConnectionState, attempt = this.reconnectAttempts) {
    for (const listener of this.stateListeners) listener(state, attempt);
  }

  start() {
    if (typeof window === "undefined" || !wsConfig.url) {
      this.setState("disconnected");
      return;
    }
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
    this.setState("disconnected");
  }

  private connect() {
    if (this.stopped || typeof window === "undefined" || !wsConfig.url) {
      this.setState("disconnected");
      return;
    }
    this.setState(this.reconnectAttempts === 0 ? "connecting" : "reconnecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsConfig.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.setState("connected");
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "ping" }));
        }
      }, 20000);
    };

    socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as WsEvent;
        if (parsed.type === "pong") return;
        for (const listener of this.messageListeners) listener(parsed);
      } catch {
        // Ignore malformed server frames.
      }
    };

    socket.onerror = () => {
      socket.close();
    };

    socket.onclose = () => {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.stopped = true;
      this.setState("disconnected");
      return;
    }
    this.reconnectAttempts += 1;
    const delay = Math.min(12000, 800 * 2 ** Math.min(this.reconnectAttempts - 1, 4));
    this.setState("reconnecting");
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}

export const sentinelSocket = new SentinelSocket();
