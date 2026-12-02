import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api';
import type { RawPacket } from '../types';

/** Most packets one historical range loads; the newest are kept. */
export const HISTORY_PACKET_CAP = 5000;

const PRESET_SECONDS = { '15m': 900, '1h': 3600, '6h': 21600, '24h': 86400 } as const;

export type PacketRangeChoice = 'live' | keyof typeof PRESET_SECONDS | 'custom';

const NO_PACKETS: RawPacket[] = [];

interface HistoryState {
  status: 'loading' | 'ready' | 'error';
  packets: RawPacket[];
  since: number;
  until: number;
  truncated: boolean;
  error: string | null;
}

async function loadRange(since: number, until: number, signal: AbortSignal) {
  const newestFirst: RawPacket[] = [];
  for (;;) {
    const page = await api.getPacketHistory(
      { since, until, before: newestFirst[newestFirst.length - 1] },
      signal
    );
    signal.throwIfAborted();
    for (const packet of page.packets) {
      newestFirst.push({ ...packet, payload_type: 'Unknown', snr: null, rssi: null });
    }
    if (!page.has_more || newestFirst.length >= HISTORY_PACKET_CAP) {
      return {
        truncated: page.has_more || newestFirst.length > HISTORY_PACKET_CAP,
        packets: newestFirst.slice(0, HISTORY_PACKET_CAP).reverse(),
      };
    }
  }
}

/**
 * A fixed snapshot of stored packets for a chosen time range. Kept in local state:
 * the live store keeps collecting underneath and never feeds into a snapshot.
 */
export function usePacketHistory() {
  const [choice, setChoice] = useState<PacketRangeChoice>('live');
  const [state, setState] = useState<HistoryState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const load = useCallback((since: number, requestedUntil: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const until = Math.min(requestedUntil, Math.floor(Date.now() / 1000));
    const base = { packets: NO_PACKETS, since, until, truncated: false, error: null };
    if (!(since >= 0 && since <= until)) {
      setState({
        ...base,
        status: 'error',
        error: 'Choose a start time that is before the end time and not in the future.',
      });
      return;
    }
    setState({ ...base, status: 'loading' });
    loadRange(since, until, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setState({ ...base, ...result, status: 'ready' });
      },
      (error) => {
        if (controller.signal.aborted) return;
        setState({
          ...base,
          status: 'error',
          error: error instanceof Error ? error.message : 'Request failed',
        });
      }
    );
  }, []);

  const select = useCallback(
    (next: PacketRangeChoice) => {
      setChoice(next);
      if (next === 'live') {
        abortRef.current?.abort();
        setState(null);
        return;
      }
      // Custom starts from the last hour so the view never shows live data under it.
      const now = Math.floor(Date.now() / 1000);
      load(now - PRESET_SECONDS[next === 'custom' ? '1h' : next], now);
    },
    [load]
  );

  return { choice, state, select, load };
}

export type PacketHistory = ReturnType<typeof usePacketHistory>;

/** The inspected packet. Range listings omit message text, so fetch it on demand. */
export function useInspectedPacket(historical: boolean) {
  const [selected, setSelected] = useState<RawPacket | null>(null);
  const inspect = useCallback(
    (packet: RawPacket | null) => {
      setSelected(packet);
      if (!packet || !historical) return;
      api.getPacket(packet.id).then(
        (detail) => setSelected((current) => (current === packet ? detail : current)),
        () => {} // e.g. purged since; the loaded bytes are still inspectable
      );
    },
    [historical]
  );
  return [selected, inspect] as const;
}
