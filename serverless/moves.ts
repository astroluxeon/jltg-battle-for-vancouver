import {timingSafeEqual} from 'node:crypto';
import type {Move} from '../shared/game-events';
import {normalizeGameId} from '../shared/game-id';

export interface QueuedMove {
  gameId: string;
  moveId: string;
  move: Move;
}

export function parseGameId(input: unknown) {
  if (typeof input !== 'string') return undefined;
  const id = normalizeGameId(input);
  return /^[A-Z2-9]{6}$/.test(id) ? id : undefined;
}

export function isMoveId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);
}

export function parseMove(value: unknown): Move | undefined {
  if (!value || typeof value !== 'object' || !('type' in value)) return undefined;
  if (value.type === 'undo' || value.type === 'reset' || value.type === 'startBattle') {
    return {type: value.type};
  }
  if (!('id' in value)) return undefined;
  const id = value.id;
  if (value.type === 'lockRegion' && typeof id === 'string' && id.length <= 100 && 'lock' in value) {
    const lock = value.lock;
    if (lock === 'NONE' || lock === 'LOCK' || lock === 'BATTLE') return {type: value.type, id, lock};
  }
  if (!('team' in value) || !isTeam(value.team)) return undefined;
  if (value.type === 'claimRegion' && typeof id === 'string' && id.length <= 100) {
    return {type: value.type, id, team: value.team};
  }
  if ((value.type === 'completeChallenge' || value.type === 'completeBattle') && typeof id === 'number' && Number.isSafeInteger(id)) {
    return {type: value.type, id, team: value.team};
  }
  return undefined;
}

function isTeam(value: unknown): value is 'RED' | 'BLUE' | 'NONE' {
  return value === 'RED' || value === 'BLUE' || value === 'NONE';
}

export function allowsReset(header: string | null, secret: string | undefined) {
  if (!header || !secret) return false;
  const supplied = Buffer.from(header);
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
