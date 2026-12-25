import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {GameStore} from '../src/game-store';
import {createGameServer} from '../src/server';
import {GAME_ID_ALPHABET, generateGameId} from '../src/game-id';

async function fixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bfv-games-'));
  const dataFile = path.join(directory, 'game-data.json');
  const defaultFile = path.resolve('game-default.json');
  const store = new GameStore(dataFile, defaultFile);
  return {directory, dataFile, defaultFile, store};
}

test('generates six-character IDs with O and I allowed and 0 and 1 excluded', () => {
  assert.ok(GAME_ID_ALPHABET.includes('O'));
  assert.ok(GAME_ID_ALPHABET.includes('I'));
  assert.ok(!GAME_ID_ALPHABET.includes('0'));
  assert.ok(!GAME_ID_ALPHABET.includes('1'));
  for (let i = 0; i < 100; i++) assert.match(generateGameId(), /^[A-Z2-9]{6}$/);
});

test('migrates an existing save and undo history without changing either', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const data = JSON.parse(await fs.readFile(defaultFile, 'utf-8'));
  data.regions.fraserview.team = 'RED';
  const saved = {data, undoStack: [{challenges: data.challenges, battles: data.battles}]};
  await fs.writeFile(dataFile, JSON.stringify(saved));
  await store.loadGame('MISSING');
  const migrated = JSON.parse(await fs.readFile(dataFile, 'utf-8'));
  const ids = Object.keys(migrated);
  assert.equal(ids.length, 1);
  assert.match(ids[0]!, /^[A-Z2-9]{6}$/);
  assert.deepEqual(migrated[ids[0]!], saved);
  assert.equal((await store.loadGame(ids[0]!))!.getRegions().find(r => r.id === 'fraserview')!.team, 'RED');
});

test('keeps concurrent saves, undo history, reloads and resets isolated across restarts', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  await assert.rejects(fs.readFile(dataFile), {code: 'ENOENT'});
  const ids = await Promise.all([store.createGame(), store.createGame()]);
  assert.notEqual(ids[0], ids[1]);
  for (const id of ids) assert.match(id!, /^[A-Z2-9]{6}$/);
  const first = store.getGame(ids[0]!)!;
  const second = store.getGame(ids[1]!)!;
  assert.equal(first.getChallenges().filter(c => c.status === 'ACTIVE').length, 6);
  const before = structuredClone(first.getChallenges());
  const activeId = before.find(c => c.status === 'ACTIVE')!.id;
  await Promise.all([
    first.completeChallenge(activeId, 'RED'),
    first.claimRegion('fraserview', 'RED'),
    second.claimRegion('fraserview', 'BLUE'),
    second.startBattle()
  ]);
  const restarted = new GameStore(dataFile, defaultFile);
  assert.equal(restarted.getGame(ids[0]!), undefined);
  assert.equal(restarted.getGame(ids[1]!), undefined);
  const loaded = (await restarted.loadGame(ids[0]!))!;
  const other = (await restarted.loadGame(ids[1]!))!;
  assert.equal(loaded.getRegions().find(r => r.id === 'fraserview')!.team, 'RED');
  assert.equal(other.getRegions().find(r => r.id === 'fraserview')!.team, 'BLUE');
  assert.equal(loaded.getChallenges().find(c => c.id === activeId)!.team, 'RED');
  assert.equal(await loaded.undo(), true);
  assert.equal(loaded.getRegions().find(r => r.id === 'fraserview')!.team, 'NONE');
  assert.equal(loaded.getChallenges().find(c => c.id === activeId)!.team, 'RED');
  assert.equal(await loaded.undo(), true);
  assert.deepEqual(loaded.getChallenges(), before);
  const otherSaved = JSON.parse(await fs.readFile(dataFile, 'utf-8'))[ids[1]!];
  await loaded.initializeNewGame();
  const resetSave = JSON.parse(await fs.readFile(dataFile, 'utf-8'));
  assert.deepEqual(resetSave[ids[1]!], otherSaved);
  assert.equal(resetSave[ids[0]!].undoStack.length, 0);
  assert.equal(resetSave[ids[0]!].redoStack.length, 0);
  assert.deepEqual(resetSave[ids[0]!].gameLog, []);
  assert.equal(loaded.getRegions().find(r => r.id === 'fraserview')!.team, 'NONE');
  await loaded.claimRegion('fraserview', 'RED');
  await loaded.loadFromFile();
  assert.equal(loaded.getRegions().find(r => r.id === 'fraserview')!.team, 'RED');
});

