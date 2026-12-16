import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Pool} from 'pg';
import {PostgresGameStore} from '../src/postgres-game-store';

const connectionString = process.env.TEST_DATABASE_URL;

test('Postgres keeps concurrent changes and undo history across connections', {skip: !connectionString}, async () => {
  const firstPool = new Pool({connectionString});
  const secondPool = new Pool({connectionString});
  try {
    const first = new PostgresGameStore(firstPool);
    const second = new PostgresGameStore(secondPool);
    const id = await first.createGame();
    const initial = await second.loadGame(id.toLowerCase());
    assert.ok(initial);
    const active = initial.getChallenges().find(challenge => challenge.status === 'ACTIVE');
    assert.ok(active);

    await Promise.all([
      first.updateGame(id, game => game.claimRegion('fraserview', 'RED')),
      second.updateGame(id, game => game.completeChallenge(active.id, 'BLUE'))
    ]);

    const saved = await second.loadGame(id);
    assert.equal(saved?.getRegions().find(region => region.id === 'fraserview')?.team, 'RED');
    assert.equal(saved?.getChallenges().find(challenge => challenge.id === active.id)?.team, 'BLUE');

    await assert.rejects(second.updateGame(id, async game => {
      await game.claimRegion('fraserview', 'BLUE');
      throw new Error('Cancel this update');
    }), /Cancel this update/);
    await first.updateGame(id, game => game.undo());

    const afterUndo = await second.loadGame(id);
    assert.equal(afterUndo?.getRegions().find(region => region.id === 'fraserview')?.team, 'RED');
    assert.deepEqual(afterUndo?.getChallenges(), initial.getChallenges());
  } finally {
    await Promise.all([firstPool.end(), secondPool.end()]);
  }
});
