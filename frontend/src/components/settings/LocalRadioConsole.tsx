import { useState } from 'react';
import { api } from '../../api';
import { ConsolePane } from '../repeater/RepeaterConsolePane';

type ConsoleEntry = { command: string; response: string; timestamp: number; outgoing: boolean };

/** CLI console for the connected radio. History can hold secrets, so it stays in memory only. */
export function LocalRadioConsole({
  supported,
  onRefreshConfig,
}: {
  supported: boolean;
  onRefreshConfig: () => Promise<void>;
}) {
  const [history, setHistory] = useState<ConsoleEntry[]>([]);
  const [loading, setLoading] = useState(false);

  if (!supported) {
    return (
      <p className="text-xs text-muted-foreground">
        A CLI console for this radio is available with companion firmware 1.18 or newer.
      </p>
    );
  }

  const add = (command: string, response: string, outgoing: boolean) =>
    setHistory((prev) => [...prev, { command, response, timestamp: Date.now(), outgoing }]);

  const handleSend = async (command: string) => {
    setLoading(true);
    add(command, command, true);
    try {
      const { response } = await api.sendRadioCommand(command);
      add(command, response, false);
      // Only after a "set": refreshing the config discards unsaved edits in the form above.
      if (/^ *(..\|)?set /.test(command)) await onRefreshConfig();
    } catch (err) {
      add(command, `(error) ${err instanceof Error ? err.message : 'Unknown error'}`, false);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-2">
      <ConsolePane
        history={history}
        loading={loading}
        onSend={handleSend}
        docsUrl="https://docs.meshcore.io/companion_cli/"
      />
      <p className="text-xs text-muted-foreground">
        Commands run on this radio and are not sent over the mesh. Some settings need a{' '}
        <code>reboot</code> to apply. After <code>poweroff</code>, you may need to turn the radio on
        by hand.
      </p>
    </div>
  );
}
