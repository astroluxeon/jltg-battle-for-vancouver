import {useEffect, useState} from 'react';
import type {SubmitEvent} from 'react';
import {SERVER_URL} from './server-url';
import {normalizeGameId} from '../../shared/game-id';
import {forgetGame, getRememberedGameId, rememberGame} from './game-session';

const gamesUrl = `${SERVER_URL}/api/games`;
const gameNotFound = 'Game not found. Check the game ID and try again.';

async function requestGame(id: string, createNew: boolean, signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(createNew ? gamesUrl : `${gamesUrl}/${encodeURIComponent(id)}/data`, {
    method: createNew ? 'POST' : 'GET',
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Unable to load the game. Please try again.');
  const result = await response.json();
  return createNew ? result.id : id;
}

export default function Index({onSelect}: {onSelect: (id: string) => void}) {
  const [rememberedId] = useState(getRememberedGameId);
  const [gameId, setGameId] = useState(rememberedId ?? '');
  const [loading, setLoading] = useState(rememberedId !== null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (rememberedId === null) return;
    const controller = new AbortController();

    void requestGame(rememberedId, false, controller.signal)
      .then(id => {
        if (controller.signal.aborted) return;
        if (id) {
          onSelect(id);
        } else {
          forgetGame(rememberedId);
          setGameId('');
          setError(gameNotFound);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError('Unable to rejoin. Select Load Game to try again.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [rememberedId, onSelect]);

  const loadGame = async (createNew: boolean) => {
    setLoading(true);
    setError('');
    try {
      const id = await requestGame(normalizeGameId(gameId), createNew);
      if (id === null) throw new Error(gameNotFound);
      rememberGame(id);
      onSelect(id);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to connect to the server.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (gameId.trim()) void loadGame(false);
  };

  return (
    <main className="game-selection">
      <section className="game-selection-card" aria-labelledby="game-selection-title">
        <h1 id="game-selection-title">Battle for Vancouver</h1>
        <p>Create a new game or enter a game ID to continue playing.</p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="game-id">Game ID</label>
          <input
            id="game-id"
            value={gameId}
            onChange={event => setGameId(event.target.value.toUpperCase())}
            placeholder="GAMEID"
            autoCapitalize="characters"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            minLength={6}
            maxLength={6}
            pattern="[A-Za-z2-9]{6}"
            aria-describedby="game-id-hint"
            required
            disabled={loading}
          />
          <button className="game-primary-button" disabled={loading || gameId.trim().length !== 6}>
            {loading ? 'Loading…' : 'Load Game'}
          </button>
        </form>
        <div className="game-selection-divider">or</div>
        <button className="game-default-button" disabled={loading} onClick={() => void loadGame(true)}>
          Create Game
        </button>
        {error && <p className="game-selection-error" role="alert">{error}</p>}
      </section>
    </main>
  );
}
