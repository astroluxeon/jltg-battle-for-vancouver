import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {test} from 'node:test';
import {io as createClient, type Socket} from 'socket.io-client';
import type {GameUpdate} from '../../shared/game-events';
import {createGameApi} from '../game-api';
import {gameSnapshot} from '../game-store';
import {createLiveServer, livePath} from '../live-server';
import type {QueuedMove} from '../moves';
import {processMoves} from '../queues';
import {memoryStorage} from './memory-storage';

const url = 'https://example.test/api/game';

function nextUpdate(socket: Socket) {
  return new Promise<GameUpdate>(resolve => {
    socket.once('gameUpdate', resolve);
  });
}

function postMove(id: string, moveId: string, move: unknown, secret?: string) {
  const headers = new Headers({'Content-Type': 'application/json'});
  if (secret) headers.set('Reset-Key', secret);
  return new Request(`${url}?gameId=${id}`, {method: 'POST', headers, body: JSON.stringify({moveId, move})});
}

test('the hosted API creates, reloads, and validates actions before writing to the queue', async () => {
  const storage = memoryStorage();
  const commands: QueuedMove[] = [];
  const api = createGameApi(storage, async command => { commands.push(command); }, () => 'testing-secret');
  const create = await api(new Request(url, {method: 'POST'}));
  assert.equal(create.status, 201);
  const {id} = await create.json();
  assert.equal((await api(new Request(`${url}?gameId=${id.toLowerCase()}`))).status, 200);
  assert.equal((await api(new Request(`${url}?gameId=ZZZZZZ`))).status, 404);
  assert.equal((await api(postMove(id, randomUUID(), {type: 'reset'}))).status, 403);
  assert.equal((await api(postMove(id, 'bad-action-id', {type: 'undo'}))).status, 400);
  assert.equal((await api(postMove(id, randomUUID(), {type: 'claimRegion', id: 'fairview', team: 'INVALID'}))).status, 400);
  assert.equal(commands.length, 0);

  const moveId = randomUUID();
  const accepted = await api(postMove(id, moveId, {type: 'reset'}, 'testing-secret'));
  assert.equal(accepted.status, 202);
  assert.deepEqual(commands, [{gameId: id, moveId, move: {type: 'reset'}}]);
  const process = processMoves(storage, async () => {});
  await process(commands[0]!);
  const result = await api(new Request(`${url}?gameId=${id}&moveId=${moveId}`));
  assert.deepEqual((await result.json()).receipt, {id: moveId});
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
});

test('a failed publish can retry the saved action without applying it twice', async () => {
  const storage = memoryStorage();
  const api = createGameApi(storage, async () => {});
  const {id} = await (await api(new Request(url, {method: 'POST'}))).json();
  let published: GameUpdate | undefined;
  let calls = 0;
  const process = processMoves(storage, async (_id, _moveId, update) => {
    if (++calls === 1) throw new Error('Queue unavailable');
    published = update;
  });
  const command: QueuedMove = {gameId: id, moveId: randomUUID(), move: {type: 'startBattle'}};
  await assert.rejects(process(command), /Queue unavailable/);
  await process(command);
  assert.equal(published?.snapshot.revision, 1);
  assert.equal(published?.receipt?.id, command.moveId);
  assert.equal((await storage.read(id))?.record.save.undoStack.length, 1);
});

test('clients on separate websocket servers receive a committed move and resync on reconnect', {timeout: 8000}, async t => {
  const storage = memoryStorage();
  const api = createGameApi(storage, async () => {});
  const {id} = await (await api(new Request(url, {method: 'POST'}))).json();
  const updates: GameUpdate[] = [];
  const cursors = new Map<string, number>();
  const clients: Socket[] = [];
  const stop: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const socket of clients) socket.disconnect();
    await Promise.all(stop.map(close => close()));
  });

  const start = async () => {
    const {server, io} = createLiveServer(async gameId => {
      const saved = await storage.read(gameId);
      return saved && gameSnapshot(saved.record);
    }, async (_gameId, group, receive) => {
      const cursor = cursors.get(group) ?? 0;
      updates.slice(cursor).forEach(receive);
      cursors.set(group, updates.length);
    }, 10);
    server.listen(0, '127.0.0.1');
    stop.push(async () => { await io.close(); });
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    return `http://127.0.0.1:${address.port}`;
  };
  const connect = async (address: string) => {
    const socket = createClient(address, {
      path: livePath, auth: {gameId: id}, autoConnect: false, transports: ['websocket'],
    });
    clients.push(socket);
    const first = nextUpdate(socket);
    socket.connect();
    return {socket, update: await first};
  };
  const [firstAddress, secondAddress] = await Promise.all([start(), start()]);
  const [first, second] = await Promise.all([connect(firstAddress), connect(secondAddress)]);
  assert.equal(first.update.snapshot.revision, 0);
  assert.equal(second.update.snapshot.revision, 0);
  const next = [nextUpdate(first.socket), nextUpdate(second.socket)];
  const process = processMoves(storage, async (_id, _moveId, update) => { updates.push(update); });
  await process({gameId: id, moveId: randomUUID(), move: {type: 'claimRegion', id: 'fairview', team: 'BLUE'}});
  for (const update of await Promise.all(next)) {
    assert.equal(update.snapshot.regions.find(region => region.id === 'fairview')?.team, 'BLUE');
  }

  first.socket.disconnect();
  const rejoined = await connect(firstAddress);
  assert.equal(rejoined.update.snapshot.revision, 1);
});
