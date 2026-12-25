import {useEffect, useState} from 'react';
import type {GameLogEntry} from '../../shared/types';
import './GameLog.css';

const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Vancouver',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});

export default function GameLog({url, logSize}: {url: string; logSize: number}) {
  const [entries, setEntries] = useState<GameLogEntry[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, {signal: controller.signal, cache: 'no-store'})
      .then(response => {
        if (!response.ok) throw new Error('Unable to load game log.');
        return response.json();
      })
      .then((log: GameLogEntry[]) => {
        if (controller.signal.aborted) return;
        setEntries(log.toReversed());
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [url, logSize]);

  return (
    <section className="game-log" aria-label="Game Log">
      {error && <p role="alert">Unable to load the game log. Reopen it to try again.</p>}
      {!error && !entries && <p role="status">Loading game log…</p>}
      {!error && entries?.length === 0 && <p className="empty-state">No Actions</p>}
      {entries && entries.length > 0 && (
        <table>
          <thead>
            <tr><th scope="col">Time</th><th scope="col">Action</th></tr>
          </thead>
          <tbody>
            {entries.map((entry, index) => (
              <tr key={entries.length - index}>
                <td><time dateTime={entry.timestamp}>{clock.format(new Date(entry.timestamp))}</time></td>
                <td>{entry.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