test('does not replace unreadable or malformed saves with a default game', async t => {
  const {directory, dataFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  await fs.writeFile(dataFile, 'broken json');
  await assert.rejects(store.loadGame('OI7K4X'), SyntaxError);
  assert.equal(await fs.readFile(dataFile, 'utf-8'), 'broken json');
});

test('retries IDs already saved or reserved by another creation request', async t => {
  const {directory, dataFile, defaultFile} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const saved = {data: JSON.parse(await fs.readFile(defaultFile, 'utf-8')), undoStack: []};
  await fs.writeFile(dataFile, JSON.stringify({'OI7K4X': saved}));
  const candidates = ['OI7K4X', 'BR8K2Q', 'BR8K2Q', 'CA9L3P'];
  const store = new GameStore(dataFile, defaultFile, () => {
    const id = candidates.shift();
    assert.ok(id, 'Unexpected additional ID allocation');
    return id;
  });
  assert.deepEqual(await Promise.all([store.createGame(), store.createGame()]), ['BR8K2Q', 'CA9L3P']);
  assert.equal(store.getGame('OI7K4X'), undefined);
  await store.loadGame('OI7K4X');
  assert.equal(store.getGame('  oi7k4x  '), store.getGame('OI7K4X'));
  const games = JSON.parse(await fs.readFile(dataFile, 'utf-8'));
  assert.equal(Object.keys(games).length, 3);
  assert.deepEqual(games['OI7K4X'], saved);
});

test('server leaves saves unread until requested and loads only the supplied game ID', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  // Starting the server must succeed without trying to parse the save file.
  await fs.writeFile(dataFile, 'not valid JSON');
  const {server, io} = createGameServer(store);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => io.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const base = `${origin}/api`;
  const health = await fetch(`${origin}/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await health.text()).trim(), 'bfv-health-ok');
  assert.equal((await fetch(`${base}/data`)).status, 404);
  assert.equal(store.getGame('OI7K4X'), undefined);

  const saved = {data: JSON.parse(await fs.readFile(defaultFile, 'utf-8')), undoStack: []};
  saved.data.regions.fraserview.team = 'RED';
  const saves = {'OI7K4X': saved, 'BR8K2Q': structuredClone(saved)};
  const raw = JSON.stringify(saves);
  await fs.writeFile(dataFile, raw);
  const response = await fetch(`${base}/games/oi7k4x/data`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).regions.find((r: {id: string}) => r.id === 'fraserview').team, 'RED');
  assert.ok(store.getGame('OI7K4X'));
  assert.equal(store.getGame('BR8K2Q'), undefined);
  assert.equal((await fetch(`${base}/games/ABSENT/data`)).status, 404);
  assert.equal(await fs.readFile(dataFile, 'utf-8'), raw);
  const [first, second] = await Promise.all([store.loadGame('OI7K4X'), store.loadGame('oi7k4x')]);
  assert.equal(first, second);

  const create = await fetch(`${base}/games`, {method: 'POST'});
  assert.equal(create.status, 201);
  assert.equal(store.getGame('BR8K2Q'), undefined);
  const afterCreate = JSON.parse(await fs.readFile(dataFile, 'utf-8'));
  assert.equal(Object.keys(afterCreate).length, 3);
  assert.deepEqual(afterCreate['BR8K2Q'], saves['BR8K2Q']);
});

test('challenge visibility is scoped to a game and survives a restart', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const id = await store.createGame();
  const otherId = await store.createGame();
  const {server, io} = createGameServer(store);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => io.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/games`;
  const read = async (gameId: string, route = 'data') => (await fetch(`${base}/${gameId}/${route}`)).json();
  const toggle = () => fetch(`${base}/${id}/reset`, {method: 'POST', headers: {'Reset-Key': 'lime'}});
  assert.deepEqual(await read(id, 'undo'), {canUndo: false});
  await fetch(`${base}/${id}/battles/new`, {method: 'POST'});
  const previous = await read(id, 'undo');
  assert.equal(previous.canUndo, true);
  assert.ok(previous.action.includes(store.getGame(id)!.getBattles().find(b => b.status === 'ACTIVE')!.name));
  assert.deepEqual(await read(otherId, 'undo'), {canUndo: false});
  const before = await read(id);
  const other = await read(otherId);
  assert.ok(before.challenges.length && before.battles.length);

  assert.equal((await toggle()).status, 403);
  assert.deepEqual(await read(id), {
    regions: before.regions, challengesHidden: true, canUndo: true, canRedo: false, logSize: 1, challenges: [], battles: []
  });
  assert.equal((await read(id, 'log'))[0].action, 'Challenge action hidden');
  assert.equal((await read(id, 'undo')).action, 'Previous action');
  assert.deepEqual(await read(id, 'challenges'), []);
  assert.deepEqual(await read(id, 'battles'), []);
  assert.deepEqual(await read(otherId), other);
  const reloaded = await new GameStore(dataFile, defaultFile).loadGame(id);
  assert.deepEqual(reloaded?.getChallenges(), []);
  assert.deepEqual(reloaded?.getBattles(), []);
  assert.equal(await reloaded?.startBattle(), null);
  assert.equal((await fetch(`${base}/${id}/battles/new`, {method: 'POST'})).status, 409);

  assert.equal((await toggle()).status, 403);
  assert.deepEqual(await read(id), before);
  const undo = () => fetch(`${base}/${id}/undo`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({actionId: previous.id})
  });
  assert.equal((await undo()).status, 200);
  assert.deepEqual(await read(id, 'undo'), {canUndo: false});
  assert.equal((await undo()).status, 204);
  assert.ok(store.getGame(id)!.getBattles().every(battle => battle.status === 'INACTIVE'));
  const next = await read(id, 'redo');
  assert.equal((await read(id)).canRedo, true);
  assert.equal(await read(otherId, 'redo'), null);
  const redo = () => fetch(`${base}/${id}/redo`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({actionId: next.id})
  });
  assert.equal((await redo()).status, 200);
  assert.deepEqual(await read(id), {...before, logSize: 3});
  assert.equal((await redo()).status, 204);
  assert.equal((await undo()).status, 204);
  assert.deepEqual(await read(id), {...before, logSize: 3});
  const log = await read(id, 'log');
  assert.deepEqual(log.map((entry: {action: string}) => entry.action), [
    previous.action, `Undo ${previous.action}`, `Redo ${previous.action}`
  ]);
  assert.deepEqual(await read(otherId, 'log'), []);

  await fetch(`${base}/${id}/battles/new`, {method: 'POST'});
  await fetch(`${base}/${id}/undo`, {method: 'POST'});
  const withHistory = await read(id);
  assert.equal(withHistory.canUndo, true);
  assert.equal(withHistory.canRedo, true);
  assert.equal(withHistory.logSize, 5);
  await fetch(`${base}/${otherId}/regions/downtown/claim?team=BLUE`, {method: 'POST'});
  const otherLog = await read(otherId, 'log');
  assert.equal((await fetch(`${base}/${id}/reset`, {method: 'POST', headers: {'Reset-Key': 'lemon'}})).status, 403);
  assert.deepEqual(await read(id), {...withHistory, canUndo: false, canRedo: false, logSize: 0});
  assert.deepEqual(await read(id, 'log'), []);
  assert.deepEqual(await read(otherId, 'log'), otherLog);
  const cleared = await new GameStore(dataFile, defaultFile).loadGame(id);
  assert.equal(cleared?.getUndoAction(), null);
  assert.equal(cleared?.getRedoAction(), null);
  assert.deepEqual(cleared?.getGameLog(), []);
});

