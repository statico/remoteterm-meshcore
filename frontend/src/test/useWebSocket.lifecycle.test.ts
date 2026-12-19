import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWebSocket } from '../useWebSocket';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  url: string;
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  close(): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  send(): void {}
}

const originalWebSocket = globalThis.WebSocket;

describe('useWebSocket lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
  });

  it('does not reconnect after hook unmount cleanup', () => {
    const { unmount } = renderHook(() => useWebSocket({}));

    expect(MockWebSocket.instances).toHaveLength(1);

    act(() => {
      unmount();
    });

    act(() => {
      vi.advanceTimersByTime(3100);
    });

    // Unmount-triggered socket close should not start a new connection.
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('ignores a late close from a socket replaced by a remount', () => {
    // Browsers deliver onclose on a later turn, after StrictMode has remounted.
    const close = vi.spyOn(MockWebSocket.prototype, 'close').mockImplementation(function (
      this: MockWebSocket
    ) {
      this.readyState = MockWebSocket.CLOSED;
      setTimeout(() => this.onclose?.(), 0);
    });
    const send = vi.spyOn(MockWebSocket.prototype, 'send');

    const { unmount } = renderHook(() => useWebSocket({}), { wrapper: StrictMode });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    // One replaced socket, one live one that is still tracked: pinged, then closed.
    expect(MockWebSocket.instances).toHaveLength(2);
    const live = MockWebSocket.instances[1];
    expect(send.mock.contexts).toEqual([live]);
    unmount();
    expect(live.readyState).toBe(MockWebSocket.CLOSED);

    close.mockRestore();
    send.mockRestore();
  });
});
