import {io, type Socket} from 'socket.io-client';
import type {GameSnapshot, GameUpdate, Move} from '../../shared/game-events';

const localServer = (import.meta.env.VITE_SERVER_URL ?? (import.meta.env.DEV ? 'http://localhost:8080' : '')).replace(/\/$/, '');
const rolloverMs = 270_000;

export interface GameSelection {
  id: string;
  snapshot?: GameSnapshot;
}

function localUrl(id?: string) {
  return localServer + '/api/games' + (id ? '/' + encodeURIComponent(id) : '');
}

function hostedUrl(id?: string, moveId?: string) {
  const query = new URLSearchParams();
  if (id) query.set('gameId', id);
  if (moveId) query.set('moveId', moveId);
  return '/api/game' + (id ? '?' + query : '');
}

async function readResult<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw new Error(body?.error ?? (response.status === 403 ? 'Incorrect organizer reset key.' : 'Unable to reach the game server.'));
  }
  return response.json();
}

export async function enterGame(id?: string): Promise<GameSelection> {
  if (!id) {
    return readResult(await fetch(localServer ? localUrl() : hostedUrl(), {method: 'POST', signal: AbortSignal.timeout(10000)}));
  }
  const result = await readGame(id);
  return {id, snapshot: result.snapshot};
}

export async function readGame(id: string, moveId?: string): Promise<GameUpdate> {
  const options = {cache: 'no-store' as const, signal: AbortSignal.timeout(5000)};
  if (!localServer) return readResult(await fetch(hostedUrl(id, moveId), options));
  const snapshot = await readResult<Omit<GameSnapshot, 'revision'>>(await fetch(localUrl(id) + '/data', options));
  return {snapshot: {...snapshot, revision: 0}};
}

function localMovePath(move: Move) {
  switch (move.type) {
    case 'undo': return '/undo';
    case 'reset': return '/reset';
    case 'startBattle': return '/battles/new';
    case 'completeChallenge': return `/challenges/${move.id}?team=${move.team}`;
    case 'completeBattle': return `/battles/${move.id}?team=${move.team}`;
    case 'claimRegion': return `/regions/${encodeURIComponent(move.id)}/claim?team=${move.team}`;
    case 'lockRegion': return `/regions/${encodeURIComponent(move.id)}/lock?lock=${move.lock}`;
  }
}

export async function sendMove(id: string, moveId: string, move: Move, resetKey?: string, signal?: AbortSignal) {
  const headers = new Headers();
  if (resetKey !== undefined) headers.set('Reset-Key', resetKey);
  if (localServer) {
    const response = await fetch(localUrl(id) + localMovePath(move), {method: 'POST', headers, signal});
    if (!response.ok) await readResult(response);
    return {queued: false};
  }

  headers.set('Content-Type', 'application/json');
  const response = await fetch(hostedUrl(id), {method: 'POST', headers, body: JSON.stringify({moveId, move}), signal});
  await readResult(response);
  return {queued: true};
}

export function subscribeToGame(
  gameId: string,
  onUpdate: (update: GameUpdate) => void,
  onConnection: (connected: boolean) => void,
) {
  let current: Socket;
  let replacement: Socket | undefined;
  let renewal: ReturnType<typeof setTimeout> | undefined;
  let latestRevision = -1;
  let closed = false;

  const openSocket = () => {
    const options = {auth: {gameId}, forceNew: true, autoConnect: false};
    const socket = localServer ? io(localServer, options)
      : io({...options, path: '/api/live/socket.io', transports: ['websocket']});
    let handshakeReceived = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const receive = (update: GameUpdate) => {
      if (closed || (socket !== current && socket !== replacement)) return;
      onUpdate(update);
      if (update.snapshot.revision < latestRevision) return;
      latestRevision = update.snapshot.revision;
      if (socket === replacement) {
        const previous = current;
        current = socket;
        replacement = undefined;
        previous.disconnect();
        scheduleRenewal();
      }
      onConnection(true);
      if (!handshakeReceived) {
        handshakeReceived = true;
        scheduleRenewal();
      }
    };

    const scheduleRenewal = () => {
      if (localServer || current !== socket) return;
      clearTimeout(renewal);
      renewal = setTimeout(() => {
        if (closed || replacement) return;
        replacement = openSocket();
        replacement.connect();
      }, rolloverMs);
    };

    const connectionLost = () => {
      handshakeReceived = false;
      if (closed || socket !== current) return;
      clearTimeout(renewal);
      onConnection(false);
    };

    socket.on('disconnect', connectionLost);
    socket.on('connect_error', () => {
      connectionLost();
      if (!socket.active && !closed && (socket === current || socket === replacement)) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          if (!closed && (socket === current || socket === replacement)) socket.connect();
        }, 2000);
      }
    });
    if (localServer) {
      socket.on('gameStateUpdate', (snapshot: Omit<GameSnapshot, 'revision'>) => {
        receive({snapshot: {...snapshot, revision: 0}});
      });
    } else {
      socket.on('gameUpdate', receive);
      socket.on('liveUnavailable', () => {
        if (!closed && socket === current) onConnection(false);
      });
    }
    return socket;
  };

  current = openSocket();
  current.connect();
  return () => {
    closed = true;
    clearTimeout(renewal);
    current.disconnect();
    replacement?.disconnect();
  };
}