test('redo restores the exact cards, survives a restart and rejects stale confirmations', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const id = await store.createGame();
  const otherId = await store.createGame();
  const game = store.getGame(id)!;
  const challenge = game.getChallenges().find(c => c.status === 'ACTIVE')!;
  await game.completeChallenge(challenge.id, 'RED');
  assert.equal(game.getUndoAction()?.action, `${challenge.id}. ${challenge.name} completed by RED`);
  const cards = structuredClone(game.getChallenges());
  const battle = await game.startBattle();
  assert.ok(battle);
  await game.undo();
  const first = game.getRedoAction()!;
  assert.equal(first.action, `${battle.id}. ${battle.name} started`);
  await game.undo();
  const restarted = new GameStore(dataFile, defaultFile);
  const loaded = (await restarted.loadGame(id))!;
  assert.equal((await restarted.loadGame(otherId))!.getRedoAction(), null);
  assert.equal(await loaded.redo(first.id), false);
  assert.equal(await loaded.redo(), true);
  assert.deepEqual(loaded.getChallenges(), cards);
  assert.equal(await loaded.redo(first.id), true);
  assert.deepEqual(loaded.getBattles().find(b => b.status === 'ACTIVE'), battle);
  assert.equal(await loaded.redo(), false);
  await loaded.undo();
  await loaded.toggleChallengeVisibility();
  assert.equal(await loaded.redo(), false);
  await loaded.toggleChallengeVisibility();
  assert.equal(loaded.getRedoAction()?.action, first.action);
  assert.equal(await loaded.redo(first.id), false);
  await loaded.startBattle();
  assert.equal(loaded.getRedoAction(), null);
  await loaded.undo();
  await loaded.clearUndoStack();
  assert.equal(loaded.getRedoAction(), null);
  await loaded.startBattle();
  await loaded.undo();
  await loaded.initializeNewGame();
  assert.equal(loaded.getRedoAction(), null);
});

