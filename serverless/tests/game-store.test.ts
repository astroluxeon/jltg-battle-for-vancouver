import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createGame, saveMove} from '../game-store';
import {importSaves} from '../import-saves';
import {memoryStorage} from './memory-storage';

test('creates isolated games and retries a collision without overwriting a save', async () => {
  const storage = memoryStorage();
  const first = await createGame(storage, () => 'OI7K4X');
  const next = ['OI7K4X', 'A23456'];
  const second = await createGame(storage, () => next.shift()!);

  assert.equal(first.snapshot.challenges.filter(card => card.status === 'ACTIVE').length, 6);
  assert.equal(second.id, 'A23456');
  await saveMove(storage, first.id, randomUUID(), {type: 'claimRegion', id: 'fraserview', team: 'RED'});
  assert.equal((await storage.read(first.id))?.record.save.data.regions.fraserview?.team, 'RED');
  assert.equal((await storage.read(second.id))?.record.save.data.regions.fraserview?.team, 'NONE');
});

test('concurrent moves retry a conditional write and repeated deliveries switch state only once', async () => {
  const storage = memoryStorage();
  const {id} = await createGame(storage);
  const firstMove = randomUUID();
  const secondMove = randomUUID();
  const [first, second] = await Promise.all([
    saveMove(storage, id, firstMove, {type: 'claimRegion', id: 'fraserview', team: 'RED'}),
    saveMove(storage, id, secondMove, {type: 'claimRegion', id: 'fairview', team: 'BLUE'}),
  ]);

  assert.deepEqual([first?.snapshot.revision, second?.snapshot.revision].sort(), [1, 2]);
  const replay = await saveMove(storage, id, firstMove, {type: 'claimRegion', id: 'fraserview', team: 'BLUE'});
  assert.equal(replay?.snapshot.revision, 2);
  assert.equal(replay?.snapshot.regions.find(region => region.id === 'fraserview')?.team, 'RED');
  assert.equal(replay?.snapshot.regions.find(region => region.id === 'fairview')?.team, 'BLUE');
});

test('undo history and rejected actions are stored alongside the game snapshot', async () => {
  const storage = memoryStorage();
  const {id} = await createGame(storage);
  const start = randomUUID();
  const undo = randomUUID();
  await saveMove(storage, id, start, {type: 'startBattle'});
  assert.equal((await storage.read(id))?.record.save.undoStack.length, 1);
  await saveMove(storage, id, undo, {type: 'undo'});
  assert.equal((await storage.read(id))?.record.save.undoStack.length, 0);
  const rejected = await saveMove(storage, id, randomUUID(), {type: 'undo'});
  assert.equal(rejected?.receipt?.error, 'There is no action to undo.');
  assert.deepEqual((await storage.read(id))?.record.receipts[rejected!.receipt!.id]?.receipt, rejected?.receipt);
});

test('imports existing game IDs and undo history without replacing a cloud save', async () => {
  const local = memoryStorage();
  const cloud = memoryStorage();
  const {id} = await createGame(local, () => 'OI7K4X');
  await saveMove(local, id, randomUUID(), {type: 'startBattle'});
  const source = (await local.read(id))!.record.save;
  assert.deepEqual(await importSaves(cloud, {oi7k4x: source}), {imported: [id], skipped: []});
  assert.deepEqual((await cloud.read(id))?.record.save, source);
  await saveMove(cloud, id, randomUUID(), {type: 'undo'});
  assert.deepEqual(await importSaves(cloud, {OI7K4X: source}), {imported: [], skipped: [id]});
  assert.equal((await cloud.read(id))?.record.save.undoStack.length, 0);
});
