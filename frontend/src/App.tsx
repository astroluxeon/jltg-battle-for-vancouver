import {useCallback, useEffect, useState} from 'react'
import {io} from 'socket.io-client';
import type {GameUpdate} from '../../shared/types';
import {SERVER_URL} from './config';
import './App.css'
import Map from './Map';
import Challenges from './Challenges';
import Index from './Index';
import {forgetGame} from './game-session';

function App() {
  const [gameId, setGameId] = useState<string | null>(null);
  const [game, setGame] = useState<GameUpdate | null>(null);
  const [activeTab, setActiveTab] = useState<'map' | 'challenges'>('map');
  const API_BASE_URL = `${SERVER_URL}/api/games/${encodeURIComponent(gameId ?? '')}`;

  const selectGame = useCallback((id: string) => {
    setActiveTab('map');
    setGameId(id);
  }, []);

  useEffect(() => {
    if (!gameId) return;
    const socket = io(SERVER_URL, {auth: {gameId}});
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
        <div style={{
          display: 'flex',
          backgroundColor: '#e2e8f0',
          padding: '6px',
          borderRadius: '9999px',
          boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.05)'
        }}>
          <button
            onClick={() => setActiveTab('map')}
            style={{
              flex: 1, padding: '12px 20px', borderRadius: '9999px', border: 'none',
              backgroundColor: activeTab === 'map' ? '#ffffff' : 'transparent',
              color: activeTab === 'map' ? '#0f172a' : '#64748b',
              fontWeight: 'bold', fontSize: '15px', cursor: 'pointer',
              boxShadow: activeTab === 'map' ? '0 2px 8px rgba(0,0,0,0.1)' : 'none',
              transition: 'all 0.2s ease-in-out'
            }}
          >
            Map
          </button>
          <button
            onClick={() => setActiveTab('challenges')}
            style={{
              flex: 1, padding: '12px 20px', borderRadius: '9999px', border: 'none',
              backgroundColor: activeTab === 'challenges' ? '#ffffff' : 'transparent',
              color: activeTab === 'challenges' ? '#0f172a' : '#64748b',
              fontWeight: 'bold', fontSize: '15px', cursor: 'pointer',
              boxShadow: activeTab === 'challenges' ? '0 2px 8px rgba(0,0,0,0.1)' : 'none',
              transition: 'all 0.2s ease-in-out'
            }}
          >
            Challenges
          </button>
        </div>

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
        {activeTab === 'map' && <Map key={gameId} gameId={gameId} regions={game?.regions ?? []} />}
        {activeTab === 'challenges' && <Challenges key={gameId} gameId={gameId} game={game} />}
      </div>
      <br />
    </div>
  );
}

export default App;