test('map changes share history with cards and restore the exact region after a restart', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const id = await store.createGame();
  const game = store.getGame(id)!;
  const region = (g: typeof game) => g.getRegions().find(r => r.id === 'fraserview')!;
  await game.claimRegion('fraserview', 'RED');
  const battle = await game.startBattle();
  await game.claimRegion('fraserview', 'BLUE');
  assert.equal(game.getUndoAction()?.action, 'Victoria-Fraserview claimed by BLUE');
  await game.lockRegion('fraserview', 'LOCK');
  assert.equal(game.getUndoAction()?.action, 'Victoria-Fraserview locked by BLUE');
  await game.lockRegion('fraserview', 'BATTLE');
  assert.equal(game.getUndoAction()?.action, 'Victoria-Fraserview battle locked by BLUE');
  await game.lockRegion('fraserview', 'NONE');
  assert.equal(game.getUndoAction()?.action, 'Victoria-Fraserview unlocked by BLUE');
  await game.claimRegion('fraserview', 'NONE');
  const loaded = (await new GameStore(dataFile, defaultFile).loadGame(id))!;
  assert.equal(loaded.getUndoAction()?.action, 'Victoria-Fraserview reset');
  for (const [team, lock] of [['BLUE', 'NONE'], ['BLUE', 'BATTLE'], ['BLUE', 'LOCK'], ['BLUE', 'NONE'], ['RED', 'NONE']]) {
    assert.equal(await loaded.undo(), true);
    assert.equal(region(loaded).team, team);
    assert.equal(region(loaded).lock, lock);
    assert.deepEqual(loaded.getBattles().find(b => b.status === 'ACTIVE'), battle);
  }
  assert.equal(await loaded.undo(), true);
  assert.equal(loaded.getBattles().some(b => b.status === 'ACTIVE'), false);
  assert.equal(region(loaded).team, 'RED');
  assert.equal(await loaded.undo(), true);
  assert.equal(region(loaded).team, 'NONE');
  const restored = (await new GameStore(dataFile, defaultFile).loadGame(id))!;
  for (let i = 0; i < 7; i++) assert.equal(await restored.redo(), true);
  assert.deepEqual(restored.getRegions(), game.getRegions());
  assert.deepEqual(restored.getBattles(), game.getBattles());
  assert.equal(await restored.redo(), false);
});

