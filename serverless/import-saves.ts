import {readFile} from 'node:fs/promises';
import type {SavedGame} from '../backend/src/game-service';
import {createBlobStorage, makeRecord, type GameStorage} from './game-store';
import {parseGameId} from './moves';

function isSavedGame(value: unknown): value is SavedGame {
  if (!value || typeof value !== 'object' || !('data' in value) || !('undoStack' in value)) return false;
  const data = value.data;
  return !!data && typeof data === 'object'
    && 'regions' in data && !!data.regions && typeof data.regions === 'object' && !Array.isArray(data.regions)
    && 'challenges' in data && Array.isArray(data.challenges)
    && 'battles' in data && Array.isArray(data.battles)
    && Array.isArray(value.undoStack);
}

export async function importSaves(storage: GameStorage, source: unknown) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Expected a saved-games JSON object.');
  const games = new Map<string, SavedGame>();
  for (const [key, save] of Object.entries(source)) {
    const id = parseGameId(key);
    if (!id || !isSavedGame(save)) {
      throw new Error('Expected a game-data.json file keyed by six-character game IDs. Load an older single-game save locally first to give it an ID.');
    }
    if (games.has(id)) throw new Error(`Duplicate game ID: ${id}`);
    games.set(id, save);
  }

  const imported: string[] = [];
  const skipped: string[] = [];
  for (const [id, save] of games) {
    const created = await storage.write(id, makeRecord(save));
    (created ? imported : skipped).push(id);
  }
  return {imported, skipped};
}

if (require.main === module) {
  const file = process.argv[2];
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!file) {
    console.error('Provide the path to the original game-data.json.');
    process.exitCode = 1;
  } else if (!token) {
    console.error('Set BLOB_READ_WRITE_TOKEN for the destination private Blob store.');
    process.exitCode = 1;
  } else {
    void readFile(file, 'utf-8')
      .then(text => importSaves(createBlobStorage(token), JSON.parse(text)))
      .then(({imported, skipped}) => {
        console.log(`Imported ${imported.length} game(s): ${imported.join(', ') || 'none'}`);
        console.log(`Skipped ${skipped.length} existing game(s): ${skipped.join(', ') || 'none'}`);
      })
      .catch(error => {
        console.error('Import failed:', error instanceof Error ? error.message : 'Unknown error');
        process.exitCode = 1;
      });
  }
}
