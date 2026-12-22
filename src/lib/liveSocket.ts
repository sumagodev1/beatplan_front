/**
 * Phase 9 review H3: a small Socket.IO v4 client (Engine.IO 4, WebSocket transport only) for the backend's `/ws`
 * gateway (PHASE9_CONTRACT §2: handshake `auth.token` = access token; §5.3 `tracking.subscribe` →
 * `tracking.position`). No extra dependency: the protocol subset is open (`0`), ping (`2`) → pong (`3`), connect
 * (`40{auth}`), connect error (`44`), disconnect (`41`) and events (`42[name, payload]`).
 * Reconnects with backoff while open; `close()` stops it. Callers keep a polling fallback for when it is down.
 */
export interface LiveSocketOptions {
  /** API base URL (absolute, or a path served by the page's origin, e.g. `/api/v1`). */
  baseUrl: string;
  /** Fresh access token for each (re)connect; null = do not connect. */
  token: () => Promise<string | null>;
  onEvent: (name: string, payload: unknown) => void;
  /** Connected (namespace joined) / lost. */
  onStatus?: (connected: boolean) => void;
  /** Sent after each successful connect (e.g. subscriptions). */
  onConnect?: (emit: (name: string, payload?: unknown) => void) => void;
  /** Injected in tests. */
  WebSocketImpl?: typeof WebSocket;
}

export interface LiveSocket {
  emit(name: string, payload?: unknown): void;
  close(): void;
  readonly connected: boolean;
}

/** `ws(s)://host/ws/?EIO=4&transport=websocket` for an API base URL. */
export function socketUrl(baseUrl: string, origin: string = typeof location !== 'undefined' ? location.origin : 'http://localhost'): string {
  const u = new URL(baseUrl, origin);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/ws/';
  u.search = '?EIO=4&transport=websocket';
  return u.toString();
}

export function openLiveSocket(o: LiveSocketOptions): LiveSocket {
  const WS = o.WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
  let ws: WebSocket | null = null;
  let closed = false;
  let connected = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const setConnected = (v: boolean) => {
    if (connected === v) return;
    connected = v;
    o.onStatus?.(v);
  };
  const send = (frame: string) => {
    if (ws && ws.readyState === 1) ws.send(frame);
  };
  const emit = (name: string, payload?: unknown) => {
    if (connected) send(`42${JSON.stringify(payload === undefined ? [name] : [name, payload])}`);
  };
  const retry = () => {
    if (closed) return;
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5));
    attempt++;
    timer = setTimeout(() => void connect(), delay);
  };
  const connect = async () => {
    if (closed || !WS) return;
    const token = await o.token().catch(() => null);
    if (closed) return;
    if (!token) return retry();
    let sock: WebSocket;
    try {
      sock = new WS(socketUrl(o.baseUrl));
    } catch {
      return retry();
    }
    ws = sock;
    sock.onmessage = (ev: MessageEvent) => {
      const data = typeof ev.data === 'string' ? ev.data : '';
      if (data === '2') return send('3');
      if (data.startsWith('0')) return send(`40${JSON.stringify({ token })}`);
      if (data.startsWith('40')) {
        attempt = 0;
        setConnected(true);
        o.onConnect?.(emit);
        return;
      }
      if (data.startsWith('44') || data === '41') {
        sock.close();
        return;
      }
      if (data.startsWith('42')) {
        try {
          const [name, payload] = JSON.parse(data.slice(2)) as [string, unknown];
          if (typeof name === 'string') o.onEvent(name, payload);
        } catch {
          /* malformed frame: ignore */
        }
      }
    };
    sock.onclose = () => {
      if (ws === sock) ws = null;
      setConnected(false);
      retry();
    };
    sock.onerror = () => sock.close();
  };
  void connect();
  return {
    emit,
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      setConnected(false);
      ws?.close();
      ws = null;
    },
    get connected() {
      return connected;
    },
  };
}
