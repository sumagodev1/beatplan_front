import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLiveSocket, socketUrl } from './liveSocket';

class FakeWS {
  static last: FakeWS | null = null;
  readyState = 1;
  sent: string[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.last = this;
  }
  send(f: string) {
    this.sent.push(f);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  push(data: string) {
    this.onmessage?.({ data });
  }
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('liveSocket (Socket.IO v4 over WebSocket, review H3)', () => {
  afterEach(() => vi.useRealTimers());
  it('builds the /ws URL from the API base URL', () => {
    expect(socketUrl('http://localhost:3000/api/v1')).toBe('ws://localhost:3000/ws/?EIO=4&transport=websocket');
    expect(socketUrl('/api/v1', 'https://app.example.test')).toBe('wss://app.example.test/ws/?EIO=4&transport=websocket');
  });
  it('authenticates with the token, answers pings, subscribes on connect and delivers events', async () => {
    const events: [string, unknown][] = [];
    const status: boolean[] = [];
    const s = openLiveSocket({
      baseUrl: 'http://localhost:3000/api/v1',
      token: async () => 'tok',
      onEvent: (n, p) => events.push([n, p]),
      onStatus: (c) => status.push(c),
      onConnect: (emit) => emit('tracking.subscribe', {}),
      WebSocketImpl: FakeWS as unknown as typeof WebSocket,
    });
    await flush();
    const ws = FakeWS.last!;
    ws.push('0{"sid":"x","pingInterval":25000}');
    expect(ws.sent).toEqual(['40{"token":"tok"}']);
    ws.push('40{"sid":"y"}');
    expect(s.connected).toBe(true);
    expect(ws.sent.at(-1)).toBe('42["tracking.subscribe",{}]');
    ws.push('2');
    expect(ws.sent.at(-1)).toBe('3');
    ws.push('42["tracking.position",{"userId":"u1","lat":1,"lng":2}]');
    expect(events).toEqual([['tracking.position', { userId: 'u1', lat: 1, lng: 2 }]]);
    s.close();
    expect(status).toEqual([true, false]);
  });
  it('does not connect without a token and reconnects after a drop', async () => {
    vi.useFakeTimers();
    let token: string | null = null;
    FakeWS.last = null;
    const s = openLiveSocket({ baseUrl: '/api/v1', token: async () => token, onEvent: () => undefined, WebSocketImpl: FakeWS as unknown as typeof WebSocket });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWS.last).toBeNull();
    token = 't';
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWS.last).not.toBeNull();
    const first = FakeWS.last!;
    first.close();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeWS.last).not.toBe(first);
    s.close();
  });
});