test('only effective changes count toward the 20-action limit and invalidate redo', async t => {
  const {directory, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = store.getGame(await store.createGame())!;
  await game.claimRegion('fraserview', 'RED');
  for (let i = 0; i < 20; i++) await game.lockRegion('fraserview', i % 2 ? 'NONE' : 'LOCK');
  for (let i = 0; i < 20; i++) assert.equal(await game.undo(), true);
  assert.equal(await game.undo(), false);
  assert.equal(game.getRegions().find(r => r.id === 'fraserview')!.team, 'RED');
  await game.toggleChallengeVisibility();
  assert.equal(await game.redo(), true);
  const next = game.getRedoAction();
  await game.claimRegion('fraserview', 'BLUE');
  await game.lockRegion('fraserview', 'LOCK');
  await game.lockRegion('missing', 'LOCK');
  assert.deepEqual(game.getRedoAction(), next);
  assert.equal(game.getLogSize(), 42);
  assert.equal(game.getGameLog()[0]?.action, 'Victoria-Fraserview claimed by RED');
  assert.equal(await game.redo(), true);
  await game.claimRegion('fraserview', 'RED');
  assert.ok(game.getRedoAction());
  await game.claimRegion('fraserview', 'BLUE');
  assert.equal(game.getRedoAction(), null);
  assert.equal(await game.undo(), true);
  assert.equal(await game.undo(), true);
  assert.equal(await game.undo(), true);
  assert.equal(await game.undo(), false);
});

test('console messages match the game log and replacements survive undo, redo and reload', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const id = await store.createGame();
  const game = store.getGame(id)!;
  const messages: string[] = [];
  t.mock.method(console, 'log', (action: string) => messages.push(action));
  const active = game.getChallenges().find(c => c.status === 'ACTIVE')!;
  const inactive = game.getChallenges().find(c => c.status === 'INACTIVE')!;
  await game.claimRegion('downtown', 'BLUE');
  const battle = await game.startBattle();
  assert.ok(battle);
  await game.completeBattle(battle.id, 'RED');
  await game.undo();
  await game.swapActiveChallenge(active.id, inactive.id);
  assert.equal(messages.pop(), `[${id}] Challenge ${active.id} replaced by ${inactive.id}`);
  const loaded = (await new GameStore(dataFile, defaultFile).loadGame(id))!;
  assert.equal(loaded.getUndoAction()?.action, `${battle.id}. ${battle.name} started`);
  assert.equal(loaded.getRedoAction()?.action, `${battle.id}. ${battle.name} won by RED`);
  assert.equal(await loaded.undo(), true);
  assert.equal(await loaded.redo(), true);
  assert.equal(await loaded.redo(), true);
  assert.equal(loaded.getChallenges().find(c => c.id === active.id)?.status, 'INACTIVE');
  assert.equal(loaded.getChallenges().find(c => c.id === inactive.id)?.status, 'ACTIVE');
  assert.deepEqual(messages, loaded.getGameLog().map(entry => entry.action));
  await loaded.toggleChallengeVisibility();
  assert.equal(messages.at(-1), `[${id}] Challenges hidden`);
  await loaded.undo();
  assert.equal(messages.at(-1), 'Challenge action hidden');
  await loaded.toggleChallengeVisibility();
  await loaded.clearUndoStack();
  await loaded.loadFromFile();
  await loaded.resetGame();
  assert.deepEqual(messages.slice(-4), [
    `[${id}] Challenges revealed`,
    `[${id}] Cleared undo, redo and website log`,
    `[${id}] Reloaded game from disk`,
    `[${id}] Game reset`
  ]);
  assert.deepEqual(loaded.getGameLog(), []);
});

