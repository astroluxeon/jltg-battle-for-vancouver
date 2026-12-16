import type {GameRecord, GameStorage} from '../game-store';

export function memoryStorage() {
  const games = new Map<string, {record: GameRecord; etag: string}>();
  const storage: GameStorage = {
    async read(id) {
      return structuredClone(games.get(id));
    },
    async write(id, record, expectedEtag) {
      if (games.get(id)?.etag !== expectedEtag) return false;
      games.set(id, {record: structuredClone(record), etag: String(record.revision)});
      return true;
    },
  };
  return storage;
}
