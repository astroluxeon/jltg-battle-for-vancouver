import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {Server} from 'socket.io';
import type {GameSnapshot, GameUpdate} from '../shared/game-events';
import {parseGameId} from './moves';

export const livePath = '/api/live/socket.io';

interface Room {
  group: string;
  latest: GameSnapshot;
  timer?: ReturnType<typeof setTimeout>;
  needsResync?: boolean;
}

type Receive = (id: string, group: string, onUpdate: (update: GameUpdate) => void) => Promise<void>;

export function createLiveServer(
  loadSnapshot: (id: string) => Promise<GameSnapshot | undefined>,
  receive: Receive,
  pollInterval = 1000,
) {
  const server = createServer((_request, response) => {
    response.writeHead(404).end();
  });
  const io = new Server(server, {path: livePath, transports: ['websocket']});
  const rooms = new Map<string, Room>();

  async function poll(id: string, room: Room) {
    if (rooms.get(id) !== room) return;
    let nextDelay = pollInterval;
    try {
      await receive(id, room.group, update => {
        if (rooms.get(id) !== room) return;
        if (update.snapshot.revision >= room.latest.revision) room.latest = update.snapshot;
        io.to(id).emit('gameUpdate', {snapshot: room.latest, receipt: update.receipt});
      });
      if (room.needsResync && rooms.get(id) === room) {
        const snapshot = await loadSnapshot(id);
        if (snapshot && snapshot.revision >= room.latest.revision) room.latest = snapshot;
        if (rooms.get(id) === room) io.to(id).emit('gameUpdate', {snapshot: room.latest});
        room.needsResync = false;
      }
    } catch (error) {
      if (!room.needsResync) {
        console.error('Unable to receive game updates:', error);
        if (rooms.get(id) === room) io.to(id).emit('liveUnavailable');
      }
      room.needsResync = true;
      nextDelay = Math.max(3000, pollInterval);
    }
    if (rooms.get(id) === room) {
      room.timer = setTimeout(() => void poll(id, room), nextDelay);
    }
  }

  io.use(async (socket, next) => {
    try {
      const id = parseGameId(socket.handshake.auth.gameId);
      const initial = id && await loadSnapshot(id);
      if (!id || !initial) return next(new Error('Game not found.'));
      socket.data.gameId = id;
      socket.data.initial = initial;
      next();
    } catch (error) {
      console.error('Unable to open a game connection:', error);
      next(new Error('Unable to load the game.'));
    }
  });

  io.on('connection', socket => {
    const id: string = socket.data.gameId;
    const initial: GameSnapshot = socket.data.initial;
    void socket.join(id);
    const existing = rooms.get(id);
    if (existing) {
      if (initial.revision > existing.latest.revision) existing.latest = initial;
      socket.emit('gameUpdate', {snapshot: existing.latest});
    } else {
      const room = {group: randomUUID(), latest: initial};
      rooms.set(id, room);
      socket.emit('gameUpdate', {snapshot: initial});
      void poll(id, room);
    }
    socket.on('disconnect', () => {
      if (io.sockets.adapter.rooms.has(id)) return;
      const room = rooms.get(id);
      clearTimeout(room?.timer);
      rooms.delete(id);
    });
  });
  return {server, io};
}
