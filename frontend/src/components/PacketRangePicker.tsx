import { useState } from 'react';

import { Button } from './ui/button';
import { LoadingIndicator } from './LoadingIndicator';
import type { PacketHistory, PacketRangeChoice } from '../hooks/usePacketHistory';

const RANGE_LABELS: Record<PacketRangeChoice, string> = {
  live: 'Live',
  '15m': 'Last 15 min',
  '1h': 'Last hour',
  '6h': 'Last 6 hours',
  '24h': 'Last 24 hours',
  custom: 'Custom range',
};

const DATE_INPUT_CLASS =
  'rounded border border-input bg-background px-1.5 py-0.5 text-[0.6875rem] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring';

function formatTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Unix seconds to the local "YYYY-MM-DDTHH:MM" a datetime-local input uses. */
function toInputValue(seconds: number): string {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function PacketRangeSelect({ history }: { history: PacketHistory }) {
  return (
    <select
      value={history.choice}
      onChange={(event) => history.select(event.target.value as PacketRangeChoice)}
      className="rounded-md border border-input bg-background px-2 py-1 text-sm font-normal"
      aria-label="Packet time range"
    >
      {Object.entries(RANGE_LABELS).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

function CustomRange({ history }: { history: PacketHistory }) {
  const [from, setFrom] = useState(() => toInputValue(history.state?.since ?? 0));
  const [to, setTo] = useState(() => toInputValue(history.state?.until ?? 0));
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        // Inputs have minute precision; include the whole final minute.
        history.load(new Date(from).getTime() / 1000, new Date(to).getTime() / 1000 + 59);
      }}
    >
      <label className="flex items-center gap-1">
        From
        <input
          type="datetime-local"
          required
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          className={DATE_INPUT_CLASS}
        />
      </label>
      <label className="flex items-center gap-1">
        To
        <input
          type="datetime-local"
          required
          value={to}
          onChange={(event) => setTo(event.target.value)}
          className={DATE_INPUT_CLASS}
        />
      </label>
      <Button type="submit" variant="outline" size="sm">
        Load range
      </Button>
    </form>
  );
}

/** Custom inputs and load status for the selected range. Renders nothing in Live. */
export function PacketRangeDetails({ history, note }: { history: PacketHistory; note: string }) {
  const { choice, state, load } = history;
  if (!state) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-normal text-muted-foreground">
      {choice === 'custom' && <CustomRange history={history} />}
      {state.status === 'loading' && <LoadingIndicator label="Loading stored packets..." />}
      {state.status === 'error' && (
        <>
          <span className="text-destructive" role="alert">
            Could not load stored packets. {state.error}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => load(state.since, state.until)}
          >
            Retry
          </Button>
        </>
      )}
      {state.status === 'ready' && (
        <span role="status">
          {state.truncated ? (
            <span className="text-warning">
              Only the newest {state.packets.length.toLocaleString()} packets are loaded, back to{' '}
              {formatTime(state.packets[0].timestamp)}. Choose a shorter or earlier range to see
              older ones.{' '}
            </span>
          ) : (
            <>
              {state.packets.length.toLocaleString()} stored packets from {formatTime(state.since)}{' '}
              to {formatTime(state.until)}.{' '}
            </>
          )}
          {note}
        </span>
      )}
    </div>
  );
}
