import {Pool} from 'pg';
import {normalizeGameId} from '../../shared/game-id';
import {generateGameId} from './game-id';
import {emptySave, GameService, SavedGame} from './game-service';
import {GameRepository} from './game-store';

export class PostgresGameStore implements GameRepository {
  private schema: Promise<void> | undefined;

  constructor(private readonly pool: Pool) {}

  private ensureSchema(): Promise<void> {
    this.schema ??= this.pool.query(
      'CREATE TABLE IF NOT EXISTS bfv_games (id text PRIMARY KEY, save json NOT NULL)'
    ).then(() => {}).catch(error => {
      this.schema = undefined;
      throw error;
    });
    return this.schema;
  }

  public async createGame(): Promise<string> {
    await this.ensureSchema();
    let save = emptySave();
    const game = new GameService(save, async next => { save = next; }, async () => save);
    await game.initializeNewGame();

    for (let attempt = 0; attempt < 10; attempt++) {
      const id = generateGameId();
      const {rowCount} = await this.pool.query(
        'INSERT INTO bfv_games (id, save) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, save]
      );
      if (rowCount === 1) return id;
    }
    throw new Error('Unable to allocate a game ID.');
  }

  public async loadGame(id: string): Promise<GameService | undefined> {
    await this.ensureSchema();
    const {rows: [row]} = await this.pool.query<{save: SavedGame}>(
      'SELECT save FROM bfv_games WHERE id = $1', [normalizeGameId(id)]
    );
    if (!row) return undefined;
    return new GameService(row.save, async () => {
      throw new Error('Use updateGame to save changes.');
    }, async () => row.save);
  }

  public async updateGame(id: string, update: (game: GameService) => Promise<unknown>): Promise<GameService | undefined> {
    await this.ensureSchema();
    const key = normalizeGameId(id);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Lock the row so simultaneous requests apply to the latest committed state.
      const {rows: [row]} = await client.query<{save: SavedGame}>(
        'SELECT save FROM bfv_games WHERE id = $1 FOR UPDATE', [key]
      );
      let game: GameService | undefined;
      if (row) {
        let nextSave: SavedGame | undefined;
        game = new GameService(row.save, async save => { nextSave = save; }, async () => row.save);
        await update(game);
        if (nextSave) await client.query('UPDATE bfv_games SET save = $2 WHERE id = $1', [key, nextSave]);
      }
      await client.query('COMMIT');
      return game;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
