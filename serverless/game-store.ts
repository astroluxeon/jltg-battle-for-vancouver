import {BlobPreconditionFailedError, get, put} from '@vercel/blob';
import defaults from '../backend/game-default.json';
import {generateGameId} from '../backend/src/game-id';
import {GameService, type SavedGame} from '../backend/src/game-service';
import type {GameSnapshot, GameUpdate, Move, MoveReceipt} from '../shared/game-events';
import type {GameState} from '../shared/types';

const ACTION_HISTORY_MS = 24 * 60 * 60 * 1000;

export interface GameRecord {
  save: SavedGame;
  revision: number;
  receipts: Record<string, {at: number; receipt: MoveReceipt}>;
}

export interface GameStorage {
  read(id: string): Promise<{record: GameRecord; etag: string} | undefined>;
  write(id: string, record: GameRecord, expectedEtag?: string): Promise<boolean>;
}

function blobPath(id: string) {
  return `games/${id}.json`;
}

export function createBlobStorage(token?: string): GameStorage {
  const storage: GameStorage = {
    async read(id) {
      const blob = await get(blobPath(id), {access: 'private', useCache: false, token});
      if (!blob) return undefined;
      if (!blob.stream) throw new Error('Game data was missing from the Blob response.');
      const record: GameRecord = await new Response(blob.stream).json();
      return {record, etag: blob.blob.etag};
    },
    async write(id, record, expectedEtag) {
      try {
        await put(blobPath(id), JSON.stringify(record), {
          access: 'private',
          contentType: 'application/json',
          allowOverwrite: expectedEtag !== undefined,
          ifMatch: expectedEtag,
          token,
        });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        if (expectedEtag === undefined && await storage.read(id).catch(() => undefined)) return false;
        throw error;
      }
    },
  };
  return storage;
}

export const blobStorage = createBlobStorage();

export function gameSnapshot(record: GameRecord): GameSnapshot {
  const {regions, challenges, battles} = record.save.data;
  return {regions: Object.values(regions), challenges, battles, revision: record.revision};
}

function withGame(save: SavedGame, persist: (value: SavedGame) => Promise<void>) {
  return new GameService(save, persist, async () => save, () => defaults as GameState);
}

export function makeRecord(save: SavedGame): GameRecord {
  return {save, revision: 0, receipts: {}};
}

export async function createGame(storage: GameStorage, generateId = generateGameId) {
  let save: SavedGame = {data: {regions: {}, challenges: [], battles: []}, undoStack: []};
  const service = withGame(save, async value => { save = value; });
  await service.initializeNewGame();
  const record = makeRecord(save);
  for (let attempt = 0; attempt < 12; attempt++) {
    const id = generateId();
    if (await storage.write(id, record)) return {id, snapshot: gameSnapshot(record)};
  }
  throw new Error('Could not allocate a game ID.');
}

async function applyMove(service: GameService, move: Move): Promise<string | undefined> {
  switch (move.type) {
    case 'reset':
      await service.initializeNewGame();
      break;
    case 'undo':
      if (!await service.undo()) return 'There is no action to undo.';
      break;
    case 'startBattle':
      if (!service.getBattles().some(battle => battle.status === 'INACTIVE')) return 'No battles remain.';
      await service.startBattle();
      break;
    case 'completeChallenge':
      await service.completeChallenge(move.id, move.team);
      break;
    case 'completeBattle':
      await service.completeBattle(move.id, move.team);
      break;
    case 'claimRegion': {
      const region = service.getRegions().find(region => region.id === move.id);
      if (!region) return 'Region not found.';
      if (region.lock !== 'NONE') return 'This region is locked.';
      await service.claimRegion(move.id, move.team);
      break;
    }
    case 'lockRegion':
      if (!service.getRegions().some(region => region.id === move.id)) return 'Region not found.';
      await service.lockRegion(move.id, move.lock);
      break;
  }
  return undefined;
}

export async function saveMove(storage: GameStorage, id: string, moveId: string, move: Move): Promise<GameUpdate | undefined> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const current = await storage.read(id);
    if (!current) return undefined;
    const {record, etag} = current;
    const existing = record.receipts[moveId];
    if (existing) return {snapshot: gameSnapshot(record), receipt: existing.receipt};

    let save = record.save;
    let changed = false;
    const service = withGame(save, async value => {
      save = value;
      changed = true;
    });
    const error = await applyMove(service, move) ?? (changed ? undefined : 'This action is no longer available.');
    const receipt: MoveReceipt = error ? {id: moveId, error} : {id: moveId};
    const now = Date.now();
    const receipts = Object.fromEntries(Object.entries(record.receipts).filter(([, entry]) => now - entry.at < ACTION_HISTORY_MS));
    receipts[moveId] = {at: now, receipt};
    const next: GameRecord = {save, receipts, revision: record.revision + 1};
    if (await storage.write(id, next, etag)) return {snapshot: gameSnapshot(next), receipt};
  }
  throw new Error('Game changed repeatedly while saving. The move will be retried.');
}
