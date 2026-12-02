import { memo, useEffect, useRef, useMemo } from 'react';
import { VList, type VListHandle } from 'virtua';
import type { Channel, RawPacket } from '../types';
import { getRawPacketObservationKey } from '../utils/rawPacketIdentity';
import { createDecoderOptions, decodePacketSummary } from '../utils/rawPacketInspector';
import { cn } from '@/lib/utils';

interface RawPacketListProps {
  packets: RawPacket[];
  channels?: Channel[];
  onPacketClick?: (packet: RawPacket) => void;
  selectedPacket?: RawPacket | null;
  /** When true (default), the feed sticks to the newest packet. */
  autoScroll?: boolean;
  /** Shown when there are no packets. */
  emptyMessage?: string;
}

/** Above this (more than the live buffer holds) only visible rows are decoded and mounted. */
const VIRTUALIZE_ABOVE = 500;

const TIME_FORMAT = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const DATE_FORMAT = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' });

/** Time of day, with the date when it isn't today (history ranges can span days). */
function formatTime(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const time = TIME_FORMAT.format(date);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${DATE_FORMAT.format(date)}, ${time}`;
}

function formatSignalInfo(packet: RawPacket): string {
  const parts: string[] = [];
  if (packet.snr !== null && packet.snr !== undefined) {
    parts.push(`SNR: ${packet.snr.toFixed(1)} dB`);
  }
  if (packet.rssi !== null && packet.rssi !== undefined) {
    parts.push(`RSSI: ${packet.rssi} dBm`);
  }
  return parts.join(' | ');
}

// Get route type badge color
function getRouteTypeColor(routeType: string): string {
  switch (routeType) {
    case 'Flood':
      return 'bg-info/20 text-info';
    case 'Direct':
      return 'bg-success/20 text-success';
    case 'TransportFlood':
      return 'bg-purple-500/20 text-purple-400';
    case 'TransportDirect':
      return 'bg-orange-500/20 text-orange-400';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

// Get short route type label
function getRouteTypeLabel(routeType: string): string {
  switch (routeType) {
    case 'Flood':
      return 'F';
    case 'Direct':
      return 'D';
    case 'TransportFlood':
      return 'TF';
    case 'TransportDirect':
      return 'TD';
    default:
      return '?';
  }
}

function PacketCard({
  packet,
  decoderOptions,
  onPacketClick,
  selected,
}: {
  packet: RawPacket;
  decoderOptions: ReturnType<typeof createDecoderOptions>;
  onPacketClick?: (packet: RawPacket) => void;
  selected: boolean;
}) {
  const decoded = useMemo(
    () => decodePacketSummary(packet, decoderOptions),
    [packet, decoderOptions]
  );
  const cardContent = (
    <>
      <div className="flex items-center gap-2">
        {/* Route type badge */}
        <span
          className={`text-[0.625rem] font-mono px-1.5 py-0.5 rounded ${getRouteTypeColor(decoded.routeType)}`}
          title={decoded.routeType}
        >
          {getRouteTypeLabel(decoded.routeType)}
        </span>

        {/* Encryption status */}
        {!packet.decrypted && (
          <>
            <span aria-hidden="true">🔒</span>
            <span className="sr-only">Encrypted</span>
          </>
        )}

        {/* Summary */}
        <span
          className={cn('text-[0.8125rem]', packet.decrypted ? 'text-primary' : 'text-foreground')}
        >
          {decoded.summary}
        </span>

        {/* Time */}
        <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
          {formatTime(packet.timestamp)}
        </span>
      </div>

      {/* Signal info */}
      {(packet.snr !== null || packet.rssi !== null) && (
        <div className="text-[0.6875rem] text-muted-foreground mt-0.5 tabular-nums">
          {formatSignalInfo(packet)}
        </div>
      )}

      {/* Raw hex data (always visible) */}
      <div className="font-mono text-[0.625rem] break-all text-muted-foreground mt-1.5 p-1.5 bg-background/60 rounded">
        {packet.data.toUpperCase()}
      </div>
    </>
  );

  const className = cn(
    'rounded-md border border-border/50 bg-card px-3 py-2 text-left',
    onPacketClick &&
      'w-full cursor-pointer transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    selected && 'border-primary bg-accent/60'
  );

  return onPacketClick ? (
    <button
      type="button"
      onClick={() => onPacketClick(packet)}
      aria-pressed={selected}
      className={className}
    >
      {cardContent}
    </button>
  ) : (
    <div className={className}>{cardContent}</div>
  );
}

export const RawPacketList = memo(function RawPacketList({
  packets,
  channels,
  onPacketClick,
  selectedPacket = null,
  autoScroll = true,
  emptyMessage = 'No packets received yet. Packets will appear here in real-time.',
}: RawPacketListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const virtualListRef = useRef<VListHandle>(null);
  const decoderOptions = useMemo(() => createDecoderOptions(channels), [channels]);

  const selectedKey = selectedPacket && getRawPacketObservationKey(selectedPacket);

  // Sort packets by timestamp ascending (oldest first)
  const sortedPackets = useMemo(
    () => [...packets].sort((a, b) => a.timestamp - b.timestamp),
    [packets]
  );

  // Stick to the newest packet while autoscroll is on. Toggling it back on also
  // jumps to the bottom immediately (autoScroll is a dependency).
  useEffect(() => {
    if (!autoScroll) return;
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
    virtualListRef.current?.scrollToIndex(packets.length - 1, { align: 'end' });
  }, [packets, autoScroll]);

  if (packets.length === 0) {
    return (
      <div className="h-full overflow-y-auto p-5 text-center text-muted-foreground [contain:layout_paint]">
        {emptyMessage}
      </div>
    );
  }

  if (packets.length > VIRTUALIZE_ABOVE) {
    return (
      <VList ref={virtualListRef} data={sortedPackets} className="px-4">
        {(packet) => (
          <div key={getRawPacketObservationKey(packet)} className="py-1">
            <PacketCard
              packet={packet}
              decoderOptions={decoderOptions}
              onPacketClick={onPacketClick}
              selected={getRawPacketObservationKey(packet) === selectedKey}
            />
          </div>
        )}
      </VList>
    );
  }

  return (
    <div
      className="h-full overflow-y-auto p-4 flex flex-col gap-2 [contain:layout_paint]"
      ref={listRef}
    >
      {sortedPackets.map((packet) => (
        <PacketCard
          key={getRawPacketObservationKey(packet)}
          packet={packet}
          decoderOptions={decoderOptions}
          onPacketClick={onPacketClick}
          selected={getRawPacketObservationKey(packet) === selectedKey}
        />
      ))}
    </div>
  );
});
