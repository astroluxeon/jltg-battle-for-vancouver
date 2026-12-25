import {useCallback, useEffect, useState} from 'react'
import {io} from 'socket.io-client';
import type {GameUpdate} from '../../shared/types';
import {SERVER_URL} from './server-url';
import './App.css'
import Map from './Map';
import Challenges from './Challenges';
import GameLog from './GameLog';
import Index from './Index';
import {forgetGame} from './game-session';

function App() {
  const [gameId, setGameId] = useState<string | null>(null);
  const [game, setGame] = useState<GameUpdate | null>(null);
  const [activeTab, setActiveTab] = useState<'Map' | 'Challenges' | 'Log'>('Map');
  const API_BASE_URL = `${SERVER_URL}/api/games/${encodeURIComponent(gameId ?? '')}`;

  const selectGame = useCallback((id: string) => {
    setActiveTab('Map');
    setGameId(id);
  }, []);

  useEffect(() => {
    if (!gameId) return;
    const socket = io(SERVER_URL || window.location.origin, {auth: {gameId}});
    socket.on('gameStateUpdate', setGame);
    return () => {
      socket.disconnect();
    };
  }, [gameId]);

  const handleReset = () => {
    const keyword = window.prompt("To reset the game, enter \"bloodorange\" below:");

    if (keyword !== null) {
      fetch(`${API_BASE_URL}/reset`, {
        method: 'POST',
        headers: {
          'Reset-Key': keyword
        }
      }).then(response => {
        if (response.ok) {
          alert("Game successfully reset.");
        } else {
          alert("Incorrect keyword.");
        }
      }).catch(error => {
        console.error("Error connecting to server: ", error);
      });
    }
  };

  const handleHistory = async (command: 'Undo' | 'Redo') => {
    const operation = command.toLowerCase();
    const url = `${API_BASE_URL}/${operation}`;
    try {
      const history = await fetch(url, {cache: 'no-store'});
      if (!history.ok) throw new Error('Unable to check history.');
      const next = await history.json();
      if (!next?.action) return;
      const action = next.action.charAt(0).toUpperCase() + next.action.slice(1);
      if (!window.confirm(`${command} this action?\n\n${action}`)) return;
      const response = await fetch(url, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({actionId: next.id})
      });
      if (!response.ok) throw new Error('Unable to update history.');
      if (response.status === 204) alert(`This action is no longer available to ${operation}.`);
    } catch {
      alert(`Unable to ${operation}. Please try again.`);
    }
  };

  if (!gameId) {
    return <Index onSelect={selectGame} />;
  }

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#f1f5f9',
      fontFamily: '"Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center'
    }}>
      <div style={{ width: '100%', maxWidth: '800px', padding: '24px 20px 12px 20px', boxSizing: 'border-box' }}>
        <h1 style={{
          margin: '0 0 4px 0',
          textAlign: 'center',
          fontSize: '36px',
          fontWeight: '900',
          color: '#0f172a',
          lineHeight: '1.2'
        }}>
          Jet Lag: The Game – Battle for Vancouver
        </h1>
        <h3 style={{
          margin: 0,
          textAlign: 'center',
          fontSize: '16px',
          fontWeight: '600',
          color: '#64748b'
        }}>
          Fruit Market Edition •{' '}
          <a
            href="https://github.com/astroluxeon/jltg-battle-for-vancouver/"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: '#f97316', textDecoration: 'none' }}
          >
            By Astroluxeon
          </a>
        </h3>
      </div>

      <div style={{ width: '100%', maxWidth: '1000px', padding: '0 20px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '20px' }}>
        <div className="current-game">
          <p className="current-game-id">Game ID: <strong>{gameId}</strong></p>
          <button onClick={() => {
            forgetGame(gameId);
            setGame(null);
            setGameId(null);
          }}>Switch Game</button>
        </div>
        <nav className="game-tabs" aria-label="Game views">
          {(['Map', 'Challenges', 'Log'] as const).map(tab => (
            <button key={tab} aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}>
              {tab}
            </button>
          ))}
        </nav>

        <div className="game-actions">
          <button
            onClick={() => window.open('https://docs.google.com/document/d/1uHxpWV_sGMHQ17T4hG_Qxm5JjJ_uNXeDSoafO_Ndc8Q/edit?usp=sharing', '_blank', 'noopener,noreferrer')}
          >
            <span aria-hidden="true">📄 </span>Rules
          </button>
          <button onClick={() => handleHistory('Undo')} disabled={!game?.canUndo}><span aria-hidden="true">↩️ </span>Undo</button>
          <button onClick={() => handleHistory('Redo')} disabled={!game?.canRedo}><span aria-hidden="true">↪️ </span>Redo</button>
          <button className="game-reset" onClick={handleReset}><span aria-hidden="true">⚠️ </span>Reset Game</button>
        </div>
      </div>

      <div style={{ width: '95%', maxWidth: '1000px', boxSizing: 'border-box', flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
        {activeTab === 'Map' && <Map key={gameId} gameId={gameId} regions={game?.regions ?? []} />}
        {activeTab === 'Challenges' && <Challenges key={gameId} gameId={gameId} game={game} />}
        {activeTab === 'Log' && game && (
          <GameLog key={String(game.challengesHidden)} url={`${API_BASE_URL}/log`} logSize={game.logSize} />
        )}
      </div>
      <br />
    </div>
  );
}

export default App;