test('older saves default missing histories in memory and persist them on the next write', async t => {
  const {directory, dataFile, defaultFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const data = JSON.parse(await fs.readFile(defaultFile, 'utf-8'));
  const raw = JSON.stringify({ORANGE: {data, challengesHidden: true}});
  await fs.writeFile(dataFile, raw);
  const game = (await store.loadGame('ORANGE'))!;
  await game.loadFromFile();
  assert.equal(game.getUndoAction(), null);
  assert.equal(game.getRedoAction(), null);
  assert.deepEqual(game.getGameLog(), []);
  assert.equal(await fs.readFile(dataFile, 'utf-8'), raw);
  await game.toggleChallengeVisibility();
  const saved = JSON.parse(await fs.readFile(dataFile, 'utf-8')).ORANGE;
  assert.deepEqual(saved, {data, challengesHidden: false, undoStack: [], redoStack: [], gameLog: []});
});

test('API creates games and scopes data, edits and resets to the requested game', async t => {
  const {directory, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const {server, io} = createGameServer(store);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => io.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/games`;
  const create = async () => {
    const response = await fetch(base, {method: 'POST'});
    assert.equal(response.status, 201);
    return (await response.json()).id as string;
  };
  const first = await create();
  const second = await create();
  assert.match(first, /^[A-Z2-9]{6}$/);
  const friendlyInput = encodeURIComponent(`  ${first.toLowerCase()}  `);
  assert.equal((await fetch(`${base}/${friendlyInput}/data`)).status, 200);
  assert.equal((await fetch(`${base}/unknown/data`)).status, 404);
  assert.equal((await fetch(`${base}/unknown/reset`, {method: 'POST', headers: {'Reset-Key': 'bloodorange'}})).status, 404);
  assert.equal((await fetch(`${base}/${friendlyInput}/regions/fraserview/claim?team=RED`, {method: 'POST'})).status, 200);
  const read = async (id: string) => (await fetch(`${base}/${id}/data`)).json();
  assert.equal((await read(first)).regions.find((r: {id: string}) => r.id === 'fraserview').team, 'RED');
  assert.equal((await read(second)).regions.find((r: {id: string}) => r.id === 'fraserview').team, 'NONE');
  assert.equal((await fetch(`${base}/${first}/reset`, {method: 'POST', headers: {'Reset-Key': 'wrong'}})).status, 403);
  const readLog = async () => (await fetch(`${base}/${first}/log`)).json();
  const log = await readLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].action, 'Victoria-Fraserview claimed by RED');
  assert.ok(Number.isFinite(Date.parse(log[0].timestamp)));
  const challenges = store.getGame(first)!.getChallenges();
  const active = challenges.find(c => c.status === 'ACTIVE')!;
  const inactive = challenges.find(c => c.status === 'INACTIVE')!;
  const command = (key: string) => fetch(`${base}/${first}/reset`, {method: 'POST', headers: {'Reset-Key': key}});
  assert.equal((await command(`banana ${active.id} ${inactive.id}`)).status, 403);
  assert.equal(store.getGame(first)!.getChallenges().find(c => c.id === inactive.id)?.status, 'ACTIVE');
  assert.deepEqual(await readLog(), log);
  assert.equal((await command('banana')).status, 403);
  assert.equal((await fetch(`${base}/${first}/undo`).then(r => r.json())).action, log[0].action);
  assert.equal((await fetch(`${base}/${first}/undo`, {method: 'POST'})).status, 200);
  assert.equal((await fetch(`${base}/${first}/redo`, {method: 'POST'})).status, 200);
  assert.deepEqual((await readLog()).map((entry: {action: string}) => entry.action), [
    log[0].action, `Undo ${log[0].action}`, `Redo ${log[0].action}`
  ]);
  assert.equal(store.getGame(first)!.getChallenges().find(c => c.id === inactive.id)?.status, 'ACTIVE');
  const otherBefore = await read(second);
  const output = t.mock.method(console, 'log', () => {});
  const clear = t.mock.method(console, 'clear', () => {});
  assert.equal((await fetch(`${base}/${first}/regions/downtown/claim?team=BLUE`, {method: 'POST'})).status, 200);
  assert.equal((await command('lemon')).status, 403);
  assert.equal((await fetch(`${base}/${first}/regions/downtown/claim?team=RED`, {method: 'POST'})).status, 200);
  assert.equal((await command('bloodorange')).status, 200);
  assert.equal(clear.mock.callCount(), 0);
  assert.deepEqual(output.mock.calls.map(call => call.arguments[0]), [
    'Downtown claimed by BLUE',
    `[${first}] Cleared undo, redo and website log`,
    'Downtown claimed by RED',
    `[${first}] Game reset`
  ]);
  assert.deepEqual(await readLog(), []);
  assert.deepEqual(await read(second), otherBefore);
  assert.equal((await read(first)).regions.find((r: {id: string}) => r.id === 'fraserview').team, 'NONE');
});

test('hosted games accept the original command keywords even with a configured reset key', async t => {
  const {directory, dataFile, store} = await fixture();
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const id = await store.createGame();
  const {server, io} = createGameServer(store, {resetKey: 'test-organizer-key'});
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => io.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/games/${id}`;
  const post = (path: string, keyword?: string) => fetch(`${base}/${path}`, {
    method: 'POST',
    headers: keyword ? {'Reset-Key': keyword} : {}
  });
  const read = async () => (await fetch(`${base}/data`)).json();

  const initial = store.getGame(id)!;
  const active = initial.getChallenges().find(challenge => challenge.status === 'ACTIVE')!;
  const inactive = initial.getChallenges().find(challenge => challenge.status === 'INACTIVE')!;
  assert.equal((await post('reset', `banana ${active.id} ${inactive.id}`)).status, 403);
  const swapped = await read();
  assert.equal(swapped.challenges.find((challenge: {id: number}) => challenge.id === active.id).status, 'INACTIVE');
  assert.equal(swapped.challenges.find((challenge: {id: number}) => challenge.id === inactive.id).status, 'ACTIVE');

  assert.equal((await post('reset', 'peach')).status, 403);
  const afterOldCommand = JSON.parse(await fs.readFile(dataFile, 'utf-8'));
  assert.equal(afterOldCommand[id].undoStack.length, 0);
  assert.deepEqual(afterOldCommand[id].redoStack, []);
  assert.deepEqual(afterOldCommand[id].gameLog, []);
  assert.equal((await post('reset', 'lemon')).status, 403);
  assert.equal((await post('undo')).status, 204);
  assert.equal((await post('redo')).status, 204);
  assert.deepEqual(await read(), swapped);

  const saves = JSON.parse(await fs.readFile(dataFile, 'utf-8'));
  saves[id].data.regions.fraserview.team = 'BLUE';
  await fs.writeFile(dataFile, JSON.stringify(saves));
  assert.equal((await post('reset', 'banana')).status, 403);
  const fraserviewTeam = async () => (await read()).regions.find((region: {id: string}) => region.id === 'fraserview').team;
  assert.equal(await fraserviewTeam(), 'BLUE');

  assert.equal((await post('reset', 'test-organizer-key')).status, 200);
  assert.equal(await fraserviewTeam(), 'NONE');
  assert.equal((await post('regions/fraserview/claim?team=RED')).status, 200);
  assert.equal((await post('reset', 'bloodorange')).status, 200);
  assert.equal(await fraserviewTeam(), 'NONE');
});
